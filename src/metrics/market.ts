import type { Check } from '../discovery/passport.js';
import type { OnlineChecks } from '../indexer/onlineChecks.js';
import { loadPlan } from '../indexer/stats.js';
import type { IndexPlan } from '../indexer/plan.js';
import { getMeta, type Db } from '../store/db.js';
import { ratioToFixed, unitsToFixed } from '../util/decimal.js';
import { MavrenError } from '../util/errors.js';
import { buildPoolModel, buyToPrice, midPriceRaw, replaySwaps, sellCeiling, sellToPrice, simulateBuy, simulateSell, type PoolModel } from './pool.js';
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
  checks: Check[];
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

  // ---- checks
  const checks: Check[] = [];
  const add = (id: string, description: string, ok: boolean, detail: string) => checks.push({ id, description, status: ok ? 'pass' : 'fail', detail });
  add('pool-replay-exact', 'Replaying every stored swap through the pool model reproduces its amounts, price, tick and liquidity exactly', replay.exact === replay.swaps, `${replay.exact}/${replay.swaps} exact${replay.mismatches[0] ? `; first mismatch ${replay.mismatches[0].txHash}` : ''}`);
  add('liquidity-unchanged', 'The model uses one liquidity layout for the whole history, so no liquidity may change after launch', liquidityChangesAfterLaunch(db, plan, to) === 0, `${model.positions.length} position change(s), ${liquidityChangesAfterLaunch(db, plan, to)} after launch`);
  add('sell-ceiling-matches-flows', 'The sell ceiling equals the net quote paid into the pool, less Uniswap rounding (at most 2 wei per swap, always in the pool’s favour)', remainder >= 0n && remainder <= 2n * BigInt(replay.swaps), `inflow ${fmtQ(inflow)}, ceiling ${fmtQ(ceiling.quoteGross)}, remainder ${remainder} wei over ${replay.swaps} swaps`);
  const tradeBlocks = (db.prepare("SELECT COUNT(DISTINCT block_number) AS c FROM logs WHERE stream = 'pm:Swap' AND block_number <= ?").get(to) as { c: number }).c;
  const timed = (db.prepare("SELECT COUNT(DISTINCT l.block_number) AS c FROM logs l JOIN blocks k ON k.block_number = l.block_number WHERE l.stream = 'pm:Swap' AND l.block_number <= ?").get(to) as { c: number }).c;
  add('trade-timestamps', 'Every block with a trade has a stored timestamp whose block hash matched its logs', timed === tradeBlocks, `${timed}/${tradeBlocks} trade blocks`);

  if (atSynced) {
    const online = JSON.parse(getMeta(db, 'online_checks') ?? 'null') as OnlineChecks | null;
    add('pool-state-matches-chain', "The pool's price, tick and liquidity onchain equal the state after the last stored swap", !!online?.poolState.matches, online ? `onchain tick ${online.poolState.onchain.tick}, history tick ${online.poolState.fromHistory.tick}` : 'not checked; run mavren sync');
    add('block-time-matches-chain', 'The stored timestamp of the synced block equals the official RPC', !!online?.blockTime.matches, online ? `${online.blockTime.stored} vs ${online.blockTime.timestamp}` : 'not checked');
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
  const ts = db.prepare('SELECT timestamp FROM blocks WHERE block_number = ?').get(to) as { timestamp: number } | undefined;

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
    '',
    `Checks (${passed}/${m.checks.length} passed):`,
    ...m.checks.map((c) => `  [${c.status === 'pass' ? 'PASS' : 'FAIL'}] ${c.id} — ${c.detail}`),
    '',
    `Status: ${m.status}`,
  ];
  return lines.join('\n');
}

/** Shortens a fixed decimal for display (the JSON keeps every digit). */
function trim(x: string, places: number): string {
  const [w, f = ''] = x.split('.');
  return places === 0 || f.length === 0 ? w! : `${w}.${f.slice(0, places)}`;
}
