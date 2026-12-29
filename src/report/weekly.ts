import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { computeFees } from '../fees/accounting.js';
import { loadPlan } from '../indexer/stats.js';
import type { IndexPlan } from '../indexer/plan.js';
import { closes, loadTrades, loadUsdSeries, logTokenPrice, stdev, tradeWallets, usdAnswerAt, type TradeRow } from '../metrics/flow.js';
import { computeMetrics, type MarketMetrics } from '../metrics/market.js';
import { MAX_TRACKED_FEE } from '../census/census.js';
import { getMeta, type Db } from '../store/db.js';
import { ratioToFixed, unitsToFixed } from '../util/decimal.js';
import { MavrenError } from '../util/errors.js';

/**
 * Weekly market review (M9, D-028; method: docs/methodology/weekly-review.md, `weekly-review/1`).
 *
 * Deterministic: it reads only the database and depends on the report time `at` only through the week it falls in.
 * The week is the 7 days before the most recent configured weekday 00:00 UTC at or before `at`. The state at a
 * boundary is the state after the last stored block at or before it (no KELD event happened after that block).
 * No LLM (D-010). The second-pool watch reports the D-008 conditions; it decides nothing.
 */

export const WEEKLY_METHODOLOGY = 'weekly-review/1';
export const DEFAULT_WEEKLY = 'config/weekly.json';
const WEEK = 7 * 86_400;
const HOUR = 3_600;

const configSchema = z.object({
  version: z.literal('weekly-config/1'),
  description: z.string().optional(),
  /** Day the week ends on, at 00:00 UTC (0 = Sunday … 6 = Saturday). */
  weekEndsOnUtcWeekday: z.number().int().min(0).max(6),
  biggestMoves: z.number().int().min(1).max(10),
  topWallets: z.number().int().min(1).max(10),
  /** Where the second-pool census starts scanning (its first run only). */
  census: z.object({ fromBlock: z.number().int().positive() }),
  watch: z.object({
    /** D-008 condition 1: the hourly price swing must stay below this … */
    calmHourlySwingPercent: z.number().positive(),
    /** … for this many full weeks in a row. */
    calmWeeksNeeded: z.number().int().min(1).max(12),
    /** D-008 condition 2: a second pool must take at least this share of its token's trading … */
    routedSharePercent: z.number().positive().max(100),
    /** … while holding at least this much active liquidity at every one of its swaps that week, as ETH at the price (L / √P). */
    minSecondPoolLiquidityEth: z.string().regex(/^\d+(\.\d+)?$/),
  }),
});
export type WeeklyConfig = z.infer<typeof configSchema>;

export async function loadWeeklyConfig(path: string): Promise<WeeklyConfig> {
  try {
    return configSchema.parse(JSON.parse(await readFile(path, 'utf8')));
  } catch (cause) {
    throw new MavrenError('CONFIG_INVALID', `${path} is missing or not a valid weekly-config/1 file`, { cause });
  }
}

export interface WalletMove {
  address: string;
  /** ETH in (gross, for buys) minus ETH out (gross, for sells): positive = net buyer. */
  netEth: string;
  buys: number;
  sells: number;
}

export interface WeeklyReview {
  methodology: typeof WEEKLY_METHODOLOGY;
  status: 'VERIFIED' | 'DEGRADED';
  reasons: string[];
  market: { id: string; token: string; poolId: string };
  week: { start: string; end: string; startBlock: number; endBlock: number; label: string };
  glance: {
    priceEth: { start: string; end: string; changePercent: string | null };
    priceUsd: { start: string | null; end: string | null };
    marketCapEth: { start: string; end: string };
    marketCapUsd: { start: string | null; end: string | null };
    /** Highest and lowest trade price in the week, with the market cap at that price (price × total supply). */
    high: { eth: string; marketCapEth: string; at: string } | null;
    low: { eth: string; marketCapEth: string; at: string } | null;
  };
  /** The biggest one-hour price moves; `wallets` are the biggest net buyers in a rise, the biggest net sellers in a fall. */
  moves: { hourStart: string; fromEth: string; toEth: string; changePercent: string; trades: number; wallets: WalletMove[] }[];
  trading: {
    volumeEth: string;
    volumeUsd: string | null;
    trades: number;
    buys: number;
    sells: number;
    buyEth: string;
    sellEth: string;
    traders: number;
    /** Wallets that both bought and sold during the week. */
    boughtAndSold: number;
    topBuyers: WalletMove[];
    topSellers: WalletMove[];
    /** Trades whose wallet could not be identified (counted, not guessed). */
    unattributed: number;
  };
  health: {
    depth5Eth: { start: { down: string; up: string }; end: { down: string; up: string } };
    /** Standard deviation of hourly log returns × 100 (float64, 4 decimals); null with fewer than 2 hours. */
    hourlySwingPercent: string | null;
  };
  holders: { start: { count: number; top10Percent: string }; end: { count: number; top10Percent: string } };
  creatorTax: { earnedEth: string; earnedUsd: string | null; claims: { block: number; txHash: string; thisMarketEth: string; totalEth: string }[] };
  watch: {
    calm: { thresholdPercent: number; weeksNeeded: number; weeks: { start: string; end: string; hourlySwingPercent: string | null; calm: boolean | null }[]; met: boolean | null };
    routing: {
      /** The census covers pools created from this block. */
      coversFrom: number | null;
      scannedTo: number | null;
      current: boolean;
      sharePercentNeeded: number;
      minLiquidityEth: string;
      secondPools: number;
      pools: { token: string; poolId: string; feePercent: string; hooks: string; secondEth: string; launchEth: string; sharePercent: string | null; liquidityEth: string | null; qualifies: boolean }[];
      met: boolean | null;
    };
  };
}

/** The most recent `weekday` 00:00 UTC at or before `t` (seconds). */
export function weekEndAt(t: number, weekday: number): number {
  const day = Math.floor(t / 86_400) * 86_400;
  const dow = new Date(day * 1000).getUTCDay();
  return day - (((dow - weekday) % 7) + 7) % 7 * 86_400;
}

const abs = (x: bigint) => (x < 0n ? -x : x);

/** ETH per token at a sqrtPriceX96, as an exact ratio. */
function priceRatio(sqrt: bigint, plan: IndexPlan): { num: bigint; den: bigint } {
  const s2 = sqrt * sqrt;
  const q192 = 1n << 192n;
  const shift = 10n ** BigInt(Math.abs(plan.tokenDecimals - plan.quoteDecimals));
  const [num, den] = plan.tokenIsCurrency0 ? [s2, q192] : [q192, s2];
  return plan.tokenDecimals >= plan.quoteDecimals ? { num: num * shift, den } : { num, den: den * shift };
}
const priceStr = (r: { num: bigint; den: bigint }) => ratioToFixed(r.num, r.den, 18);
/** (b − a) / a × 100 for exact ratios, 4 decimals. */
const changeOf = (a: { num: bigint; den: bigint }, b: { num: bigint; den: bigint }) => ratioToFixed((b.num * a.den - a.num * b.den) * 100n, a.num * b.den, 4);

/** The last stored block at or before `ts`, not before launch. */
function blockAtOrBefore(db: Db, ts: number, launch: number): number | null {
  const r = db.prepare('SELECT max(block_number) AS b FROM blocks WHERE timestamp <= ? AND block_number >= ?').get(ts, launch) as { b: number | null };
  return r.b;
}

function swing(trades: TradeRow[], start: number, end: number, startLog: number, tokenIsCurrency0: boolean): string | null {
  const c = closes(trades, start, end, HOUR, startLog, tokenIsCurrency0);
  const rets: number[] = [];
  let prev = startLog;
  for (const x of c) {
    rets.push(x - prev);
    prev = x;
  }
  const s = stdev(rets);
  return s === null ? null : (s * 100).toFixed(4);
}

function walletMoves(trades: TradeRow[], wallets: Map<string, string | null>): WalletMove[] {
  const m = new Map<string, { net: bigint; buys: number; sells: number }>();
  for (const t of trades) {
    const w = wallets.get(t.txHash);
    if (!w) continue;
    const e = m.get(w) ?? { net: 0n, buys: 0, sells: 0 };
    if (t.side === 'buy') {
      e.net += t.quoteGross;
      e.buys++;
    } else {
      e.net -= t.quoteGross;
      e.sells++;
    }
    m.set(w, e);
  }
  return [...m.entries()]
    .sort((a, b) => (abs(b[1].net) > abs(a[1].net) ? 1 : abs(b[1].net) < abs(a[1].net) ? -1 : a[0] < b[0] ? -1 : 1))
    .map(([address, e]) => ({ address, netEth: unitsToFixed(e.net, 18, 6), buys: e.buys, sells: e.sells }));
}

export function buildWeeklyReview(db: Db, options: { at: Date; config: WeeklyConfig }): WeeklyReview {
  const cfg = options.config;
  const plan = loadPlan(db);
  const at = Math.floor(options.at.getTime() / 1000);
  if (!Number.isFinite(at)) throw new MavrenError('USAGE', 'the review time is not a valid date');
  const end = weekEndAt(at, cfg.weekEndsOnUtcWeekday);
  const start = end - WEEK;
  const launch = Number(plan.launchBlock);
  const synced = Number(getMeta(db, 'synced_block') ?? '-1');
  const syncedTs = (db.prepare('SELECT timestamp FROM blocks WHERE block_number = ?').get(synced) as { timestamp: number } | undefined)?.timestamp;
  if (syncedTs === undefined || syncedTs < end) throw new MavrenError('USAGE', `the history does not reach the end of the week (${new Date(end * 1000).toISOString()}); run mavren sync`);
  const startBlock = blockAtOrBefore(db, start, launch);
  const endBlock = blockAtOrBefore(db, end, launch);
  if (startBlock === null || endBlock === null) throw new MavrenError('USAGE', `the week ending ${new Date(end * 1000).toISOString()} starts before the market launched`);

  const firstTrade = (db.prepare('SELECT min(block_number) AS b FROM trades').get() as { b: number | null }).b;
  if (firstTrade === null || firstTrade > startBlock) throw new MavrenError('USAGE', `the week ending ${new Date(end * 1000).toISOString()} starts before the market's first trade`);
  const m0 = computeMetrics(db, { toBlock: BigInt(startBlock) });
  const m1 = computeMetrics(db, { toBlock: BigInt(endBlock) });
  const supply = BigInt(m1.valuation.totalSupply);
  const capStr = (r: { num: bigint; den: bigint }) => ratioToFixed(r.num * supply, r.den, 6);
  const all = loadTrades(db, endBlock);
  const startSqrt = BigInt(computeStartSqrt(db, plan, all, start));
  const inWeek = all.filter((t) => t.timestamp > start && t.timestamp <= end);
  const wallets = tradeWallets(db, plan, inWeek);

  // ---- glance: exact prices from the pool state
  const p0 = priceRatio(startSqrt, plan);
  const p1 = priceRatio(inWeek.length ? inWeek.at(-1)!.sqrtPriceX96 : startSqrt, plan);
  let hi: { r: { num: bigint; den: bigint }; ts: number } | null = null;
  let lo: { r: { num: bigint; den: bigint }; ts: number } | null = null;
  for (const t of inWeek) {
    const r = priceRatio(t.sqrtPriceX96, plan);
    if (!hi || r.num * hi.r.den > hi.r.num * r.den) hi = { r, ts: t.timestamp };
    if (!lo || r.num * lo.r.den < lo.r.num * r.den) lo = { r, ts: t.timestamp };
  }

  // ---- hourly moves (exact), the biggest by size
  const hourPrices: { num: bigint; den: bigint }[] = [];
  let i = 0;
  let sqrt = startSqrt;
  for (let h = start; h <= end; h += HOUR) {
    while (i < inWeek.length && inWeek[i]!.timestamp <= h) sqrt = inWeek[i++]!.sqrtPriceX96;
    hourPrices.push(priceRatio(sqrt, plan));
  }
  const hours = hourPrices.slice(1).map((p, k) => {
    const a = hourPrices[k]!;
    const size = Math.abs(Math.log(Number((p.num * 10n ** 18n * a.den) / (a.num * p.den)) / 1e18));
    return { k, a, b: p, size };
  });
  const moves = hours
    .filter((h) => h.size > 0)
    .sort((x, y) => y.size - x.size || x.k - y.k)
    .slice(0, cfg.biggestMoves)
    .sort((x, y) => x.k - y.k)
    .map((h) => {
      const hs = start + h.k * HOUR;
      const ts = inWeek.filter((t) => t.timestamp > hs && t.timestamp <= hs + HOUR);
      // The wallets that pushed the price this way: the biggest net buyers in a rise, the biggest net sellers in a fall.
      const up = h.b.num * h.a.den > h.a.num * h.b.den;
      const pushers = walletMoves(ts, wallets).filter((x) => (up ? !x.netEth.startsWith('-') && x.netEth !== '0.000000' : x.netEth.startsWith('-')));
      return { hourStart: new Date(hs * 1000).toISOString(), fromEth: priceStr(h.a), toEth: priceStr(h.b), changePercent: changeOf(h.a, h.b), trades: ts.length, wallets: pushers.slice(0, cfg.topWallets) };
    });

  // ---- trading
  const usd = loadUsdSeries(db, plan, endBlock);
  const usdDec = 10n ** BigInt(usd?.decimals ?? 8);
  let volume = 0n;
  let buyEth = 0n;
  let sellEth = 0n;
  let volumeUsdRaw = 0n;
  let usdOk = usd !== null;
  for (const t of inWeek) {
    volume += t.quoteGross;
    if (t.side === 'buy') buyEth += t.quoteGross;
    else sellEth += t.quoteGross;
    const a = usd ? usdAnswerAt(usd, t.block) : null;
    if (a === null) usdOk = false;
    else volumeUsdRaw += t.quoteGross * a;
  }
  const moversAll = walletMoves(inWeek, wallets);
  const sides = new Map<string, Set<string>>();
  for (const t of inWeek) {
    const w = wallets.get(t.txHash);
    if (!w) continue;
    sides.set(w, (sides.get(w) ?? new Set()).add(t.side));
  }

  // ---- watch, condition 1: calm weeks (the latest first)
  const weeks: WeeklyReview['watch']['calm']['weeks'] = [];
  const launchTs = (db.prepare('SELECT timestamp FROM blocks WHERE block_number = ?').get(launch) as { timestamp: number } | undefined)?.timestamp ?? Infinity;
  for (let w = 0; w < cfg.watch.calmWeeksNeeded; w++) {
    const we = end - w * WEEK;
    const ws = we - WEEK;
    if (ws < launchTs) break; // only full weeks after launch
    const s = swing(all, ws, we, logTokenPrice(BigInt(computeStartSqrt(db, plan, all, ws)), plan.tokenIsCurrency0), plan.tokenIsCurrency0);
    weeks.push({ start: new Date(ws * 1000).toISOString(), end: new Date(we * 1000).toISOString(), hourlySwingPercent: s, calm: s === null ? null : Number(s) < cfg.watch.calmHourlySwingPercent });
  }
  // Fewer full weeks than needed (a young market) means the condition cannot have held yet: not met.
  const calmMet = weeks.length < cfg.watch.calmWeeksNeeded || weeks.some((w) => w.calm === false) ? false : weeks.some((w) => w.calm === null) ? null : true;

  // ---- watch, condition 2: second pools getting real trading
  const scanned = getMeta(db, 'census_scanned_block');
  const scannedTo = scanned === undefined ? null : Number(scanned);
  const current = scannedTo !== null && scannedTo >= endBlock;
  const minLiq = parseDecimal18(cfg.watch.minSecondPoolLiquidityEth);
  const seconds = db
    .prepare(
      `SELECT s.pool_id, s.token, s.fee, s.hooks, s.block_number, l.pool_id AS launch_id FROM census_pools s JOIN census_pools l ON l.token = s.token AND l.kind = 'launch'
       WHERE s.kind = 'second' AND s.fee <= ? AND (s.fee & ?) = 0 AND s.block_number <= ? ORDER BY s.pool_id`,
    )
    .all(MAX_TRACKED_FEE, 0x800000, endBlock) as { pool_id: string; token: string; fee: number; hooks: string; block_number: number; launch_id: string }[];
  const sumSwaps = db.prepare('SELECT eth_abs FROM census_swaps WHERE pool_id = ? AND block_number > ? AND block_number <= ?');
  const swapsIn = db.prepare('SELECT liquidity, sqrt_price_x96 FROM census_swaps WHERE pool_id = ? AND block_number > ? AND block_number <= ?');
  const sum = (id: string, from: number) => (sumSwaps.all(id, from, endBlock) as { eth_abs: string }[]).reduce((t, r) => t + BigInt(r.eth_abs), 0n);
  const pools = seconds
    .map((s) => {
      const from = Math.max(startBlock, s.block_number - 1);
      const sec = sum(s.pool_id, from);
      const lau = sum(s.launch_id, from);
      // The lowest active liquidity seen at any of the week's swaps, as ETH at that price (L / √P): liquidity that is
      // added and removed around a single trade does not count as liquidity resting in the pool.
      let liq: bigint | null = null;
      for (const x of swapsIn.all(s.pool_id, from, endBlock) as { liquidity: string; sqrt_price_x96: string }[]) {
        const v = BigInt(x.sqrt_price_x96) > 0n ? (BigInt(x.liquidity) << 96n) / BigInt(x.sqrt_price_x96) : 0n;
        if (liq === null || v < liq) liq = v;
      }
      const share = sec + lau > 0n ? ratioToFixed(sec * 100n, sec + lau, 2) : null;
      const qualifies = share !== null && liq !== null && Number(share) >= cfg.watch.routedSharePercent && liq >= minLiq;
      return { token: s.token, poolId: s.pool_id, feePercent: ratioToFixed(BigInt(s.fee), 10_000n, 2), hooks: s.hooks, secondEth: unitsToFixed(sec, 18, 6), launchEth: unitsToFixed(lau, 18, 6), sharePercent: share, liquidityEth: liq === null ? null : unitsToFixed(liq, 18, 6), qualifies, _sec: sec };
    })
    .sort((a, b) => (b._sec > a._sec ? 1 : b._sec < a._sec ? -1 : a.poolId < b.poolId ? -1 : 1));
  const routingMet = current ? pools.some((p) => p.qualifies) : null;

  // ---- holders, depth, tax
  const pick = (m: MarketMetrics, move: string) => m.depth.find((d) => d.move === move)!.quoteGross;
  const hooks = db
    .prepare("SELECT block_number, args FROM logs WHERE stream = 'hook:CreatorTaxCredited' AND block_number > ? AND block_number <= ? ORDER BY block_number, log_index")
    .all(startBlock, endBlock) as { block_number: number; args: string }[];
  let earned = 0n;
  let earnedUsd = 0n;
  let earnedUsdOk = usd !== null;
  for (const h of hooks) {
    const a = BigInt((JSON.parse(h.args) as { amount: string }).amount);
    earned += a;
    const u = usd ? usdAnswerAt(usd, h.block_number) : null;
    if (u === null) earnedUsdOk = false;
    else earnedUsd += a * u;
  }
  const fees = computeFees(db, { toBlock: BigInt(endBlock) });
  const claims = fees.claims.filter((c) => c.block > startBlock && c.block <= endBlock).map((c) => ({ block: c.block, txHash: c.txHash, thisMarketEth: c.attributedThisMarket, totalEth: c.amount }));

  const reasons: string[] = [];
  const failed = [...m0.checks, ...m1.checks].filter((c) => c.status === 'fail' && c.id !== 'usd-price-fresh');
  for (const c of failed) reasons.push(`check failed: ${c.id} (${c.detail})`);
  if (!current) reasons.push(scannedTo === null ? 'the second-pool census has not run; run mavren census' : `the second-pool census reaches block ${scannedTo}, before the end of the week (${endBlock})`);

  const usdFig = (raw: bigint, ok: boolean) => (ok ? unitsToFixed(raw / usdDec, 18, 2) : null);
  const fmtDay = (ts: number) => new Date(ts * 1000).toISOString().slice(0, 10);
  return {
    methodology: WEEKLY_METHODOLOGY,
    status: reasons.length ? 'DEGRADED' : 'VERIFIED',
    reasons,
    market: m1.market,
    week: { start: new Date(start * 1000).toISOString(), end: new Date(end * 1000).toISOString(), startBlock, endBlock, label: `${fmtDay(start)} to ${fmtDay(end - 1)}` },
    glance: {
      priceEth: { start: priceStr(p0), end: priceStr(p1), changePercent: changeOf(p0, p1) },
      priceUsd: { start: m0.price.usdPerToken, end: m1.price.usdPerToken },
      marketCapEth: { start: m0.valuation.fdvQuote, end: m1.valuation.fdvQuote },
      marketCapUsd: { start: m0.valuation.fdvUsd, end: m1.valuation.fdvUsd },
      high: hi ? { eth: priceStr(hi.r), marketCapEth: capStr(hi.r), at: new Date(hi.ts * 1000).toISOString() } : null,
      low: lo ? { eth: priceStr(lo.r), marketCapEth: capStr(lo.r), at: new Date(lo.ts * 1000).toISOString() } : null,
    },
    moves,
    trading: {
      volumeEth: unitsToFixed(volume, 18, 6),
      volumeUsd: usdFig(volumeUsdRaw, usdOk && inWeek.length > 0) ?? (inWeek.length === 0 ? '0.00' : null),
      trades: inWeek.length,
      buys: inWeek.filter((t) => t.side === 'buy').length,
      sells: inWeek.filter((t) => t.side === 'sell').length,
      buyEth: unitsToFixed(buyEth, 18, 6),
      sellEth: unitsToFixed(sellEth, 18, 6),
      traders: sides.size,
      boughtAndSold: [...sides.values()].filter((s) => s.size === 2).length,
      topBuyers: moversAll.filter((w) => !w.netEth.startsWith('-') && w.netEth !== '0.000000').slice(0, cfg.topWallets),
      topSellers: moversAll.filter((w) => w.netEth.startsWith('-')).slice(0, cfg.topWallets),
      unattributed: inWeek.filter((t) => !wallets.get(t.txHash)).length,
    },
    health: {
      depth5Eth: { start: { down: pick(m0, '-5%'), up: pick(m0, '+5%') }, end: { down: pick(m1, '-5%'), up: pick(m1, '+5%') } },
      hourlySwingPercent: swing(all, start, end, logTokenPrice(startSqrt, plan.tokenIsCurrency0), plan.tokenIsCurrency0),
    },
    holders: {
      start: { count: m0.holders.counts.holders, top10Percent: m0.holders.top10PercentOfCirculating },
      end: { count: m1.holders.counts.holders, top10Percent: m1.holders.top10PercentOfCirculating },
    },
    creatorTax: { earnedEth: unitsToFixed(earned, 18, 6), earnedUsd: usdFig(earnedUsd, earnedUsdOk && hooks.length > 0) ?? (hooks.length === 0 ? '0.00' : null), claims },
    watch: {
      calm: { thresholdPercent: cfg.watch.calmHourlySwingPercent, weeksNeeded: cfg.watch.calmWeeksNeeded, weeks, met: calmMet },
      routing: {
        coversFrom: getMeta(db, 'census_start_block') === undefined ? null : Number(getMeta(db, 'census_start_block')),
        scannedTo,
        current,
        sharePercentNeeded: cfg.watch.routedSharePercent,
        minLiquidityEth: cfg.watch.minSecondPoolLiquidityEth,
        secondPools: pools.length,
        pools: pools.slice(0, 5).map(({ _sec, ...p }) => (void _sec, p)),
        met: routingMet,
      },
    },
  };
}

/** The pool's sqrtPriceX96 at time `ts`: after the last trade at or before it, or the launch price. */
function computeStartSqrt(_db: Db, plan: IndexPlan, trades: TradeRow[], ts: number): string {
  let s: bigint | null = null;
  for (const t of trades) {
    if (t.timestamp > ts) break;
    s = t.sqrtPriceX96;
  }
  return (s ?? plan.initialSqrtPriceX96).toString();
}

function parseDecimal18(s: string): bigint {
  const [w, f = ''] = s.split('.');
  return BigInt(w! + f.padEnd(18, '0').slice(0, 18));
}

// ---- saved text version (the archive's .md and the command's output)

const n4 = (s: string | null, places = 4) => (s === null ? 'unknown' : Number(s).toFixed(places));
const yesNo = (m: boolean | null) => (m === null ? 'unknown' : m ? 'MET' : 'not met');

export function renderWeekly(r: WeeklyReview): string {
  const g = r.glance;
  const L: string[] = [];
  L.push(`# ${r.market.id} · weekly review · ${r.week.label}`, '');
  L.push(`Week ${r.week.start} to ${r.week.end} (blocks ${r.week.startBlock} to ${r.week.endBlock}) · status ${r.status} · ${r.methodology}`);
  for (const x of r.reasons) L.push(`- ${x}`);
  L.push('', '## Week at a glance', '');
  L.push('| | start | end |', '|---|---|---|');
  L.push(`| price (ETH) | ${g.priceEth.start} | ${g.priceEth.end} |`);
  L.push(`| price (USD) | ${g.priceUsd.start ?? 'unknown'} | ${g.priceUsd.end ?? 'unknown'} |`);
  L.push(`| market cap (ETH) | ${n4(g.marketCapEth.start)} | ${n4(g.marketCapEth.end)} |`);
  L.push(`| market cap (USD) | ${g.marketCapUsd.start ?? 'unknown'} | ${g.marketCapUsd.end ?? 'unknown'} |`, '');
  L.push(`Change ${g.priceEth.changePercent ?? 'unknown'}% in ETH.`);
  if (g.high && g.low) L.push(`High ${n4(g.high.marketCapEth)} ETH market cap at ${g.high.at}; low ${n4(g.low.marketCapEth)} ETH at ${g.low.at}.`);
  else L.push('No trades this week.');
  L.push('', '## Biggest hourly moves', '');
  if (r.moves.length === 0) L.push('None: the price did not move.');
  for (const m of r.moves) {
    L.push(`- ${m.hourStart} (1 hour): ${m.changePercent}% (${m.trades} trades)`);
    for (const w of m.wallets) L.push(`  - ${w.address} net ${w.netEth} ETH (${w.buys} buys, ${w.sells} sells)`);
  }
  const t = r.trading;
  L.push('', '## Who traded', '');
  L.push(`${t.volumeEth} ETH${t.volumeUsd === null ? '' : ` ($${t.volumeUsd})`} in ${t.trades} trades: ${t.buys} buys (${t.buyEth} ETH), ${t.sells} sells (${t.sellEth} ETH).`);
  L.push(`${t.traders} wallets traded; ${t.boughtAndSold} both bought and sold; ${t.unattributed} trade(s) not attributed to a wallet.`);
  L.push('', 'Top net buyers:', ...t.topBuyers.map((w) => `- ${w.address} +${w.netEth} ETH (${w.buys} buys, ${w.sells} sells)`));
  L.push('', 'Top net sellers:', ...t.topSellers.map((w) => `- ${w.address} ${w.netEth} ETH (${w.buys} buys, ${w.sells} sells)`));
  const h = r.health;
  L.push('', '## Market health', '');
  L.push(`ETH to move the price 5%: down ${n4(h.depth5Eth.start.down)} → ${n4(h.depth5Eth.end.down)}; up ${n4(h.depth5Eth.start.up)} → ${n4(h.depth5Eth.end.up)}.`);
  L.push(`Hourly price swing (standard deviation of hourly log returns): ${h.hourlySwingPercent ?? 'unknown'}%.`);
  L.push('', '## Holders and creator tax', '');
  L.push(`Holders ${r.holders.start.count} → ${r.holders.end.count}; top 10 own ${n4(r.holders.start.top10Percent, 2)}% → ${n4(r.holders.end.top10Percent, 2)}% of circulating supply.`);
  L.push(`Creator tax earned: ${r.creatorTax.earnedEth} ETH${r.creatorTax.earnedUsd === null ? '' : ` ($${r.creatorTax.earnedUsd})`}. Claims: ${r.creatorTax.claims.length}.`);
  for (const c of r.creatorTax.claims) L.push(`- block ${c.block}: ${c.thisMarketEth} ETH for this market (${c.totalEth} ETH claimed in all), ${c.txHash}`);
  const w = r.watch;
  L.push('', '## Second-pool watch (D-008; reported only)', '');
  L.push(`1. Calmer price — ${yesNo(w.calm.met)}: hourly swing below ${w.calm.thresholdPercent}% for ${w.calm.weeksNeeded} full weeks in a row.`);
  for (const k of w.calm.weeks) L.push(`   - week from ${k.start.slice(0, 10)}: ${k.hourlySwingPercent ?? 'unknown'}%${k.calm ? ' (calm)' : ''}`);
  L.push(`2. Real trading in a second pool — ${yesNo(w.routing.met)}: a Clanker token's second pool (fee ≤ 1%) taking ≥ ${w.routing.sharePercentNeeded}% of its token's ETH trading with ≥ ${w.routing.minLiquidityEth} ETH of active liquidity.`);
  L.push(`   Census ${w.routing.scannedTo === null ? 'not run' : `of pools created from block ${w.routing.coversFrom}, scanned to block ${w.routing.scannedTo}${w.routing.current ? '' : ' (behind the week)'}`}; ${w.routing.secondPools} candidate second pool(s).`);
  for (const p of w.routing.pools) L.push(`   - ${p.token} pool ${p.poolId.slice(0, 10)}… fee ${p.feePercent}%: ${p.secondEth} ETH vs ${p.launchEth} ETH in its launch pool (${p.sharePercent ?? '–'}%), liquidity ${p.liquidityEth ?? 'unknown'} ETH${p.qualifies ? ' — qualifies' : ''}`);
  L.push('', '_A small market: weekly figures swing a lot and one wallet can change them. Information, not advice._');
  return L.join('\n') + '\n';
}

/** Saves weekly-<last day>.json and .md; the same review gives the same bytes. */
export async function saveWeekly(r: WeeklyReview, dir: string): Promise<{ json: string; text: string; base: string }> {
  await mkdir(dir, { recursive: true });
  const base = join(dir, `weekly-${r.week.label.slice(-10)}`);
  const json = JSON.stringify(r, null, 2) + '\n';
  const text = renderWeekly(r);
  await writeFile(`${base}.json`, json, 'utf8');
  await writeFile(`${base}.md`, text, 'utf8');
  return { json, text, base };
}

