import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import type { Check } from '../discovery/passport.js';
import { computeFees, type FeeReport } from '../fees/accounting.js';
import { protocolAddresses } from '../indexer/enrich.js';
import { computeStats, loadPlan, type HistoryStats } from '../indexer/stats.js';
import { computeBalances } from '../indexer/sync.js';
import { computeMetrics, type MarketMetrics } from '../metrics/market.js';
import { getMeta, type Db } from '../store/db.js';
import { ratioToFixed, unitsToFixed } from '../util/decimal.js';
import { MavrenError } from '../util/errors.js';

/**
 * Daily market-health report (methodology: docs/methodology/daily-report.md, `daily-report/1`).
 *
 * Deterministic: the output depends only on the database, the report block and the report time (`at`).
 * No clock is read here; the CLI passes `at`. No LLM is involved (D-010).
 * Status rules: D-019.
 */

import { SAME_HOURS_VOLUME_ROW, SAME_MINUTE_PRICE_ROW } from '../metrics/market.js';
import { marketRead, walletStory, type MarketRead, type WalletStory } from './wallets.js';
export const REPORT_METHODOLOGY = 'daily-report/1';
export const DAY = 86_400;

const thresholdsSchema = z.object({
  version: z.literal('report-thresholds/2'),
  description: z.string().optional(),
  status: z.object({
    maxDataAgeSeconds: z.number().int().positive(),
    crossCheckMaxPriceDifferencePercent: z.number().positive(),
    crossCheckMaxVolume24hDifferencePercent: z.number().positive(),
    crossCheckMaxSecondsAfterBlock: z.number().int().positive(),
  }),
  notable: z.object({
    priceMove24hPercent: z.number().positive(),
    depthDrop24hPercent: z.number().positive(),
    holderChangePercentOfSupply: z.number().positive(),
  }),
});
export type ReportThresholds = z.infer<typeof thresholdsSchema>;

export async function loadThresholds(path: string): Promise<ReportThresholds> {
  let raw: string;
  try {
    raw = await readFile(path, 'utf8');
  } catch (cause) {
    throw new MavrenError('CONFIG_NOT_FOUND', `cannot read report thresholds at ${path}`, { cause });
  }
  try {
    return thresholdsSchema.parse(JSON.parse(raw));
  } catch (cause) {
    throw new MavrenError('CONFIG_INVALID', `${path} is not a valid report-thresholds/2 file`, { cause });
  }
}

export interface Notable {
  id: 'price-move' | 'depth-drop' | 'holder-change' | 'claim';
  text: string;
  facts: Record<string, string>;
}

export interface DailyReport {
  methodology: typeof REPORT_METHODOLOGY;
  thresholds: string;
  status: 'VERIFIED' | 'DEGRADED' | 'FAILED';
  /** Why the status is not VERIFIED (empty when VERIFIED). */
  reasons: string[];
  market: { id: string; token: string; poolId: string };
  /** UTC date of the report time. */
  date: string;
  at: string;
  block: { number: string; timestamp: string; dataAgeSeconds: number };
  /** The block whose state is compared for 24h changes: the last stored block at or before `at − 24h`. */
  comparedWith: { number: string; timestamp: string } | null;
  /** sha256 of every stored log up to the report block (from `stats`): same data, same digest. */
  historyDigest: string;
  usd: { usdPerEth: string; updatedAt: string; ageSeconds: number | null; fresh: boolean } | null;
  price: { eth: string; usd: string | null; change24hPercent: string | null };
  marketCap: { eth: string; usd: string | null };
  volume24h: { eth: string; usd: string | null; trades: number; buys: number; sells: number; traders: number; senders: number };
  depth5: { downEth: string; upEth: string; downChange24hPercent: string | null; upChange24hPercent: string | null };
  liquidity: { reserveEth: string; reserveTokens: string; reserveUsd: string | null; sellCeilingEth: string };
  holders: { count: number; change24h: number | null; top10PercentOfCirculating: string; top1PercentOfCirculating: string };
  creatorTax: { earned24hEth: string; earned24hUsd: string | null; unclaimedEth: string; unclaimedUsd: string | null; earnedAllEth: string };
  crossCheck: { compared: boolean; note: string; priceDifferencePercent: string | null; volume24hDifferencePercent: string | null };
  notable: Notable[];
  /** The same figures at the compared block (24 hours earlier); null with less than a day of history. */
  previous: { priceEth: string; priceUsd: string | null; volume24hEth: string; volume24hUsd: string | null; trades: number; holders: number; top10PercentOfCirculating: string } | null;
  /** Who and what moved the market (market-read/1). */
  read: MarketRead;
  /** The story of every wallet in a holder-change notable item, by address. */
  wallets: Record<string, WalletStory>;
  sources: { stats: HistoryStats['status']; metrics: MarketMetrics['status']; fees: FeeReport['status'] };
  checks: (Check & { source: 'stats' | 'metrics' | 'fees' })[];
}

/** Decimal string → bigint at 30 decimals (exact for every Mavren figure). */
const SCALE = 30;
export function fixed(s: string): bigint {
  const neg = s.startsWith('-');
  const [w, f = ''] = (neg ? s.slice(1) : s).split('.');
  const v = BigInt(w! + f.padEnd(SCALE, '0').slice(0, SCALE));
  return neg ? -v : v;
}
/** (now − before) / before × 100, 4 decimals; null when before is zero. */
function changePercent(now: string, before: string): string | null {
  const b = fixed(before);
  if (b === 0n) return null;
  return ratioToFixed((fixed(now) - b) * 100n, b, 4);
}
const abs = (x: bigint) => (x < 0n ? -x : x);

export function buildDailyReport(db: Db, options: { at: Date; toBlock?: bigint; thresholds: ReportThresholds; thresholdsName?: string }): DailyReport {
  const t = options.thresholds;
  const plan = loadPlan(db);
  const synced = BigInt(getMeta(db, 'synced_block') ?? '-1');
  const toBlock = options.toBlock ?? synced;
  const at = Math.floor(options.at.getTime() / 1000);
  if (!Number.isFinite(at)) throw new MavrenError('USAGE', 'the report time is not a valid date');

  const stats = computeStats(db, { toBlock });
  const metrics = computeMetrics(db, { toBlock });
  const fees = computeFees(db, { toBlock });
  const blockTs = Date.parse(metrics.block.timestamp ?? '') / 1000;
  if (!Number.isFinite(blockTs)) throw new MavrenError('USAGE', `block ${toBlock} has no stored timestamp`);
  if (at < blockTs) throw new MavrenError('USAGE', `the report time ${options.at.toISOString()} is before block ${toBlock} (${metrics.block.timestamp})`);
  const dataAge = at - blockTs;

  // ---- the state 24 hours before the report time
  const prevRow = db
    .prepare('SELECT block_number, timestamp FROM blocks WHERE timestamp <= ? AND block_number >= ? AND block_number <= ? ORDER BY block_number DESC LIMIT 1')
    .get(at - DAY, Number(plan.launchBlock), Number(toBlock)) as { block_number: number; timestamp: number } | undefined;
  const prev = prevRow ? computeMetrics(db, { toBlock: BigInt(prevRow.block_number) }) : null;

  const reasons: string[] = [];
  const notable: Notable[] = [];
  const pick = (m: MarketMetrics, move: string) => m.depth.find((d) => d.move === move)!;
  const v24 = metrics.volume.find((w) => w.window === '24h')!;
  const e24 = fees.earned.find((w) => w.window === '24h')!;
  const eAll = fees.earned.find((w) => w.window === 'all')!;

  // ---- 24h changes
  const priceChange = prev ? changePercent(metrics.price.quotePerToken, prev.price.quotePerToken) : null;
  const down = pick(metrics, '-5%');
  const up = pick(metrics, '+5%');
  const downChange = prev ? changePercent(down.quoteGross, pick(prev, '-5%').quoteGross) : null;
  const upChange = prev ? changePercent(up.quoteGross, pick(prev, '+5%').quoteGross) : null;

  // ---- notable items (facts, fixed thresholds)
  if (priceChange !== null && abs(fixed(priceChange)) >= fixed(String(t.notable.priceMove24hPercent))) {
    notable.push({ id: 'price-move', text: `Price ${fixed(priceChange) > 0n ? 'rose' : 'fell'} ${round(priceChange.replace('-', ''), 1)}% in 24h`, facts: { from: prev!.price.quotePerToken, to: metrics.price.quotePerToken, changePercent: priceChange } });
  }
  for (const [label, change, before, now] of [
    ['down', downChange, prev ? pick(prev, '-5%').quoteGross : '', down.quoteGross],
    ['up', upChange, prev ? pick(prev, '+5%').quoteGross : '', up.quoteGross],
  ] as const) {
    if (change !== null && -fixed(change) >= fixed(String(t.notable.depthDrop24hPercent))) {
      notable.push({ id: 'depth-drop', text: `ETH needed to move the price 5% ${label} fell ${round(change.replace('-', ''), 1)}% in 24h`, facts: { side: label, from: before, to: now, changePercent: change } });
    }
  }
  if (prevRow) {
    const protocol = protocolAddresses(plan);
    const supply = BigInt(getMeta(db, 'total_supply') ?? '0');
    const nowBal = computeBalances(db, Number(toBlock));
    const prevBal = computeBalances(db, prevRow.block_number);
    const limit = (supply * BigInt(Math.round(t.notable.holderChangePercentOfSupply * 10_000))) / 1_000_000n;
    const addrs = [...new Set([...nowBal.keys(), ...prevBal.keys()])].filter((a) => !protocol.has(a)).sort();
    for (const a of addrs) {
      const b = prevBal.get(a) ?? 0n;
      const n = nowBal.get(a) ?? 0n;
      if (supply > 0n && abs(n - b) >= limit && n !== b) {
        const pct = ratioToFixed((n - b) * 100n, supply, 4);
        notable.push({
          id: 'holder-change',
          text: `${a} ${n > b ? 'gained' : 'lost'} ${thousands(round(unitsToFixed(abs(n - b), plan.tokenDecimals, 6), 0))} tokens (${round(pct.replace('-', ''), 2)}% of supply) in 24h; now holds ${thousands(round(unitsToFixed(n, plan.tokenDecimals, 6), 0))}`,
          facts: { address: a, from: unitsToFixed(b, plan.tokenDecimals, 6), to: unitsToFixed(n, plan.tokenDecimals, 6), changePercentOfSupply: pct },
        });
      }
    }
  }
  for (const c of fees.claims) {
    const ts = c.timestamp ? Date.parse(c.timestamp) / 1000 : NaN;
    if (ts > at - DAY) notable.push({ id: 'claim', text: `Creator fees claimed: ${c.amount} ETH to ${c.destination}`, facts: { block: String(c.block), txHash: c.txHash, amount: c.amount, destination: c.destination } });
  }

  // ---- cross-check (D-018: never a number; D-019: disagreement degrades)
  const cc = metrics.crossCheck;
  const ccRow = (prefix: string) => cc?.rows.find((r) => r.item.startsWith(prefix))?.differencePercent ?? null;
  let crossCheck: DailyReport['crossCheck'];
  if (!cc) crossCheck = { compared: false, note: toBlock === synced ? 'no GeckoTerminal snapshot stored' : 'only compared at the synced block', priceDifferencePercent: null, volume24hDifferencePercent: null };
  else if (!cc.ok) crossCheck = { compared: false, note: `GeckoTerminal unavailable (${cc.error ?? 'unknown error'})`, priceDifferencePercent: null, volume24hDifferencePercent: null };
  else if (cc.rows.some((r) => r.item === SAME_MINUTE_PRICE_ROW || r.item === SAME_HOURS_VOLUME_ROW)) {
    // D-023: GeckoTerminal's own candles at the block's time, so both sides describe the same moment.
    const p = cc.rows.find((r) => r.item === SAME_MINUTE_PRICE_ROW)?.differencePercent ?? null;
    const v = cc.rows.find((r) => r.item === SAME_HOURS_VOLUME_ROW)?.differencePercent ?? null;
    crossCheck = { compared: true, note: 'GeckoTerminal compared at the same minute (price) and the same 24 full hours (volume)', priceDifferencePercent: p, volume24hDifferencePercent: v };
    if (p !== null && abs(fixed(p)) > fixed(String(t.status.crossCheckMaxPriceDifferencePercent))) reasons.push(`GeckoTerminal's price differs by ${p}% (tolerance ${t.status.crossCheckMaxPriceDifferencePercent}%)`);
    if (v !== null && abs(fixed(v)) > fixed(String(t.status.crossCheckMaxVolume24hDifferencePercent))) reasons.push(`GeckoTerminal's 24h volume differs by ${v}% (tolerance ${t.status.crossCheckMaxVolume24hDifferencePercent}%)`);
  } else if (cc.secondsAfterBlock === null || cc.secondsAfterBlock > t.status.crossCheckMaxSecondsAfterBlock || cc.secondsAfterBlock < 0)
    crossCheck = { compared: false, note: `GeckoTerminal snapshot is ${cc.secondsAfterBlock ?? 'an unknown number of'} s from the block; not comparable`, priceDifferencePercent: null, volume24hDifferencePercent: null };
  else {
    const p = ccRow('price (ETH per token), Mavren mid');
    const v = ccRow('volume 24h (USD)');
    crossCheck = { compared: true, note: `GeckoTerminal fetched ${cc.secondsAfterBlock} s after the block`, priceDifferencePercent: p, volume24hDifferencePercent: v };
    if (p !== null && abs(fixed(p)) > fixed(String(t.status.crossCheckMaxPriceDifferencePercent))) reasons.push(`GeckoTerminal's price differs by ${p}% (tolerance ${t.status.crossCheckMaxPriceDifferencePercent}%)`);
    if (v !== null && abs(fixed(v)) > fixed(String(t.status.crossCheckMaxVolume24hDifferencePercent))) reasons.push(`GeckoTerminal's 24h volume differs by ${v}% (tolerance ${t.status.crossCheckMaxVolume24hDifferencePercent}%)`);
  }

  // ---- status (D-019)
  const checks = [
    ...stats.checks.map((c) => ({ ...c, source: 'stats' as const })),
    ...metrics.checks.map((c) => ({ ...c, source: 'metrics' as const })),
    ...fees.checks.filter((c) => c.id !== 'usd-price-fresh').map((c) => ({ ...c, source: 'fees' as const })),
  ];
  const failed = checks.filter((c) => c.status === 'fail' && c.id !== 'usd-price-fresh');
  for (const c of failed) reasons.unshift(`check failed: ${c.source} ${c.id} (${c.detail})`);
  if (dataAge > t.status.maxDataAgeSeconds) reasons.push(`data is ${dataAge} s old (limit ${t.status.maxDataAgeSeconds} s); run mavren sync`);
  if (metrics.usd && !metrics.usd.fresh) reasons.push(`the ETH/USD price is ${metrics.usd.ageSeconds ?? '?'} s old at the block (heartbeat exceeded)`);
  if (!metrics.usd && plan.usdFeed) reasons.push('no ETH/USD price stored');
  const status = failed.length > 0 ? 'FAILED' : reasons.length > 0 ? 'DEGRADED' : 'VERIFIED';

  return {
    methodology: REPORT_METHODOLOGY,
    thresholds: options.thresholdsName ?? t.version,
    status,
    reasons,
    market: metrics.market,
    date: new Date(at * 1000).toISOString().slice(0, 10),
    at: new Date(at * 1000).toISOString(),
    block: { number: metrics.block.number, timestamp: metrics.block.timestamp!, dataAgeSeconds: dataAge },
    comparedWith: prevRow ? { number: String(prevRow.block_number), timestamp: new Date(prevRow.timestamp * 1000).toISOString() } : null,
    historyDigest: stats.digest,
    usd: metrics.usd ? { usdPerEth: metrics.usd.usdPerQuote, updatedAt: metrics.usd.updatedAt, ageSeconds: metrics.usd.ageSeconds, fresh: metrics.usd.fresh } : null,
    price: { eth: metrics.price.quotePerToken, usd: metrics.price.usdPerToken, change24hPercent: priceChange },
    marketCap: { eth: metrics.valuation.fdvQuote, usd: metrics.valuation.fdvUsd },
    volume24h: { eth: v24.quoteGross, usd: v24.usdGross, trades: v24.trades, buys: v24.buys, sells: v24.sells, traders: v24.uniqueWallets, senders: v24.uniqueSenders },
    depth5: { downEth: down.quoteGross, upEth: up.quoteGross, downChange24hPercent: downChange, upChange24hPercent: upChange },
    liquidity: { reserveEth: metrics.reserves.quote, reserveTokens: metrics.reserves.token, reserveUsd: metrics.reserves.usd, sellCeilingEth: metrics.sellCeiling.quoteGross },
    holders: {
      count: metrics.holders.counts.holders,
      change24h: prev ? metrics.holders.counts.holders - prev.holders.counts.holders : null,
      top10PercentOfCirculating: metrics.holders.top10PercentOfCirculating,
      top1PercentOfCirculating: metrics.holders.top1PercentOfCirculating,
    },
    creatorTax: { earned24hEth: e24.amount, earned24hUsd: e24.usd, unclaimedEth: fees.totals.unclaimedThisMarket, unclaimedUsd: fees.totals.unclaimedUsd, earnedAllEth: eAll.amount },
    crossCheck,
    notable,
    previous: prev
      ? {
          priceEth: prev.price.quotePerToken,
          priceUsd: prev.price.usdPerToken,
          volume24hEth: prev.volume.find((w) => w.window === '24h')!.quoteGross,
          volume24hUsd: prev.volume.find((w) => w.window === '24h')!.usdGross,
          trades: prev.volume.find((w) => w.window === '24h')!.trades,
          holders: prev.holders.counts.holders,
          top10PercentOfCirculating: prev.holders.top10PercentOfCirculating,
        }
      : null,
    read: marketRead(db, plan, {
      toBlock: Number(toBlock),
      at,
      supply: BigInt(getMeta(db, 'total_supply') ?? '0'),
      priceChange24hPercent: priceChange,
      volume24hEth: metrics.volume.find((w) => w.window === '24h')!.quoteGross,
      previousVolume24hEth: prev ? prev.volume.find((w) => w.window === '24h')!.quoteGross : null,
    }),
    wallets: Object.fromEntries(
      notable
        .filter((n) => n.id === 'holder-change')
        .map((n) => [n.facts.address!, walletStory(db, plan, n.facts.address!, Number(toBlock), BigInt(getMeta(db, 'total_supply') ?? '0'))]),
    ),
    sources: { stats: stats.status, metrics: metrics.status, fees: fees.status },
    checks,
  };
}

// ---------------------------------------------------------------- rendering (fixed templates, no LLM)

/** Round a decimal string to `places` decimals (half away from zero) for display; the JSON keeps the exact value. */
export function round(s: string, places: number): string {
  const neg = s.startsWith('-');
  const v = fixed(neg ? s.slice(1) : s);
  const unit = 10n ** BigInt(SCALE - places);
  const r = (v + unit / 2n) / unit;
  const str = r.toString().padStart(places + 1, '0');
  const out = places === 0 ? str : `${str.slice(0, -places)}.${str.slice(-places)}`;
  return neg && r !== 0n ? `-${out}` : out;
}
/** Round to `digits` significant digits for display. */
export function sig(s: string, digits: number): string {
  const v = abs(fixed(s));
  if (v === 0n) return '0';
  const intDigits = v.toString().length - SCALE; // may be ≤ 0
  return round(s, Math.max(0, digits - intDigits));
}
export const thousands = (s: string) => {
  const [w, f] = s.split('.');
  const neg = w!.startsWith('-');
  const g = (neg ? w!.slice(1) : w!).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${neg ? '-' : ''}${g}${f !== undefined ? `.${f}` : ''}`;
};
const signed = (p: string | null) => (p === null ? 'n/a' : `${fixed(p) > 0n ? '+' : ''}${round(p, 1)}%`);
const usd = (x: string | null, places = 2) => (x === null ? '' : ` ($${thousands(round(x, places))})`);

export function renderDailyReport(r: DailyReport): string {
  const ageMin = Math.floor(r.block.dataAgeSeconds / 60);
  const passed = r.checks.filter((c) => c.status === 'pass').length;
  const lines = [
    `Mavren · ${r.market.id} daily · ${r.date} · block #${thousands(r.block.number)} · data age ${ageMin} min · status ${r.status}`,
    '',
    ...(r.status === 'VERIFIED' ? [] : [`${r.status === 'FAILED' ? 'WARNING: a check failed; do not rely on these numbers.' : 'Note: some data is stale or disputed.'}`, ...r.reasons.map((x) => `  - ${x}`), '']),
    `Price        ${sig(r.price.eth, 4)} ETH${r.price.usd === null ? '' : ` ($${sig(r.price.usd, 4)})`}  ${signed(r.price.change24hPercent)} 24h`,
    `Market cap   ${round(r.marketCap.eth, 2)} ETH${usd(r.marketCap.usd, 0)}`,
    `Volume 24h   ${round(r.volume24h.eth, 4)} ETH${usd(r.volume24h.usd, 0)} · ${r.volume24h.trades} trades (${r.volume24h.buys} buys, ${r.volume24h.sells} sells) · ${r.volume24h.traders} traders`,
    `Depth        −5%: ${round(r.depth5.downEth, 3)} ETH to move down (${signed(r.depth5.downChange24hPercent)} 24h) · +5%: ${round(r.depth5.upEth, 3)} ETH to move up (${signed(r.depth5.upChange24hPercent)} 24h)`,
    `Liquidity    ${round(r.liquidity.reserveEth, 4)} ETH + ${thousands(round(r.liquidity.reserveTokens, 0))} tokens in the pool${usd(r.liquidity.reserveUsd, 0)} · sellers could take out at most ${round(r.liquidity.sellCeilingEth, 4)} ETH`,
    `Holders      ${r.holders.count} real holders${r.holders.change24h === null ? '' : ` (${r.holders.change24h >= 0 ? '+' : ''}${r.holders.change24h} in 24h)`} · top 10 hold ${round(r.holders.top10PercentOfCirculating, 1)}% · largest ${round(r.holders.top1PercentOfCirculating, 1)}% (pool and protocol excluded)`,
    `Creator tax  earned 24h ${round(r.creatorTax.earned24hEth, 4)} ETH${usd(r.creatorTax.earned24hUsd)} · unclaimed ${round(r.creatorTax.unclaimedEth, 4)} ETH${usd(r.creatorTax.unclaimedUsd)}`,
    ...(r.notable.length === 0 ? ['Notable      none'] : [`Notable      ${r.notable[0]!.text}`, ...r.notable.slice(1).map((n) => `             ${n.text}`)]),
    `Cross-check  ${r.crossCheck.compared ? `GeckoTerminal price ${signed(r.crossCheck.priceDifferencePercent)}, 24h volume ${signed(r.crossCheck.volume24hDifferencePercent)}` : r.crossCheck.note}`,
    `Checks       ${passed}/${r.checks.length} passed`,
    '',
    `Block ${r.block.number} at ${r.block.timestamp}; report time ${r.at}.${r.usd ? ` ETH/USD $${round(r.usd.usdPerEth, 2)} (Chainlink, ${r.usd.ageSeconds ?? '?'} s old at the block).` : ''}`,
    `24h changes compare with block ${r.comparedWith ? `${r.comparedWith.number} (${r.comparedWith.timestamp})` : 'n/a (less than a day of history)'}. Traders = wallets whose tokens moved.`,
    `Every figure is at the report block, from onchain data. Method: ${r.methodology}, thresholds ${r.thresholds}. History digest ${r.historyDigest.slice(0, 16)}…`,
  ];
  return lines.join('\n') + '\n';
}
