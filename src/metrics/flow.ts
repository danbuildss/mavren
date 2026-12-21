import { protocolAddresses, type CodeKind } from '../indexer/enrich.js';
import type { IndexPlan } from '../indexer/plan.js';
import { computeBalances } from '../indexer/sync.js';
import type { Db } from '../store/db.js';
import { ratioToFixed, unitsToFixed } from '../util/decimal.js';

/**
 * Trading activity and holders (methodology: docs/methodology/market-metrics.md, part B).
 * Amounts are exact (bigint); statistics over many trades (volatility, markouts) use float64 and are
 * reported to 4 decimal places, which is far inside float64 precision.
 */

export interface TradeRow {
  block: number;
  logIndex: number;
  timestamp: number;
  txHash: string;
  side: 'buy' | 'sell';
  quoteGross: bigint;
  quoteNet: bigint;
  quoteTax: bigint;
  tokens: bigint;
  sqrtPriceX96: bigint;
  sender: string | null;
  executor: string;
  swapSender: string;
}

export function loadTrades(db: Db, to: number): TradeRow[] {
  const rows = db
    .prepare(
      `SELECT t.block_number, t.log_index, k.timestamp, t.tx_hash, t.side, t.quote_gross, t.quote_net, t.quote_tax, t.token_amount,
              t.sqrt_price_x96, x.from_address, t.executor, t.swap_sender
       FROM trades t LEFT JOIN blocks k ON k.block_number = t.block_number LEFT JOIN txs x ON x.tx_hash = t.tx_hash
       WHERE t.block_number <= ? ORDER BY t.block_number, t.log_index`,
    )
    .all(to) as Record<string, string | number | null>[];
  return rows.map((r) => ({
    block: Number(r.block_number),
    logIndex: Number(r.log_index),
    timestamp: r.timestamp === null ? NaN : Number(r.timestamp),
    txHash: String(r.tx_hash),
    side: r.side as 'buy' | 'sell',
    quoteGross: BigInt(r.quote_gross as string),
    quoteNet: BigInt(r.quote_net as string),
    quoteTax: BigInt(r.quote_tax as string),
    tokens: BigInt(r.token_amount as string),
    sqrtPriceX96: BigInt(r.sqrt_price_x96 as string),
    sender: r.from_address === null ? null : String(r.from_address),
    executor: String(r.executor),
    swapSender: String(r.swap_sender),
  }));
}

// ---- USD series (Chainlink AnswerUpdated), in memory for per-trade lookups

export interface UsdSeries {
  blocks: number[];
  logIndexes: number[];
  answers: bigint[];
  decimals: number;
}

export function loadUsdSeries(db: Db, plan: IndexPlan, to: number): UsdSeries | null {
  if (!plan.usdFeed) return null;
  const rows = db
    .prepare("SELECT block_number, log_index, args FROM logs WHERE stream = 'usd:AnswerUpdated' AND block_number <= ? ORDER BY block_number, log_index")
    .all(to) as { block_number: number; log_index: number; args: string }[];
  return {
    blocks: rows.map((r) => r.block_number),
    logIndexes: rows.map((r) => r.log_index),
    answers: rows.map((r) => BigInt((JSON.parse(r.args) as { current: string }).current)),
    decimals: plan.usdFeed.decimals,
  };
}

/** The answer in force at a block (last update at or before it), or null before the first update. */
export function usdAnswerAt(series: UsdSeries, block: number): bigint | null {
  let lo = 0;
  let hi = series.blocks.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (series.blocks[mid]! <= block) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found < 0 ? null : series.answers[found]!;
}

// ---- volume windows and traders

export const WINDOWS = [
  { id: '24h', seconds: 86_400 },
  { id: '7d', seconds: 7 * 86_400 },
  { id: '30d', seconds: 30 * 86_400 },
  { id: 'all', seconds: Infinity },
] as const;

export interface VolumeWindow {
  window: string;
  from: string | null;
  trades: number;
  buys: number;
  sells: number;
  quoteGross: string;
  quoteNet: string;
  quoteTax: string;
  buyQuoteGross: string;
  sellQuoteGross: string;
  /** Sum over trades of gross ETH × the ETH/USD price in force at that trade's block. */
  usdGross: string | null;
  /** Distinct transaction senders (tx.from). */
  uniqueSenders: number;
  /** Distinct wallets by token flow (the address that received or sent the tokens). */
  uniqueWallets: number;
  /** Trades whose sender has not been fetched (counted, never guessed). */
  missingSenders: number;
}

/**
 * The wallet behind each trade transaction, by token flow: the address whose token balance changed most in
 * the transaction, excluding the pool manager, the hook, the token contract and the routers that executed trades.
 * A transaction sender (tx.from) can be a relayer or bundler acting for a smart wallet; the token flow shows
 * whose balance actually changed.
 */
export function tradeWallets(db: Db, plan: IndexPlan, trades: TradeRow[]): Map<string, string | null> {
  const infra = new Set<string>([plan.poolManager, plan.hook, plan.token, '0x0000000000000000000000000000000000000000']);
  for (const t of trades) {
    infra.add(t.executor);
    infra.add(t.swapSender);
  }
  const txs = [...new Set(trades.map((t) => t.txHash))];
  const stmt = db.prepare("SELECT args FROM logs WHERE stream = 'token:Transfer' AND tx_hash = ?");
  const out = new Map<string, string | null>();
  for (const h of txs) {
    const delta = new Map<string, bigint>();
    for (const { args } of stmt.all(h) as { args: string }[]) {
      const { from, to, value } = JSON.parse(args) as { from: string; to: string; value: string };
      const v = BigInt(value);
      delta.set(from, (delta.get(from) ?? 0n) - v);
      delta.set(to, (delta.get(to) ?? 0n) + v);
    }
    let best: string | null = null;
    let bestAbs = 0n;
    for (const [a, d] of delta) {
      if (infra.has(a)) continue;
      const abs = d < 0n ? -d : d;
      if (abs > bestAbs || (abs === bestAbs && best !== null && a < best)) {
        best = a;
        bestAbs = abs;
      }
    }
    out.set(h, bestAbs > 0n ? best : null);
  }
  return out;
}

export function volumeWindows(trades: TradeRow[], wallets: Map<string, string | null>, reportTs: number, plan: IndexPlan, usd: UsdSeries | null): VolumeWindow[] {
  const q = (x: bigint) => unitsToFixed(x, plan.quoteDecimals, 18);
  return WINDOWS.map((w) => {
    const from = w.seconds === Infinity ? -Infinity : reportTs - w.seconds;
    const inWin = trades.filter((t) => t.timestamp > from);
    let gross = 0n;
    let net = 0n;
    let tax = 0n;
    let buyG = 0n;
    let sellG = 0n;
    let usdNum = 0n;
    let usdMissing = false;
    for (const t of inWin) {
      gross += t.quoteGross;
      net += t.quoteNet;
      tax += t.quoteTax;
      if (t.side === 'buy') buyG += t.quoteGross;
      else sellG += t.quoteGross;
      if (usd) {
        const a = usdAnswerAt(usd, t.block);
        if (a === null) usdMissing = true;
        else usdNum += t.quoteGross * a;
      }
    }
    return {
      window: w.id,
      from: w.seconds === Infinity ? null : new Date(from * 1000).toISOString(),
      trades: inWin.length,
      buys: inWin.filter((t) => t.side === 'buy').length,
      sells: inWin.filter((t) => t.side === 'sell').length,
      quoteGross: q(gross),
      quoteNet: q(net),
      quoteTax: q(tax),
      buyQuoteGross: q(buyG),
      sellQuoteGross: q(sellG),
      usdGross: usd && !usdMissing ? ratioToFixed(usdNum, 10n ** BigInt(plan.quoteDecimals + usd.decimals), 2) : null,
      uniqueSenders: new Set(inWin.map((t) => t.sender).filter((s) => s !== null)).size,
      uniqueWallets: new Set(inWin.map((t) => wallets.get(t.txHash)).filter((s) => s !== null && s !== undefined)).size,
      missingSenders: inWin.filter((t) => t.sender === null).length,
    };
  });
}

// ---- prices over time

/** Natural log of the token price in quote units (raw), from sqrtPriceX96. Token = currency1 ⇒ price ∝ 1/sqrtP². */
export function logTokenPrice(sqrtPriceX96: bigint, tokenIsCurrency0: boolean): number {
  const ls = Math.log(Number(sqrtPriceX96));
  const l96 = 96 * Math.LN2;
  return tokenIsCurrency0 ? 2 * (ls - l96) : -2 * (ls - l96);
}

/** Close prices (log) at the end of each bucket, carrying the last price forward through buckets without trades. */
export function closes(trades: TradeRow[], start: number, end: number, bucket: number, initialLogPrice: number, tokenIsCurrency0: boolean): number[] {
  const out: number[] = [];
  let i = 0;
  let last = initialLogPrice;
  for (let t = start + bucket; t <= end; t += bucket) {
    while (i < trades.length && trades[i]!.timestamp <= t) {
      last = logTokenPrice(trades[i]!.sqrtPriceX96, tokenIsCurrency0);
      i++;
    }
    out.push(last);
  }
  return out;
}

export function stdev(xs: number[]): number | null {
  if (xs.length < 2) return null;
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (xs.length - 1));
}

export interface Volatility {
  bucket: 'hour' | 'day';
  window: string;
  returns: number;
  /** Sample standard deviation of log returns per bucket, in percent. */
  stdevPercent: string | null;
  /** Scaled to a year of 24/7 trading (×√8760 hourly, ×√365 daily), in percent. */
  annualisedPercent: string | null;
  /** Buckets with no trade (the price is carried forward, so their return is 0). */
  emptyBuckets: number;
}

export function volatility(trades: TradeRow[], launchTs: number, reportTs: number, initialLogPrice: number, tokenIsCurrency0: boolean): Volatility[] {
  const specs = [
    { bucket: 'hour' as const, seconds: 3600, window: '7d', span: 7 * 86_400, perYear: 8760 },
    { bucket: 'hour' as const, seconds: 3600, window: '30d', span: 30 * 86_400, perYear: 8760 },
    { bucket: 'day' as const, seconds: 86_400, window: '30d', span: 30 * 86_400, perYear: 365 },
    { bucket: 'day' as const, seconds: 86_400, window: 'all', span: Infinity, perYear: 365 },
  ];
  return specs.map((s) => {
    // buckets end at the report time and count back; the series starts at launch
    const n = Math.floor((reportTs - launchTs) / s.seconds);
    const all = closes(trades, reportTs - n * s.seconds, reportTs, s.seconds, initialLogPrice, tokenIsCurrency0);
    const startPrice = (() => {
      const t0 = reportTs - n * s.seconds;
      let p = initialLogPrice;
      for (const t of trades) {
        if (t.timestamp > t0) break;
        p = logTokenPrice(t.sqrtPriceX96, tokenIsCurrency0);
      }
      return p;
    })();
    const series = [startPrice, ...all];
    const keep = s.span === Infinity ? series.length : Math.min(series.length, Math.floor(s.span / s.seconds) + 1);
    const window = series.slice(series.length - keep);
    const rets = window.slice(1).map((p, i) => p - window[i]!);
    const sd = stdev(rets);
    return {
      bucket: s.bucket,
      window: s.window,
      returns: rets.length,
      stdevPercent: sd === null ? null : (sd * 100).toFixed(4),
      annualisedPercent: sd === null ? null : (sd * Math.sqrt(s.perYear) * 100).toFixed(4),
      emptyBuckets: rets.filter((r) => r === 0).length,
    };
  });
}

// ---- markouts

export const MARKOUT_HORIZONS = [
  { id: '5m', seconds: 300 },
  { id: '1h', seconds: 3600 },
  { id: '24h', seconds: 86_400 },
] as const;

export interface Markout {
  horizon: string;
  side: 'buy' | 'sell' | 'all';
  trades: number;
  /** Mean of the trader's markout, weighted by gross ETH, in percent. */
  weightedMeanPercent: string | null;
  medianPercent: string | null;
  /** Share of trades whose markout is positive (the trader would be ahead at the mid price h later). */
  positiveShare: string | null;
}

/**
 * Trader markout at horizon h, relative to the trader's own price (tax included):
 * buy (mid(t+h) − price paid) / price paid; sell (price received − mid(t+h)) / price received.
 * Positive means the trader was ahead; the pool (the liquidity) was on the other side. A sell's markout
 * is at most +100% (the price going to zero); a buy's is at least −100%.
 */
export function markouts(trades: TradeRow[], reportTs: number, tokenIsCurrency0: boolean): Markout[] {
  const out: Markout[] = [];
  const q192 = 1n << 192n;
  for (const h of MARKOUT_HORIZONS) {
    const rows: { side: 'buy' | 'sell'; m: number; w: number }[] = [];
    let j = 0;
    for (let i = 0; i < trades.length; i++) {
      const t = trades[i]!;
      if (t.tokens === 0n || t.timestamp + h.seconds > reportTs) continue;
      const until = t.timestamp + h.seconds;
      if (j < i) j = i;
      while (j + 1 < trades.length && trades[j + 1]!.timestamp <= until) j++;
      const s = trades[j]!.sqrtPriceX96;
      // mid (quote per token, raw) as numerator/denominator
      const [mn, md] = tokenIsCurrency0 ? [s * s, q192] : [q192, s * s];
      const paid = t.side === 'buy' ? t.quoteGross : t.quoteNet;
      if (paid === 0n) continue;
      // r = mid(t+h) / own price = (mn/md) / (paid/tokens) = mn·tokens / (md·paid)
      const r = Number((mn * t.tokens * 10n ** 18n) / (md * paid)) / 1e18;
      rows.push({ side: t.side, m: t.side === 'buy' ? r - 1 : 1 - r, w: Number(t.quoteGross) });
    }
    for (const side of ['buy', 'sell', 'all'] as const) {
      const r = side === 'all' ? rows : rows.filter((x) => x.side === side);
      const sorted = r.map((x) => x.m).sort((a, b) => a - b);
      const wsum = r.reduce((a, x) => a + x.w, 0);
      const median = sorted.length === 0 ? null : sorted.length % 2 ? sorted[(sorted.length - 1) / 2]! : (sorted[sorted.length / 2 - 1]! + sorted[sorted.length / 2]!) / 2;
      out.push({
        horizon: h.id,
        side,
        trades: r.length,
        weightedMeanPercent: wsum > 0 ? ((r.reduce((a, x) => a + x.m * x.w, 0) / wsum) * 100).toFixed(4) : null,
        medianPercent: median === null ? null : (median * 100).toFixed(4),
        positiveShare: r.length ? ((r.filter((x) => x.m > 0).length / r.length) * 100).toFixed(2) : null,
      });
    }
  }
  return out;
}

// ---- holders

export interface HolderRow {
  address: string;
  kind: CodeKind | 'unknown';
  balance: string;
  percentOfCirculating: string;
  percentOfSupply: string;
}

export interface Holders {
  block: string;
  /** Code kinds are read at the last synced block. */
  codeKindsAtBlock: string | null;
  totalHolders: number;
  protocol: { address: string; label: string; balance: string; percentOfSupply: string }[];
  counts: { holders: number; accounts: number; delegated: number; contracts: number; unknown: number };
  /** Total supply minus protocol-held tokens. */
  circulating: string;
  top1PercentOfCirculating: string;
  top10PercentOfCirculating: string;
  top10PercentOfSupply: string;
  top10: HolderRow[];
}

export function holders(db: Db, plan: IndexPlan, to: number, supply: bigint): { result: Holders; balances: Map<string, bigint>; circulating: bigint } {
  const balances = computeBalances(db, to);
  const protocol = protocolAddresses(plan);
  const kinds = new Map((db.prepare('SELECT address, code_kind FROM accounts').all() as { address: string; code_kind: CodeKind }[]).map((r) => [r.address, r.code_kind]));
  const kindsBlock = (db.prepare('SELECT MAX(block_number) AS b FROM accounts').get() as { b: number | null }).b;
  const held = [...balances.entries()].filter(([, v]) => v > 0n);
  const prot = held.filter(([a]) => protocol.has(a));
  const real = held.filter(([a]) => !protocol.has(a)).sort((a, b) => (b[1] > a[1] ? 1 : b[1] < a[1] ? -1 : a[0].localeCompare(b[0])));
  const protHeld = prot.reduce((s, [, v]) => s + v, 0n);
  const circ = supply - protHeld;
  const pct = (v: bigint, of: bigint) => (of === 0n ? '0' : ratioToFixed(v * 100n, of, 4));
  const t = (v: bigint) => unitsToFixed(v, plan.tokenDecimals, 6);
  const top10 = real.slice(0, 10);
  const top10Sum = top10.reduce((s, [, v]) => s + v, 0n);
  const kindOf = (a: string) => kinds.get(a) ?? 'unknown';
  return {
    balances,
    circulating: circ,
    result: {
      block: String(to),
      codeKindsAtBlock: kindsBlock === null ? null : String(kindsBlock),
      totalHolders: held.length,
      protocol: prot.map(([a, v]) => ({ address: a, label: protocol.get(a)!, balance: t(v), percentOfSupply: pct(v, supply) })),
      counts: {
        holders: real.length,
        accounts: real.filter(([a]) => kindOf(a) === 'account').length,
        delegated: real.filter(([a]) => kindOf(a) === 'delegated').length,
        contracts: real.filter(([a]) => kindOf(a) === 'contract').length,
        unknown: real.filter(([a]) => kindOf(a) === 'unknown').length,
      },
      circulating: t(circ),
      top1PercentOfCirculating: real[0] ? pct(real[0][1], circ) : '0',
      top10PercentOfCirculating: pct(top10Sum, circ),
      top10PercentOfSupply: pct(top10Sum, supply),
      top10: top10.map(([a, v]) => ({ address: a, kind: kindOf(a), balance: t(v), percentOfCirculating: pct(v, circ), percentOfSupply: pct(v, supply) })),
    },
  };
}

// ---- holder facts (anomalies, reported as facts only)

export interface HolderFacts {
  launchWindow: { seconds: number; buys: number; wallets: number; tokensBought: string; percentOfSupply: string; walletsStillHolding: number; tokensHeldNow: string };
  /** Holders with ≥ 1% of circulating supply whose tokens arrived mostly (> 50%) by transfers outside trades. */
  receivedByTransfer: { address: string; kind: string; balance: string; percentOfCirculating: string; receivedByTransfer: string; receivedInTrades: string; mainSender: string }[];
  /** Holders with ≥ 5% of circulating supply. */
  largeHolders: { address: string; percentOfCirculating: string }[];
  /** Wallets that both bought and sold within one block. */
  sameBlockRoundTrips: { wallets: number; blocks: number };
}

export function holderFacts(
  db: Db,
  plan: IndexPlan,
  trades: TradeRow[],
  wallets: Map<string, string | null>,
  balances: Map<string, bigint>,
  circ: bigint,
  launchTs: number,
  to: number,
  supply: bigint,
): HolderFacts {
  const t = (v: bigint) => unitsToFixed(v, plan.tokenDecimals, 6);
  const pct = (v: bigint, of: bigint) => (of === 0n ? '0' : ratioToFixed(v * 100n, of, 4));
  const protocol = protocolAddresses(plan);

  // launch window: buys within 60 seconds of the launch block's timestamp
  const LAUNCH_WINDOW = 60;
  const early = trades.filter((x) => x.side === 'buy' && x.timestamp - launchTs <= LAUNCH_WINDOW);
  const earlyWallets = new Set(early.map((x) => wallets.get(x.txHash)).filter((w): w is string => !!w));
  const bought = early.reduce((s, x) => s + x.tokens, 0n);
  const stillHolding = [...earlyWallets].filter((w) => (balances.get(w) ?? 0n) > 0n);
  const heldNow = stillHolding.reduce((s, w) => s + (balances.get(w) ?? 0n), 0n);

  // inflows by trade vs plain transfer, per address
  const tradeTxs = new Set(trades.map((x) => x.txHash));
  const inTrade = new Map<string, bigint>();
  const inTransfer = new Map<string, bigint>();
  const senders = new Map<string, Map<string, bigint>>();
  for (const { tx_hash, args } of db.prepare("SELECT tx_hash, args FROM logs WHERE stream = 'token:Transfer' AND block_number <= ?").all(to) as { tx_hash: string; args: string }[]) {
    const { from, to: dest, value } = JSON.parse(args) as { from: string; to: string; value: string };
    const v = BigInt(value);
    const m = tradeTxs.has(tx_hash) ? inTrade : inTransfer;
    m.set(dest, (m.get(dest) ?? 0n) + v);
    if (!tradeTxs.has(tx_hash)) {
      const s = senders.get(dest) ?? new Map<string, bigint>();
      s.set(from, (s.get(from) ?? 0n) + v);
      senders.set(dest, s);
    }
  }
  const threshold = circ / 100n;
  const receivedByTransfer = [...balances.entries()]
    .filter(([a, v]) => !protocol.has(a) && v >= threshold && v > 0n)
    .filter(([a]) => {
      const tr = inTransfer.get(a) ?? 0n;
      const td = inTrade.get(a) ?? 0n;
      return tr * 2n > tr + td;
    })
    .sort((a, b) => (b[1] > a[1] ? 1 : b[1] < a[1] ? -1 : 0))
    .map(([a, v]) => {
      const main = [...(senders.get(a) ?? new Map<string, bigint>()).entries()].sort((x, y) => (y[1] > x[1] ? 1 : y[1] < x[1] ? -1 : 0))[0];
      const kind = (db.prepare('SELECT code_kind FROM accounts WHERE address = ?').get(a) as { code_kind: string } | undefined)?.code_kind ?? 'unknown';
      return { address: a, kind, balance: t(v), percentOfCirculating: pct(v, circ), receivedByTransfer: t(inTransfer.get(a) ?? 0n), receivedInTrades: t(inTrade.get(a) ?? 0n), mainSender: main ? main[0] : '' };
    });

  const largeHolders = [...balances.entries()]
    .filter(([a, v]) => !protocol.has(a) && v * 20n >= circ && v > 0n)
    .sort((a, b) => (b[1] > a[1] ? 1 : -1))
    .map(([a, v]) => ({ address: a, percentOfCirculating: pct(v, circ) }));

  // same-block round trips by wallet
  const byKey = new Map<string, Set<string>>();
  for (const x of trades) {
    const w = wallets.get(x.txHash);
    if (!w) continue;
    const k = `${x.block}:${w}`;
    const s = byKey.get(k) ?? new Set<string>();
    s.add(x.side);
    byKey.set(k, s);
  }
  const rt = [...byKey.entries()].filter(([, s]) => s.size === 2).map(([k]) => k);

  return {
    launchWindow: {
      seconds: LAUNCH_WINDOW,
      buys: early.length,
      wallets: earlyWallets.size,
      tokensBought: t(bought),
      percentOfSupply: pct(bought, supply),
      walletsStillHolding: stillHolding.length,
      tokensHeldNow: t(heldNow),
    },
    receivedByTransfer,
    largeHolders,
    sameBlockRoundTrips: { wallets: new Set(rt.map((k) => k.split(':')[1])).size, blocks: new Set(rt.map((k) => k.split(':')[0])).size },
  };
}
