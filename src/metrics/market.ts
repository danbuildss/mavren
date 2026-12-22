import type { Check } from '../discovery/passport.js';
import type { OnlineChecks } from '../indexer/onlineChecks.js';
import { loadPlan } from '../indexer/stats.js';
import type { IndexPlan } from '../indexer/plan.js';
import { getMeta, type Db } from '../store/db.js';
import { ratioToFixed, unitsToFixed } from '../util/decimal.js';
import { MavrenError } from '../util/errors.js';
import type { GeckoTerminalHistory, GeckoTerminalSnapshot } from '../crosscheck/geckoterminal.js';
import { holderFacts, holders, loadTrades, logTokenPrice, loadUsdSeries, markouts, tradeWallets, volatility, volumeWindows, type HolderFacts, type Holders, type Markout, type Volatility, type VolumeWindow } from './flow.js';
import { buildPoolModel, buyToPrice, midPriceRaw, poolReserves, replaySwaps, sellCeiling, sellToPrice, simulateBuy, simulateSell, type PoolModel } from './pool.js';
import { toUsd, usdAt, type UsdPrice } from './usd.js';

export const METRICS_METHODOLOGY = 'market-metrics/1';
export const DEFAULT_SIZES = ['0.01', '0.05', '0.1', '0.5', '1'];
const DEPTH_MOVES = [2n, 5n, 10n];

export interface MarketMetrics {
  methodology: typeof METRICS_METHODOLOGY;
  /** VERIFIED: all checks pass. DEGRADED: only the USD price is stale or missing (ETH figures stand). FAILED: anything else. */
  status: 'VERIFIED' | 'DEGRADED' | 'FAILED';
  market: { id: string; token: string; poolId: string };
  block: { number: string; timestamp: string | null; syncedBlock: string };
  usd: { quotePerUsdFeed: string; answer: string; usdPerQuote: string; updatedAt: string; ageSeconds: number | null; fresh: boolean; feed: string } | null;
  price: { quotePerToken: string; tokenPerQuote: string; usdPerToken: string | null; sqrtPriceX96: string; tick: number };
  valuation: { totalSupply: string; fdvQuote: string; fdvUsd: string | null };
  liquidity: { inRange: string; positions: { tickLower: number; tickUpper: number; liquidity: string }[] };
  /** Quote needed to move the token price by ±x%, tax included for the trader. */
  depth: { move: string; side: 'buy' | 'sell'; quoteGross: string; quoteTax: string; quoteNet: string; tokens: string; usd: string | null; reachable: boolean }[];
  /** Cost of typical trades. impactPercent includes tax; poolImpactPercent is the pool alone; priceMovePercent is the mid-price change. */
  impact: { side: 'buy' | 'sell'; sizeQuote: string; tokens: string; quoteNet: string; impactPercent: string; poolImpactPercent: string; priceMovePercent: string; usd: string | null }[];
  /** The most quote currency sellers could take out of the pool in total. */
  sellCeiling: { quoteGross: string; quoteNet: string; usd: string | null; tokensNeeded: string; netQuoteInflow: string; roundingRemainder: string };
  replay: { swaps: number; exact: number; exactInput: number; exactOutput: number };
  /** What the pool holds for its positions; the PoolManager's token balance also covers other pools. */
  reserves: { quote: string; token: string; usd: string | null; poolManagerTokenBalance: string; tokenNotInThisPool: string };
  volume: VolumeWindow[];
  volatility: Volatility[];
  markouts: Markout[];
  holders: Holders;
  holderFacts: HolderFacts;
  crossCheck: CrossCheck | null;
  checks: Check[];
}

export interface CrossCheck {
  source: 'geckoterminal';
  fetchedAt: string;
  /** Seconds between the report block and the fetch. GeckoTerminal's figures are for the fetch time. */
  secondsAfterBlock: number | null;
  ok: boolean;
  error?: string;
  rows: { item: string; mavren: string | null; geckoterminal: string; differencePercent: string | null }[];
}

export function computeMetrics(db: Db, options: { toBlock?: bigint; sizes?: string[] } = {}): MarketMetrics {
  const plan = loadPlan(db);
  const syncedBlock = BigInt(getMeta(db, 'synced_block') ?? '-1');
  const toBlock = options.toBlock ?? syncedBlock;
  if (toBlock > syncedBlock) throw new MavrenError('USAGE', `data only reaches block ${syncedBlock}; cannot report up to ${toBlock}`);
  if (toBlock < plan.launchBlock) throw new MavrenError('USAGE', `block ${toBlock} is before the launch block ${plan.launchBlock}`);
  const to = Number(toBlock);
  const atSynced = toBlock === syncedBlock;

  const model = buildPoolModel(db, plan, to);
  const usd = usdAt(db, plan, to);
  const fmtQ = (x: bigint) => unitsToFixed(x, plan.quoteDecimals, 18);
  const fmtT = (x: bigint) => unitsToFixed(x, plan.tokenDecimals, 6);
  const usdOf = (x: bigint) => toUsd(x, plan.quoteDecimals, usd);

  // ---- price (decimals applied: quote per token = raw ratio × 10^(tokenDec − quoteDec))
  const raw = midPriceRaw(model);
  const decAdj = 10n ** BigInt(Math.abs(plan.tokenDecimals - plan.quoteDecimals));
  const [pn, pd] = plan.tokenDecimals >= plan.quoteDecimals ? [raw.numerator * decAdj, raw.denominator] : [raw.numerator, raw.denominator * decAdj];
  const usdPerToken = usd ? ratioToFixed(pn * usd.answer, pd * 10n ** BigInt(usd.decimals), 12) : null;

  const supply = BigInt(getMeta(db, 'total_supply') ?? '0');
  const fdvRaw = (supply * raw.numerator) / raw.denominator; // quote raw units

  // ---- depth
  const depth: MarketMetrics['depth'] = [];
  for (const x of DEPTH_MOVES) {
    const b = buyToPrice(model, 100n + x, 100n);
    depth.push({ move: `+${x}%`, side: 'buy', quoteGross: fmtQ(b.quoteGross), quoteTax: fmtQ(b.quoteTax), quoteNet: fmtQ(b.quoteNet), tokens: fmtT(b.tokensOut), usd: usdOf(b.quoteGross), reachable: b.hitLimit });
    const s = sellToPrice(model, 100n - x, 100n);
    depth.push({ move: `-${x}%`, side: 'sell', quoteGross: fmtQ(s.quoteGross), quoteTax: fmtQ(s.quoteTax), quoteNet: fmtQ(s.quoteNet), tokens: fmtT(s.tokensIn), usd: usdOf(s.quoteGross), reachable: s.hitLimit });
  }

  // ---- impact for typical sizes
  const impact: MarketMetrics['impact'] = [];
  for (const size of options.sizes ?? DEFAULT_SIZES) {
    const sizeRaw = parseUnits(size, plan.quoteDecimals);
    impact.push(...impactFor(model, plan, sizeRaw, raw, usd));
  }

  // ---- sell ceiling vs the net quote that has flowed into the pool
  const ceiling = sellCeiling(model);
  const inflow = netQuoteInflow(db, plan, to);
  const remainder = inflow - ceiling.quoteGross;

  const replay = replaySwaps(db, plan, to);

  // ---- part B: trades over time, traders, holders
  const tsRow = db.prepare('SELECT timestamp FROM blocks WHERE block_number = ?').get(to) as { timestamp: number } | undefined;
  if (!tsRow) throw new MavrenError('USAGE', `block ${to} has no stored timestamp; report at the synced block or at a block with a trade or transfer`);
  const reportTs = tsRow.timestamp;
  const launchRow = db.prepare('SELECT timestamp FROM blocks WHERE block_number = ?').get(Number(plan.launchBlock)) as { timestamp: number } | undefined;
  if (!launchRow) throw new MavrenError('STORE_ERROR', 'the launch block has no stored timestamp; run mavren sync');
  const trades = loadTrades(db, to);
  const series = loadUsdSeries(db, plan, to);
  const wallets = tradeWallets(db, plan, trades);
  const volume = volumeWindows(trades, wallets, reportTs, plan, series);
  const initialLog = logTokenPrice(plan.initialSqrtPriceX96, plan.tokenIsCurrency0);
  const vol = volatility(trades, launchRow.timestamp, reportTs, initialLog, plan.tokenIsCurrency0);
  const marks = markouts(trades, reportTs, plan.tokenIsCurrency0);
  const hold = holders(db, plan, to, supply);
  const facts = holderFacts(db, plan, trades, wallets, hold.balances, hold.circulating, launchRow.timestamp, to, supply);
  const reserves = poolReserves(model);
  const pmTokens = hold.balances.get(plan.poolManager) ?? 0n;
  const reserveUsd = usd ? ratioToFixed((reserves.quote * raw.denominator + reserves.token * raw.numerator) * usd.answer, raw.denominator * 10n ** BigInt(plan.quoteDecimals + usd.decimals), 2) : null;

  // ---- checks
  const checks: Check[] = [];
  const add = (id: string, description: string, ok: boolean, detail: string) => checks.push({ id, description, status: ok ? 'pass' : 'fail', detail });
  add('pool-replay-exact', 'Replaying every stored swap through the pool model reproduces its amounts, price, tick and liquidity exactly', replay.exact === replay.swaps, `${replay.exact}/${replay.swaps} exact${replay.mismatches[0] ? `; first mismatch ${replay.mismatches[0].txHash}` : ''}`);
  add('liquidity-unchanged', 'The model uses one liquidity layout for the whole history, so no liquidity may change after launch', liquidityChangesAfterLaunch(db, plan, to) === 0, `${model.positions.length} position change(s), ${liquidityChangesAfterLaunch(db, plan, to)} after launch`);
  add('sell-ceiling-matches-flows', 'The sell ceiling equals the net quote paid into the pool, less Uniswap rounding (at most 2 wei per swap, always in the pool’s favour)', remainder >= 0n && remainder <= 2n * BigInt(replay.swaps), `inflow ${fmtQ(inflow)}, ceiling ${fmtQ(ceiling.quoteGross)}, remainder ${remainder} wei over ${replay.swaps} swaps`);
  const missingSenders = trades.filter((t) => t.sender === null).length;
  add('trade-senders', 'Every trade transaction has its sender (tx.from), read from the chain with the block hash checked', missingSenders === 0, `${trades.length - missingSenders}/${trades.length} trades`);
  add('reserves-within-poolmanager', "The PoolManager holds at least this pool's modelled token reserve", pmTokens >= reserves.token, `PoolManager ${fmtT(pmTokens)}, pool reserve ${fmtT(reserves.token)}`);
  const tradeBlocks = (db.prepare("SELECT COUNT(DISTINCT block_number) AS c FROM logs WHERE stream = 'pm:Swap' AND block_number <= ?").get(to) as { c: number }).c;
  const timed = (db.prepare("SELECT COUNT(DISTINCT l.block_number) AS c FROM logs l JOIN blocks k ON k.block_number = l.block_number WHERE l.stream = 'pm:Swap' AND l.block_number <= ?").get(to) as { c: number }).c;
  add('trade-timestamps', 'Every block with a trade has a stored timestamp whose block hash matched its logs', timed === tradeBlocks, `${timed}/${tradeBlocks} trade blocks`);

  if (atSynced) {
    const online = JSON.parse(getMeta(db, 'online_checks') ?? 'null') as OnlineChecks | null;
    add('pool-state-matches-chain', "The pool's price, tick and liquidity onchain equal the state after the last stored swap", !!online?.poolState.matches, online ? `onchain tick ${online.poolState.onchain.tick}, history tick ${online.poolState.fromHistory.tick}` : 'not checked; run mavren sync');
    add('block-time-matches-chain', 'The stored timestamp of the synced block equals the official RPC', !!online?.blockTime.matches, online ? `${online.blockTime.stored} vs ${online.blockTime.timestamp}` : 'not checked');
    add('holder-kinds-known', 'The code kind (account, EIP-7702 delegated or contract) of every holder was read at the synced block', hold.result.counts.unknown === 0, `${hold.result.counts.holders - hold.result.counts.unknown}/${hold.result.counts.holders} holders`);
    if (plan.usdFeed) add('usd-feed-consistent', "The stored USD price equals the feed's latestRoundData, from the expected aggregator, description and decimals", !!online?.usdFeed?.matches, online?.usdFeed ? `answer ${online.usdFeed.onchain.answer}, aggregator ${online.usdFeed.aggregatorAtTarget}` : 'not checked');
  }
  const usdOk = !plan.usdFeed || (usd !== null && usd.fresh);
  const usdCheck: Check = {
    id: 'usd-price-fresh',
    description: "The USD price is no older than the feed's heartbeat",
    status: usdOk ? 'pass' : 'fail',
    detail: !plan.usdFeed ? 'no USD feed configured' : usd ? `age ${usd.ageSeconds ?? 'unknown'} s, heartbeat ${plan.usdFeed.heartbeatSeconds} s` : 'no USD price stored',
  };
  checks.push(usdCheck);

  const others = checks.filter((c) => c !== usdCheck);
  const status = others.some((c) => c.status === 'fail') ? 'FAILED' : usdOk ? 'VERIFIED' : 'DEGRADED';
  const ts = tsRow;
  let crossCheck = atSynced ? buildCrossCheck(getMeta(db, 'crosscheck_geckoterminal'), reportTs, { pn, pd, usd, volume24: volume[0]!, reserveUsd, lastTrade: trades.at(-1), plan }) : null;
  if (atSynced) crossCheck = withHistory(db, crossCheck, getMeta(db, 'crosscheck_geckoterminal_history'), reportTs, plan);

  return {
    methodology: METRICS_METHODOLOGY,
    status,
    market: { id: plan.marketId, token: plan.token, poolId: plan.poolId },
    block: { number: toBlock.toString(), timestamp: ts ? new Date(ts.timestamp * 1000).toISOString() : null, syncedBlock: syncedBlock.toString() },
    usd: usd
      ? {
          quotePerUsdFeed: plan.usdFeed!.description,
          answer: usd.answer.toString(),
          usdPerQuote: ratioToFixed(usd.answer, 10n ** BigInt(usd.decimals), usd.decimals),
          updatedAt: new Date(Number(usd.updatedAt) * 1000).toISOString(),
          ageSeconds: usd.ageSeconds,
          fresh: usd.fresh,
          feed: plan.usdFeed!.proxy,
        }
      : null,
    price: { quotePerToken: ratioToFixed(pn, pd, 18), tokenPerQuote: ratioToFixed(pd, pn, 6), usdPerToken, sqrtPriceX96: model.state.sqrtPriceX96.toString(), tick: model.state.tick },
    valuation: { totalSupply: unitsToFixed(supply, plan.tokenDecimals, 0), fdvQuote: fmtQ(fdvRaw), fdvUsd: usdOf(fdvRaw) },
    liquidity: { inRange: model.state.liquidity.toString(), positions: model.positions.map((p) => ({ tickLower: p.tickLower, tickUpper: p.tickUpper, liquidity: p.liquidityDelta.toString() })) },
    depth,
    impact,
    sellCeiling: { quoteGross: fmtQ(ceiling.quoteGross), quoteNet: fmtQ(ceiling.quoteNet), usd: usdOf(ceiling.quoteGross), tokensNeeded: fmtT(ceiling.tokensIn), netQuoteInflow: fmtQ(inflow), roundingRemainder: remainder.toString() },
    replay: { swaps: replay.swaps, exact: replay.exact, exactInput: replay.exactInput, exactOutput: replay.exactOutput },
    reserves: { quote: fmtQ(reserves.quote), token: fmtT(reserves.token), usd: reserveUsd, poolManagerTokenBalance: fmtT(pmTokens), tokenNotInThisPool: fmtT(pmTokens - reserves.token) },
    volume,
    volatility: vol,
    markouts: marks,
    holders: hold.result,
    holderFacts: facts,
    crossCheck,
    checks,
  };
}

function impactFor(model: PoolModel, plan: IndexPlan, size: bigint, mid: { numerator: bigint; denominator: bigint }, usd: UsdPrice | null): MarketMetrics['impact'] {
  const pct = (n: bigint, d: bigint) => ratioToFixed(n * 100n, d, 4);
  const midAfter = (after: PoolModel['state']) => midPriceRaw({ ...model, state: after });
  // price move = after/before − 1, both as raw ratios
  const move = (after: { numerator: bigint; denominator: bigint }) => pct(after.numerator * mid.denominator - mid.numerator * after.denominator, mid.numerator * after.denominator);

  // Buy: pay `size` (gross). Effective price = size / tokens; impact = effective / mid − 1.
  const b = simulateBuy(model, size);
  const buyRow = {
    side: 'buy' as const,
    sizeQuote: unitsToFixed(size, plan.quoteDecimals, 18),
    tokens: unitsToFixed(b.tokensOut, plan.tokenDecimals, 6),
    quoteNet: unitsToFixed(b.quoteNet, plan.quoteDecimals, 18),
    // size/tokens ÷ (mid.n/mid.d) − 1 = (size·mid.d − tokens·mid.n) / (tokens·mid.n)
    impactPercent: pct(size * mid.denominator - b.tokensOut * mid.numerator, b.tokensOut * mid.numerator),
    poolImpactPercent: pct(b.quoteNet * mid.denominator - b.tokensOut * mid.numerator, b.tokensOut * mid.numerator),
    priceMovePercent: move(midAfter(b.after)),
    usd: toUsd(size, plan.quoteDecimals, usd),
  };

  // Sell: tokens worth `size` at the mid price. Impact = 1 − received / (tokens × mid).
  const tokens = (size * mid.denominator) / mid.numerator;
  const s = simulateSell(model, tokens);
  const value = (n: bigint) => n * mid.denominator; // compare against tokens × mid.n
  const sellRow = {
    side: 'sell' as const,
    sizeQuote: unitsToFixed(size, plan.quoteDecimals, 18),
    tokens: unitsToFixed(s.tokensIn, plan.tokenDecimals, 6),
    quoteNet: unitsToFixed(s.quoteNet, plan.quoteDecimals, 18),
    impactPercent: pct(s.tokensIn * mid.numerator - value(s.quoteNet), s.tokensIn * mid.numerator),
    poolImpactPercent: pct(s.tokensIn * mid.numerator - value(s.quoteGross), s.tokensIn * mid.numerator),
    priceMovePercent: move(midAfter(s.after)),
    usd: toUsd(size, plan.quoteDecimals, usd),
  };
  return [buyRow, sellRow];
}

/** Row names of the same-moment comparison (D-023); the daily report's status uses these. */
export const SAME_MINUTE_PRICE_ROW = 'price (ETH per token), same minute: GeckoTerminal close vs Mavren mid';
export const SAME_HOURS_VOLUME_ROW = 'volume (ETH), same 24 full hours, Mavren gross incl. tax';

/** Mavren's mid price (quote per token, 18 dp) after the last trade before a time, from the stored sqrtPriceX96. */
function midBefore(db: Db, plan: IndexPlan, before: number): string | null {
  const r = db
    .prepare('SELECT t.sqrt_price_x96 AS s FROM trades t JOIN blocks k ON k.block_number = t.block_number WHERE k.timestamp < ? ORDER BY t.block_number DESC, t.log_index DESC LIMIT 1')
    .get(before) as { s: string } | undefined;
  if (!r) return null;
  const s2 = BigInt(r.s) ** 2n;
  const q = 2n ** 192n;
  const td = 10n ** BigInt(plan.tokenDecimals);
  const qd = 10n ** BigInt(plan.quoteDecimals);
  // sqrtPrice² / 2^192 = currency1 per currency0 (raw units)
  return plan.tokenIsCurrency0 ? ratioToFixed(s2 * td, q * qd, 18) : ratioToFixed(q * td, s2 * qd, 18);
}

/** Adds GeckoTerminal's candles for the same minute and the same 24 full hours (D-023), when stored for this block. */
function withHistory(db: Db, cc: CrossCheck | null, raw: string | undefined, reportTs: number, plan: IndexPlan): CrossCheck | null {
  if (!raw) return cc;
  const h = JSON.parse(raw) as GeckoTerminalHistory;
  if (h.blockTimestamp !== reportTs || !h.ok) return cc;
  const rows: CrossCheck['rows'] = [];
  if (h.minute) {
    const mine = midBefore(db, plan, h.minute.start + 60);
    rows.push({ item: SAME_MINUTE_PRICE_ROW, mavren: mine, geckoterminal: h.minute.closeQuote, differencePercent: pctDiff(mine, h.minute.closeQuote) });
  }
  if (h.hours) {
    const v = db
      .prepare('SELECT t.quote_gross AS g FROM trades t JOIN blocks k ON k.block_number = t.block_number WHERE k.timestamp >= ? AND k.timestamp < ?')
      .all(h.hours.from, h.hours.to) as { g: string }[];
    const mine = unitsToFixed(v.reduce((s, x) => s + BigInt(x.g), 0n), plan.quoteDecimals, 12);
    rows.push({ item: SAME_HOURS_VOLUME_ROW, mavren: mine, geckoterminal: h.hours.volumeQuote, differencePercent: pctDiff(mine, h.hours.volumeQuote) });
  }
  const base: CrossCheck = cc ?? { source: 'geckoterminal', fetchedAt: h.fetchedAt, secondsAfterBlock: Math.round(Date.parse(h.fetchedAt) / 1000) - reportTs, ok: true, rows: [] };
  return { ...base, ok: true, rows: [...rows, ...base.rows] };
}

/** (theirs − mine) ÷ mine, in percent (2 dp); null when mine is missing or zero. */
function pctDiff(mine: string | null, theirs: string): string | null {
  if (mine === null) return null;
  const [mn, md] = decimalRatio(mine);
  const [tn, td] = decimalRatio(theirs);
  if (mn === 0n) return null;
  return ratioToFixed((tn * md - mn * td) * 100n, mn * td, 2);
}

/** Side-by-side with GeckoTerminal. Differences are shown, never used; see the methodology for known causes. */
function buildCrossCheck(
  raw: string | undefined,
  reportTs: number,
  m: { pn: bigint; pd: bigint; usd: UsdPrice | null; volume24: VolumeWindow; reserveUsd: string | null; lastTrade: ReturnType<typeof loadTrades>[number] | undefined; plan: IndexPlan },
): CrossCheck | null {
  if (!raw) return null;
  const g = JSON.parse(raw) as GeckoTerminalSnapshot;
  const base = { source: 'geckoterminal' as const, fetchedAt: g.fetchedAt, secondsAfterBlock: Math.round(Date.parse(g.fetchedAt) / 1000) - reportTs, ok: g.ok };
  if (!g.ok || !g.pool) return { ...base, ...(g.error ? { error: g.error } : {}), rows: [] };
  const diff = (mine: string | null, theirs: string) => {
    if (mine === null) return null;
    const [mn, md] = decimalRatio(mine);
    const [tn, td] = decimalRatio(theirs);
    if (mn === 0n) return null;
    return ratioToFixed((tn * md - mn * td) * 100n, mn * td, 2);
  };
  const mid = ratioToFixed(m.pn, m.pd, 18);
  const lt = m.lastTrade;
  const lastPrice = lt && lt.tokens > 0n ? ratioToFixed((lt.side === 'buy' ? lt.quoteGross : lt.quoteNet) * 10n ** BigInt(m.plan.tokenDecimals), lt.tokens * 10n ** BigInt(m.plan.quoteDecimals), 18) : null;
  const usdPerQuote = m.usd ? ratioToFixed(m.usd.answer, 10n ** BigInt(m.usd.decimals), 8) : null;
  const priceUsd = m.usd ? ratioToFixed(m.pn * m.usd.answer, m.pd * 10n ** BigInt(m.usd.decimals), 12) : null;
  const p = g.pool;
  const row = (item: string, mine: string | null, theirs: string) => ({ item, mavren: mine, geckoterminal: theirs, differencePercent: diff(mine, theirs) });
  return {
    ...base,
    rows: [
      row('price (ETH per token), Mavren mid price', mid, p.priceQuote),
      row('price (ETH per token), Mavren last trade incl. tax', lastPrice, p.priceQuote),
      row('ETH/USD', usdPerQuote, p.quoteUsd),
      row('price (USD per token)', priceUsd, p.priceUsd),
      row('pool reserves (USD)', m.reserveUsd, p.reserveUsd),
      row('volume 24h (USD), Mavren gross incl. tax', m.volume24.usdGross, p.volumeUsd24h),
      row('trades 24h', String(m.volume24.trades), String(p.buys24h + p.sells24h)),
      row('buys 24h', String(m.volume24.buys), String(p.buys24h)),
      row('sells 24h', String(m.volume24.sells), String(p.sells24h)),
      ...(p.uniqueTraders24h === null
        ? []
        : [
            row('unique traders 24h, Mavren tx senders', String(m.volume24.uniqueSenders), String(p.uniqueTraders24h)),
            row('unique traders 24h, Mavren wallets by token flow', String(m.volume24.uniqueWallets), String(p.uniqueTraders24h)),
          ]),
    ],
  };
}

function decimalRatio(x: string): [bigint, bigint] {
  const neg = x.startsWith('-');
  const [w, f = ''] = (neg ? x.slice(1) : x).split('.');
  const n = BigInt(w! + f);
  return [neg ? -n : n, 10n ** BigInt(f.length)];
}

function netQuoteInflow(db: Db, plan: IndexPlan, to: number): bigint {
  const rows = db.prepare("SELECT args FROM logs WHERE stream = 'pm:Swap' AND block_number <= ?").all(to) as { args: string }[];
  return rows.reduce((sum, r) => {
    const a = JSON.parse(r.args) as { amount0: string; amount1: string };
    return sum - BigInt(plan.tokenIsCurrency0 ? a.amount1 : a.amount0);
  }, 0n);
}

function liquidityChangesAfterLaunch(db: Db, plan: IndexPlan, to: number): number {
  return (db.prepare("SELECT COUNT(*) AS c FROM logs WHERE stream = 'pm:ModifyLiquidity' AND block_number > ? AND block_number <= ?").get(Number(plan.launchBlock), to) as { c: number }).c;
}

/** "0.05" → raw units. Rejects anything that is not a plain positive decimal. */
export function parseUnits(value: string, decimals: number): bigint {
  if (!/^\d+(\.\d+)?$/.test(value)) throw new MavrenError('USAGE', `"${value}" is not a positive decimal amount`);
  const [whole, frac = ''] = value.split('.');
  if (frac.length > decimals) throw new MavrenError('USAGE', `"${value}" has more than ${decimals} decimals`);
  const raw = BigInt(whole! + frac.padEnd(decimals, '0'));
  if (raw === 0n) throw new MavrenError('USAGE', 'trade size must be greater than zero');
  return raw;
}

export function renderMetrics(m: MarketMetrics): string {
  const passed = m.checks.filter((c) => c.status === 'pass').length;
  const d = (x: string, places = 6) => trim(x, places);
  const usd = (x: string | null) => (x === null ? '' : ` ($${x})`);
  const lines = [
    `Mavren market metrics — ${m.market.id}`,
    `Block ${m.block.number}${m.block.timestamp ? ` (${m.block.timestamp})` : ''}`,
    '',
    `Price        ${d(m.price.quotePerToken, 12)} ETH per token${m.price.usdPerToken ? ` · $${trim(m.price.usdPerToken, 10)}` : ''}`,
    m.usd ? `ETH/USD      $${trim(m.usd.usdPerQuote, 2)} (Chainlink, updated ${m.usd.updatedAt}, ${m.usd.ageSeconds ?? '?'} s old${m.usd.fresh ? '' : ', STALE'})` : 'ETH/USD      not available',
    `FDV          ${d(m.valuation.fdvQuote, 4)} ETH${usd(m.valuation.fdvUsd)} (${m.valuation.totalSupply} tokens)`,
    '',
    'Depth (ETH needed to move the price; tax included)',
    ...m.depth.map((r) => `  ${r.move.padStart(5)}  ${r.side === 'buy' ? 'buy ' : 'sell'}  ${d(r.quoteGross).padStart(12)} ETH${usd(r.usd)}${r.reachable ? '' : '  (not reachable)'}`),
    '',
    'Price impact (tax included · pool only · price move)',
    ...m.impact.map((r) => `  ${r.side.padEnd(4)} ${trim(r.sizeQuote, 4).padStart(6)} ETH${usd(r.usd).padEnd(12)}  ${r.impactPercent.padStart(9)}%  ${r.poolImpactPercent.padStart(9)}%  ${r.priceMovePercent.padStart(9)}%`),
    '',
    `Sell ceiling ${d(m.sellCeiling.quoteGross)} ETH${usd(m.sellCeiling.usd)} before tax · ${d(m.sellCeiling.quoteNet)} after tax`,
    `             (the most all sellers together could take out of the pool, by selling ${trim(m.sellCeiling.tokensNeeded, 0)} tokens)`,
    `Reserves     ${d(m.reserves.quote)} ETH + ${trim(m.reserves.token, 0)} tokens in this pool${usd(m.reserves.usd)}`,
    `             (the PoolManager holds ${trim(m.reserves.poolManagerTokenBalance, 0)} tokens; ${trim(m.reserves.tokenNotInThisPool, 0)} belong to other pools or claims)`,
    '',
    'Volume (gross, tax included)        trades  buys sells          ETH          USD  senders wallets',
    ...m.volume.map((v) => `  ${v.window.padEnd(4)}                              ${String(v.trades).padStart(6)} ${String(v.buys).padStart(5)} ${String(v.sells).padStart(5)} ${d(v.quoteGross, 4).padStart(12)} ${(v.usdGross ?? '-').padStart(12)} ${String(v.uniqueSenders).padStart(8)} ${String(v.uniqueWallets).padStart(7)}`),
    '  (senders = distinct tx.from; wallets = distinct addresses whose tokens moved in the trade)',
    '',
    'Volatility (std. dev. of log returns)',
    ...m.volatility.map((v) => `  ${v.bucket === 'hour' ? 'hourly' : 'daily '} over ${v.window.padEnd(3)}  ${(v.stdevPercent ?? '-').padStart(9)}% per ${v.bucket}  ${(v.annualisedPercent ?? '-').padStart(10)}% a year  (${v.returns} returns, ${v.emptyBuckets} without trades)`),
    '',
    "Markouts (trader's result at the mid price later, tax included; positive = trader ahead, pool behind)",
    ...m.markouts.filter((x) => x.side !== 'all').map((x) => `  ${x.horizon.padEnd(4)} ${x.side.padEnd(4)}  ${String(x.trades).padStart(5)} trades  ETH-weighted ${(x.weightedMeanPercent ?? '-').padStart(9)}%  median ${(x.medianPercent ?? '-').padStart(9)}%  ${(x.positiveShare ?? '-').padStart(6)}% positive`),
    '',
    `Holders      ${m.holders.counts.holders} (${m.holders.counts.accounts} accounts, ${m.holders.counts.delegated} EIP-7702 delegated, ${m.holders.counts.contracts} contracts${m.holders.counts.unknown ? `, ${m.holders.counts.unknown} unknown` : ''}) + ${m.holders.protocol.length} protocol addresses`,
    `             circulating ${trim(m.holders.circulating, 0)} · top 1 ${m.holders.top1PercentOfCirculating}% · top 10 ${m.holders.top10PercentOfCirculating}% of circulating (${m.holders.top10PercentOfSupply}% of supply)`,
    ...m.holders.protocol.map((p) => `  protocol  ${p.address}  ${trim(p.balance, 0).padStart(12)}  ${p.label}`),
    ...m.holders.top10.map((h, i) => `  ${String(i + 1).padStart(2)}.      ${h.address}  ${trim(h.balance, 0).padStart(12)}  ${h.percentOfCirculating.padStart(8)}%  ${h.kind}`),
    '',
    'Holder facts (facts only, no judgement)',
    `  Launch window: ${plural(m.holderFacts.launchWindow.buys, 'buy')} in the first ${m.holderFacts.launchWindow.seconds} s by ${plural(m.holderFacts.launchWindow.wallets, 'wallet')} bought ${trim(m.holderFacts.launchWindow.tokensBought, 0)} tokens (${m.holderFacts.launchWindow.percentOfSupply}% of supply); ${m.holderFacts.launchWindow.walletsStillHolding} still hold ${trim(m.holderFacts.launchWindow.tokensHeldNow, 0)}`,
    `  Holders of 5% or more of circulating: ${m.holderFacts.largeHolders.length ? m.holderFacts.largeHolders.map((h) => `${h.address} (${h.percentOfCirculating}%)`).join(', ') : 'none'}`,
    `  Holders of 1% or more whose tokens came mostly by transfer, not trades: ${m.holderFacts.receivedByTransfer.length}`,
    ...m.holderFacts.receivedByTransfer.map((h) => `    ${h.address}  ${h.percentOfCirculating}%  by transfer ${trim(h.receivedByTransfer, 0)}, in trades ${trim(h.receivedInTrades, 0)}, mostly from ${h.mainSender}`),
    `  Bought and sold in the same block: ${m.holderFacts.sameBlockRoundTrips.wallets} wallets in ${m.holderFacts.sameBlockRoundTrips.blocks} blocks`,
    ...(m.crossCheck
      ? [
          '',
          `Cross-check: GeckoTerminal (not used in any metric), fetched ${m.crossCheck.fetchedAt}, ${m.crossCheck.secondsAfterBlock ?? '?'} s after the block`,
          ...(m.crossCheck.ok
            ? m.crossCheck.rows.map((r) => `  ${r.item.padEnd(52)} Mavren ${(r.mavren ?? '-').padStart(24)}  GeckoTerminal ${r.geckoterminal.padStart(24)}  ${r.differencePercent === null ? '' : `${r.differencePercent}%`}`)
            : [`  unavailable: ${m.crossCheck.error ?? 'unknown error'}`]),
        ]
      : []),
    '',
    `Checks (${passed}/${m.checks.length} passed):`,
    ...m.checks.map((c) => `  [${c.status === 'pass' ? 'PASS' : 'FAIL'}] ${c.id} — ${c.detail}`),
    '',
    `Status: ${m.status}`,
  ];
  return lines.join('\n');
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Shortens a fixed decimal for display (the JSON keeps every digit). */
function trim(x: string, places: number): string {
  const [w, f = ''] = x.split('.');
  return places === 0 || f.length === 0 ? w! : `${w}.${f.slice(0, places)}`;
}
