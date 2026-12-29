import { lastUsdAnswer, stateFromHistory } from '../indexer/onlineChecks.js';
import type { IndexPlan } from '../indexer/plan.js';
import { logTokenPrice } from '../metrics/flow.js';
import { grossForNet, taxOn } from '../metrics/pool.js';
import type { Db } from '../store/db.js';
import { ratioToFixed, unitsToFixed } from '../util/decimal.js';
import { MavrenError } from '../util/errors.js';
import { fullRange, Q96, SimPool } from './pool.js';

/**
 * Simulation engine (M7, D-025; routing and market measures M8, D-027; methodology `simulation/2`,
 * docs/methodology/simulation.md).
 *
 * Replays KELD's real swaps in order through a simulated launch pool. A strategy may act at the start and after
 * any trade; it may hold inventory, trade on the launch pool (paying the Clanker tax) and run a hypothetical
 * second pool. Arbitrageurs align the two pools whenever that pays after costs (assumption 1: they are the only
 * users of the second pool). Real trades are re-run with the same amount in (assumption 3). Gas is a fixed
 * amount per transaction (assumption 2). Every amount is exact integer maths; the hourly-swing statistic uses
 * float64, as the volatility in `metrics` does.
 *
 * simulation/2 (M8): optionally, a share of each real trade is split by a best-price router between the two
 * pools (D-027 assumption 1); hourly samples of depth and price; an exact shortcut that skips the arbitrage
 * search when the pools' mid prices cannot pay for a round trip (results unchanged).
 */
export const SIMULATION_METHODOLOGY = 'simulation/2';

export interface SimConfig {
  /** The strategy acts first after this block; history up to it is taken as it happened. */
  fromBlock: number;
  toBlock: number;
  /** ETH (wei) the strategy starts with. */
  capital: bigint;
  /** How the strategy gets KELD: bought on the launch pool (tax and price impact) or provided at the launch price. */
  inventory: 'buy' | 'provided';
  /** ETH (wei) per transaction (D-025 assumption 2). */
  gasPerTransaction: bigint;
  /** The second pool, if the strategy uses one. */
  secondPool?: { feePips: bigint; tickSpacing: number };
  /**
   * D-027 assumption 1: the share of each real trade (millionths) that a best-price router may split between the
   * pools. 0 or absent: real traders use only the launch pool, as in simulation/1.
   */
  routingSharePips?: bigint;
}

export interface Ledger {
  eth: bigint;
  token: bigint;
  taxPaid: bigint;
  gasPaid: bigint;
  transactions: number;
  /** Fees collected from second-pool positions (currency units as ETH and token). */
  feesEth: bigint;
  feesToken: bigint;
}

export interface StrategyContext {
  plan: IndexPlan;
  config: SimConfig;
  launch: SimPool;
  second: SimPool | null;
  ledger: Ledger;
  block: number;
  timestamp: number;
  /** Buys the token on the launch pool with `ethGross`; returns tokens received. */
  buyOnLaunch(ethGross: bigint): bigint;
  /** Sells tokens on the launch pool; returns ETH received after tax. */
  sellOnLaunch(tokens: bigint): bigint;
  /** Gives the strategy tokens worth `eth` at the launch pool's mid price, without trading (inventory 'provided'). */
  provideTokens(eth: bigint): bigint;
  /** Opens the second pool at the launch pool's current price (once). */
  openSecondPool(): SimPool;
  /** Adds liquidity to the second pool from the ledger; returns the position id. */
  addLiquidity(tickLower: number, tickUpper: number, maxEth: bigint, maxToken: bigint): number;
  removeLiquidity(id: number): void;
  /** ETH value of `tokens` at the launch pool's mid price. */
  tokenValueEth(tokens: bigint): bigint;
}

export interface Strategy {
  id: string;
  description: string;
  start(ctx: StrategyContext): void;
  afterTrade?(ctx: StrategyContext): void;
}

interface HistSwap {
  block: number;
  logIndex: number;
  timestamp: number;
  zeroForOne: boolean;
  amountIn: bigint;
  /** Buys: the ETH the trader paid, tax included (the trades table). */
  gross: bigint;
  after: { sqrtPriceX96: bigint; tick: number; liquidity: bigint };
  /** The historical tax on this trade (the trades table). */
  tax: bigint;
}

function loadSwaps(db: Db, from: number, to: number): HistSwap[] {
  const rows = db
    .prepare(
      `SELECT l.block_number AS b, l.log_index AS i, l.args AS a, k.timestamp AS ts, t.quote_tax AS tax, t.quote_gross AS gross
       FROM logs l JOIN blocks k ON k.block_number = l.block_number JOIN trades t ON t.block_number = l.block_number AND t.log_index = l.log_index
       WHERE l.stream = 'pm:Swap' AND l.block_number > ? AND l.block_number <= ? ORDER BY l.block_number, l.log_index`,
    )
    .all(from, to) as { b: number; i: number; a: string; ts: number; tax: string; gross: string }[];
  return rows.map((r) => {
    const s = JSON.parse(r.a) as { amount0: string; amount1: string; sqrtPriceX96: string; tick: number; liquidity: string; fee: number };
    if (Number(s.fee) !== 0) throw new MavrenError('USAGE', `swap at block ${r.b} has an LP fee; simulation/1 assumes the launch pool's fee is 0`);
    const a0 = BigInt(s.amount0);
    const a1 = BigInt(s.amount1);
    const zeroForOne = a0 < 0n;
    return { block: r.b, logIndex: r.i, timestamp: r.ts, zeroForOne, amountIn: zeroForOne ? -a0 : -a1, after: { sqrtPriceX96: BigInt(s.sqrtPriceX96), tick: Number(s.tick), liquidity: BigInt(s.liquidity) }, tax: BigInt(r.tax), gross: BigInt(r.gross) };
  });
}

/** Quote-currency (ETH) value of `token` units at a pool's mid price. */
function tokenValue(pool: SimPool, plan: IndexPlan, token: bigint): bigint {
  const s2 = pool.state.sqrtPriceX96 * pool.state.sqrtPriceX96;
  const q192 = Q96 * Q96;
  // price of currency0 in currency1 = s² / 2^192 (raw units)
  return plan.tokenIsCurrency0 ? (token * s2) / q192 : (token * q192) / s2;
}
/** Token units worth `eth` at a pool's mid price. */
function tokensFor(pool: SimPool, plan: IndexPlan, eth: bigint): bigint {
  const s2 = pool.state.sqrtPriceX96 * pool.state.sqrtPriceX96;
  const q192 = Q96 * Q96;
  return plan.tokenIsCurrency0 ? (eth * q192) / s2 : (eth * s2) / q192;
}

export interface Arbitrage {
  count: number;
  volumeEth: bigint;
  profitEth: bigint;
  taxGenerated: bigint;
  gasPaid: bigint;
}

/** Venue operations, as quotes (no change) or executions, with the token on either side of the pool. */
function venue(plan: IndexPlan) {
  const buyZ = !plan.tokenIsCurrency0;
  const out = (r: { amount0: bigint; amount1: bigint }, zeroForOne: boolean) => (zeroForOne ? r.amount1 : r.amount0);
  return {
    buyZ,
    /** Launch pool: pay `gross` ETH (tax taken first), get tokens. */
    launchBuy(p: SimPool, gross: bigint, exec: boolean) {
      const tax = taxOn(gross, plan.buyTaxRate, plan.taxScale);
      const net = gross - tax;
      if (net <= 0n) return { tokens: 0n, tax };
      const r = exec ? p.swap(buyZ, -net) : p.quote(buyZ, -net);
      return { tokens: out(r, buyZ), tax };
    },
    /** Launch pool: sell tokens, get ETH after tax. */
    launchSell(p: SimPool, tokens: bigint, exec: boolean) {
      if (tokens <= 0n) return { eth: 0n, tax: 0n };
      const r = exec ? p.swap(!buyZ, -tokens) : p.quote(!buyZ, -tokens);
      const gross = out(r, !buyZ);
      const tax = taxOn(gross, plan.sellTaxRate, plan.taxScale);
      return { eth: gross - tax, tax };
    },
    /** Second pool (no tax): ETH in, tokens out; or tokens in, ETH out. */
    secondBuy(p: SimPool, eth: bigint, exec: boolean) {
      if (eth <= 0n) return 0n;
      return out(exec ? p.swap(buyZ, -eth) : p.quote(buyZ, -eth), buyZ);
    },
    secondSell(p: SimPool, tokens: bigint, exec: boolean) {
      if (tokens <= 0n) return 0n;
      return out(exec ? p.swap(!buyZ, -tokens) : p.quote(!buyZ, -tokens), !buyZ);
    },
  };
}

/**
 * The most profitable single round trip between the pools for an arbitrageur, by ETH put in. Profit is concave in
 * the size, so a doubling search followed by a ternary search on integers finds the maximum. Executed only if
 * the profit exceeds the gas of one transaction.
 */
export function arbitrage(plan: IndexPlan, launch: SimPool, second: SimPool, gas: bigint, useShortcut = true): { direction: 'buy-second' | 'buy-launch'; ethIn: bigint; profit: bigint; tax: bigint } | null {
  // A pool with liquidity only beside the price (none active at it) is still usable: a swap crosses the gap.
  if (!second.hasLiquidity()) return null;
  // `useShortcut` is false only in tests, to show the shortcut never changes a result.
  if (useShortcut && !roundTripCanPay(plan, launch, second)) return null;
  const v = venue(plan);
  // Never send the second pool more than its liquidity can take (M8): beyond it, a round trip is ruled out.
  const NO = -(1n << 255n);
  const capEth = second.capacityIn(v.buyZ);
  const capTok = second.capacityIn(!v.buyZ);
  const viaSecond = (x: bigint) => (x > capEth ? NO : v.launchSell(launch, v.secondBuy(second, x, false), false).eth - x);
  const viaLaunch = (x: bigint) => {
    const t = v.launchBuy(launch, x, false).tokens;
    return t > capTok ? NO : v.secondSell(second, t, false) - x;
  };
  const probe = 10n ** 9n;
  let profit: (x: bigint) => bigint;
  let direction: 'buy-second' | 'buy-launch';
  if (viaSecond(probe) > 0n) {
    profit = viaSecond;
    direction = 'buy-second';
  } else if (viaLaunch(probe) > 0n) {
    profit = viaLaunch;
    direction = 'buy-launch';
  } else return null;
  let hi = probe;
  while (hi < 10n ** 27n && profit(hi * 2n) > profit(hi)) hi *= 2n;
  let lo = hi / 2n;
  hi *= 2n;
  while (hi - lo > 2n) {
    const m1 = lo + (hi - lo) / 3n;
    const m2 = hi - (hi - lo) / 3n;
    if (profit(m1) < profit(m2)) lo = m1;
    else hi = m2;
  }
  let best = lo;
  for (let x = lo + 1n; x <= hi; x++) if (profit(x) > profit(best)) best = x;
  const p = profit(best);
  if (p <= gas) return null;
  // execute
  let tax: bigint;
  if (direction === 'buy-second') tax = v.launchSell(launch, v.secondBuy(second, best, true), true).tax;
  else {
    const b = v.launchBuy(launch, best, true);
    v.secondSell(second, b.tokens, true);
    tax = b.tax;
  }
  return { direction, ethIn: best, profit: p, tax };
}

/**
 * Exact shortcut: a round trip can only pay if its marginal rate at zero size, at the pools' mid prices and after
 * the tax and the second pool's fee, exceeds 1. The swap maths rounds in the pools' favour and output is concave in
 * size, so when this is false no size makes a profit and the search would return null anyway.
 */
export function roundTripCanPay(plan: IndexPlan, launch: SimPool, second: SimPool): boolean {
  const M = 1_000_000n;
  const f2 = M - second.feePips;
  const s1 = launch.state.sqrtPriceX96 * launch.state.sqrtPriceX96;
  const s2 = second.state.sqrtPriceX96 * second.state.sqrtPriceX96;
  // tokens per ETH ∝ s² when the token is currency1, ∝ 1/s² when it is currency0
  const [t1, t2] = plan.tokenIsCurrency0 ? [s2, s1] : [s1, s2];
  const keepSell = plan.taxScale - plan.sellTaxRate;
  const keepBuy = plan.taxScale - plan.buyTaxRate;
  // buy on second, sell on launch: t2·f2·keepSell / (t1·M·scale) > 1
  if (t2 * f2 * keepSell > t1 * M * plan.taxScale) return true;
  // buy on launch, sell on second: t1·keepBuy·f2 / (t2·M·scale) > 1
  return t1 * keepBuy * f2 > t2 * M * plan.taxScale;
}

/**
 * Best-price split of one real trade (D-027 assumption 1): of `amount` in (ETH gross for a buy, tokens for a sell),
 * up to `cap` may go to the second pool and the rest to the launch pool. Total output is concave in the second
 * pool's part, so a ternary search on whole units finds the best part. Returns 0 when splitting does not help.
 */
/** Total output of one trade with `y` of it sent to the second pool and the rest to the launch pool (quotes only). */
export function splitOutput(plan: IndexPlan, launch: SimPool, second: SimPool, isBuy: boolean, amount: bigint, y: bigint): bigint {
  const v = venue(plan);
  return isBuy ? v.launchBuy(launch, amount - y, false).tokens + v.secondBuy(second, y, false) : v.launchSell(launch, amount - y, false).eth + v.secondSell(second, y, false);
}

export function bestSplit(plan: IndexPlan, launch: SimPool, second: SimPool, isBuy: boolean, amount: bigint, cap: bigint): bigint {
  if (cap <= 0n || !second.hasLiquidity()) return 0n;
  const v = venue(plan);
  const room = second.capacityIn(isBuy ? v.buyZ : !v.buyZ);
  if (room < cap) cap = room;
  if (cap <= 0n) return 0n;
  const out = (y: bigint) => splitOutput(plan, launch, second, isBuy, amount, y);
  const base = out(0n);
  let lo = 0n;
  let hi = cap;
  const stop = cap / 10_000n > 2n ? cap / 10_000n : 2n;
  while (hi - lo > stop) {
    const m1 = lo + (hi - lo) / 3n;
    const m2 = hi - (hi - lo) / 3n;
    if (out(m1) < out(m2)) lo = m1;
    else hi = m2;
  }
  let best = lo;
  let bestOut = out(lo);
  const o = out(hi);
  if (o > bestOut) {
    best = hi;
    bestOut = o;
  }
  return bestOut > base ? best : 0n;
}

export interface Snapshot {
  date: string;
  block: number;
  priceEth: string;
  strategyValueEth: string;
  holdValueEth: string;
}

export interface SimResult {
  methodology: typeof SIMULATION_METHODOLOGY;
  strategy: { id: string; description: string };
  config: { fromBlock: number; toBlock: number; capitalEth: string; inventory: SimConfig['inventory']; gasPerTransactionEth: string; secondPool: { feePercent: string; tickSpacing: number } | null };
  period: { from: string | null; to: string | null; tradesReplayed: number };
  /** Real trades whose counterfactual result equals history exactly (all of them when the strategy does nothing). */
  tradesEqualToHistory: number;
  price: { startEth: string; endEth: string; endHistoricalEth: string };
  /** Value at the end, in ETH at the launch pool's mid price (USD at the last Chainlink answer, if stored). */
  result: {
    valueEth: string;
    valueUsd: string | null;
    vsCapitalEth: string;
    /** The starting inventory (after any buying) held unchanged to the end. */
    holdInventoryValueEth: string;
    vsHoldEth: string;
  };
  costs: { taxPaidEth: string; gasPaidEth: string; transactions: number };
  secondPool: null | { feesEth: string; feesToken: string; feesValueEth: string; positionsValueEth: string; depositedValueAtEndEth: string; priceMoveEffectEth: string };
  arbitrage: { count: number; volumeEth: string; arbitrageurProfitEth: string; taxGeneratedEth: string };
  tax: {
    /** Tax on real trades in the window as it happened, and as re-run. */
    historicalEth: string;
    counterfactualRealTradesEth: string;
    fromArbitrageEth: string;
    fromStrategyEth: string;
    changeEth: string;
    /** All tax in the window in this run: real trades re-run, arbitrage and the strategy. */
    totalEth: string;
    /** The creator's observed share of all tax credited so far (hook events). */
    creatorSharePercent: string;
    creatorChangeEth: string;
  };
  depth5: { launchDownEth: string; launchUpEth: string; secondDownEth: string; secondUpEth: string };
  /** M8 measures, sampled at the end of every hour of the window. */
  market: {
    hours: number;
    /** Standard deviation of hourly log returns of the launch pool's price, in percent (float64). */
    hourlySwingPercent: string;
    /** Average over the hours of the ETH needed to move each pool's own price 5% (pool only, no tax), both pools added. */
    avgDepth5DownEth: string;
    avgDepth5UpEth: string;
  };
  routing: { sharePercent: string; tradesSplit: number; toSecondPoolEth: string };
  snapshots: Snapshot[];
}

const eth = (wei: bigint, places = 6) => unitsToFixed(wei, 18, places);
const iso = (ts: number | null) => (ts === null ? null : new Date(ts * 1000).toISOString());

export function simulate(db: Db, plan: IndexPlan, config: SimConfig, strategy: Strategy): SimResult {
  if (config.fromBlock < Number(plan.launchBlock) || config.toBlock <= config.fromBlock) throw new MavrenError('USAGE', 'the simulation window must start at or after launch and end after it starts');
  if (plan.quoteDecimals !== 18) throw new MavrenError('USAGE', 'simulation/1 assumes an 18-decimal quote currency (ETH)');
  const positions = (db.prepare("SELECT block_number AS b, args FROM logs WHERE stream = 'pm:ModifyLiquidity' AND block_number <= ? ORDER BY block_number, log_index").all(config.toBlock) as { b: number; args: string }[]).map((r) => ({
    b: r.b,
    ...(JSON.parse(r.args) as { tickLower: number; tickUpper: number; liquidityDelta: string }),
  }));
  if (positions.some((p) => p.b > config.fromBlock)) throw new MavrenError('USAGE', 'the launch pool changed liquidity inside the window; simulation/1 does not support that');
  const launch = new SimPool(
    'launch',
    plan.tickSpacing,
    0n,
    stateFromHistory(db, plan, config.fromBlock),
    positions.map((p) => ({ tickLower: Number(p.tickLower), tickUpper: Number(p.tickUpper), liquidityDelta: BigInt(p.liquidityDelta) })),
  );
  const startPrice = tokenValue(launch, plan, 10n ** BigInt(plan.tokenDecimals));
  const swaps = loadSwaps(db, config.fromBlock, config.toBlock);
  const v = venue(plan);
  const ledger: Ledger = { eth: config.capital, token: 0n, taxPaid: 0n, gasPaid: 0n, transactions: 0, feesEth: 0n, feesToken: 0n };
  let second: SimPool | null = null;
  let strategyTax = 0n;
  const arb: Arbitrage = { count: 0, volumeEth: 0n, profitEth: 0n, taxGenerated: 0n, gasPaid: 0n };
  let cur = { block: config.fromBlock, timestamp: swaps[0]?.timestamp ?? 0 };
  /** The inventory before any liquidity was added: the "just hold" benchmark. */
  let holdInventory: { eth: bigint; token: bigint } | null = null;
  /** What each open position took in (ETH, token). */
  const deposits = new Map<number, { eth: bigint; token: bigint }>();
  const spend = (wei: bigint) => {
    if (wei > ledger.eth) throw new MavrenError('USAGE', `strategy ${strategy.id} spends more ETH than it has`);
    ledger.eth -= wei;
  };
  const gas = () => {
    spend(config.gasPerTransaction);
    ledger.gasPaid += config.gasPerTransaction;
    ledger.transactions++;
  };
  const ethIs0 = !plan.tokenIsCurrency0;
  const ctx: StrategyContext = {
    plan,
    config,
    launch,
    get second() {
      return second;
    },
    ledger,
    get block() {
      return cur.block;
    },
    get timestamp() {
      return cur.timestamp;
    },
    buyOnLaunch(gross) {
      gas();
      spend(gross);
      const r = v.launchBuy(launch, gross, true);
      ledger.token += r.tokens;
      ledger.taxPaid += r.tax;
      strategyTax += r.tax;
      return r.tokens;
    },
    sellOnLaunch(tokens) {
      if (tokens > ledger.token) throw new MavrenError('USAGE', 'strategy sells more tokens than it has');
      gas();
      ledger.token -= tokens;
      const r = v.launchSell(launch, tokens, true);
      ledger.eth += r.eth;
      ledger.taxPaid += r.tax;
      strategyTax += r.tax;
      return r.eth;
    },
    provideTokens(value) {
      spend(value);
      const t = tokensFor(launch, plan, value);
      ledger.token += t;
      return t;
    },
    openSecondPool() {
      if (!config.secondPool) throw new MavrenError('USAGE', 'no second pool configured');
      if (!second) second = SimPool.empty('second', config.secondPool.tickSpacing, config.secondPool.feePips, launch.state.sqrtPriceX96);
      return second;
    },
    addLiquidity(tickLower, tickUpper, maxEth, maxToken) {
      if (!second) throw new MavrenError('USAGE', 'open the second pool first');
      holdInventory ??= { eth: ledger.eth, token: ledger.token };
      gas();
      if (maxEth > ledger.eth || maxToken > ledger.token) throw new MavrenError('USAGE', 'strategy adds more than it holds');
      if (second.positions.every((p) => p.liquidity === 0n)) second.setPriceIfEmpty(launch.state.sqrtPriceX96);
      const r = second.addLiquidity(strategy.id, tickLower, tickUpper, ethIs0 ? maxEth : maxToken, ethIs0 ? maxToken : maxEth);
      const used = { eth: ethIs0 ? r.used0 : r.used1, token: ethIs0 ? r.used1 : r.used0 };
      ledger.eth -= used.eth;
      ledger.token -= used.token;
      deposits.set(r.position.id, used);
      return r.position.id;
    },
    tokenValueEth(tokens) {
      return tokenValue(launch, plan, tokens);
    },
    removeLiquidity(id) {
      if (!second) throw new MavrenError('USAGE', 'no second pool');
      gas();
      const r = second.removeLiquidity(id);
      deposits.delete(id);
      ledger.eth += ethIs0 ? r.amount0 + r.fees0 : r.amount1 + r.fees1;
      ledger.token += ethIs0 ? r.amount1 + r.fees1 : r.amount0 + r.fees0;
      ledger.feesEth += ethIs0 ? r.fees0 : r.fees1;
      ledger.feesToken += ethIs0 ? r.fees1 : r.fees0;
    },
  };

  strategy.start(ctx);
  const startInventory = holdInventory ?? { eth: ledger.eth, token: ledger.token };
  const deposited = () => [...deposits.values()].reduce((t, d) => ({ eth: t.eth + d.eth, token: t.token + d.token }), { eth: 0n, token: 0n });

  const runArbitrage = () => {
    if (!second) return;
    for (let i = 0; i < 10; i++) {
      const a = arbitrage(plan, launch, second, config.gasPerTransaction);
      if (!a) return;
      arb.count++;
      arb.volumeEth += a.ethIn;
      arb.profitEth += a.profit - config.gasPerTransaction;
      arb.taxGenerated += a.tax;
      arb.gasPaid += config.gasPerTransaction;
    }
  };
  runArbitrage();

  const value = (): bigint => {
    let total = ledger.eth + tokenValue(launch, plan, ledger.token);
    if (second) {
      for (const p of second.positions.filter((x) => x.owner === strategy.id && x.liquidity > 0n)) {
        const a = second.amountsFor(p.tickLower, p.tickUpper, p.liquidity, false);
        const e = ethIs0 ? a.amount0 + p.fees0 : a.amount1 + p.fees1;
        const t = ethIs0 ? a.amount1 + p.fees1 : a.amount0 + p.fees0;
        total += e + tokenValue(launch, plan, t);
      }
    }
    return total;
  };
  const holdValue = () => startInventory.eth + tokenValue(launch, plan, startInventory.token);

  const share = config.routingSharePips ?? 0n;
  let tradesSplit = 0;
  let routedEth = 0n;
  // hourly samples
  const up = (plan.tokenIsCurrency0 ? [105n, 100n] : [100n, 105n]) as [bigint, bigint];
  const down = (plan.tokenIsCurrency0 ? [95n, 100n] : [100n, 95n]) as [bigint, bigint];
  const logs: number[] = [];
  let depthDown = 0n;
  let depthUp = 0n;
  const sample = () => {
    logs.push(logTokenPrice(launch.state.sqrtPriceX96, plan.tokenIsCurrency0));
    depthUp += launch.amountToMovePrice(...up) + (second ? second.amountToMovePrice(...up) : 0n);
    depthDown += tokenValue(launch, plan, launch.amountToMovePrice(...down)) + (second ? tokenValue(launch, plan, second.amountToMovePrice(...down)) : 0n);
  };
  const HOUR = 3600;
  let nextHour = swaps.length > 0 ? (Math.floor(swaps[0]!.timestamp / HOUR) + 1) * HOUR : 0;

  let equal = 0;
  let realTax = 0n;
  let historicalTax = 0n;
  const snapshots: Snapshot[] = [];
  let day: string | null = null;
  for (const s of swaps) {
    cur = { block: s.block, timestamp: s.timestamp };
    const d = new Date(s.timestamp * 1000).toISOString().slice(0, 10);
    if (day !== null && d !== day) snapshots.push({ date: day, block: s.block, priceEth: eth(tokenValue(launch, plan, 10n ** BigInt(plan.tokenDecimals)), 18), strategyValueEth: eth(value()), holdValueEth: eth(holdValue()) });
    day = d;
    while (nextHour > 0 && s.timestamp >= nextHour) {
      sample();
      nextHour += HOUR;
    }
    historicalTax += s.tax;
    const isBuy = s.zeroForOne === v.buyZ;
    const flow = isBuy ? s.gross : s.amountIn;
    const y = second && share > 0n ? bestSplit(plan, launch, second, isBuy, flow, (flow * share) / 1_000_000n) : 0n;
    if (y === 0n) {
      const r = launch.swap(s.zeroForOne, -s.amountIn);
      if (r.state.sqrtPriceX96 === s.after.sqrtPriceX96 && r.state.tick === s.after.tick && r.state.liquidity === s.after.liquidity) equal++;
      // A buyer pays the same ETH, so the same tax; a seller's tax is on the (counterfactual) ETH out.
      realTax += isBuy ? s.tax : taxOn(s.zeroForOne ? r.amount1 : r.amount0, plan.sellTaxRate, plan.taxScale);
    } else {
      tradesSplit++;
      if (isBuy) {
        realTax += v.launchBuy(launch, flow - y, true).tax;
        v.secondBuy(second!, y, true);
        routedEth += y;
      } else {
        realTax += v.launchSell(launch, flow - y, true).tax;
        routedEth += v.secondSell(second!, y, true);
      }
    }
    runArbitrage();
    strategy.afterTrade?.(ctx);
    runArbitrage();
  }
  if (day !== null) snapshots.push({ date: day, block: cur.block, priceEth: eth(tokenValue(launch, plan, 10n ** BigInt(plan.tokenDecimals)), 18), strategyValueEth: eth(value()), holdValueEth: eth(holdValue()) });
  sample(); // the end of the window
  const rets = logs.slice(1).map((l, i) => l - logs[i]!);
  const mean = rets.reduce((a, b) => a + b, 0) / Math.max(rets.length, 1);
  const swing = rets.length > 1 ? Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length - 1)) * 100 : 0;

  // creator's observed share of tax credited so far
  const sum = (stream: string) =>
    (db.prepare('SELECT args FROM logs WHERE stream = ? AND block_number <= ?').all(stream, config.toBlock) as { args: string }[]).reduce((t, r) => t + BigInt((JSON.parse(r.args) as { amount: string }).amount), 0n);
  const creator = sum('hook:CreatorTaxCredited');
  const protocol = sum('hook:ProtocolFeeCredited');
  const taxChange = realTax + arb.taxGenerated + strategyTax - historicalTax;

  const endValue = value();
  const usd = lastUsdAnswer(db, config.toBlock);
  const usdDec = plan.usdFeed?.decimals ?? 8;
  const lastHist = swaps.at(-1)?.after ?? launch.state;
  const histPrice = (() => {
    const p = SimPool.empty('h', plan.tickSpacing, 0n, lastHist.sqrtPriceX96);
    return tokenValue(p, plan, 10n ** BigInt(plan.tokenDecimals));
  })();

  let secondInfo: SimResult['secondPool'] = null;
  let secondDown = 0n;
  let secondUp = 0n;
  if (second) {
    const s2 = second as SimPool;
    let fe = ledger.feesEth;
    let ft = ledger.feesToken;
    let posValue = 0n;
    for (const p of s2.positions.filter((x) => x.owner === strategy.id && x.liquidity > 0n)) {
      fe += ethIs0 ? p.fees0 : p.fees1;
      ft += ethIs0 ? p.fees1 : p.fees0;
      const a = s2.amountsFor(p.tickLower, p.tickUpper, p.liquidity, false);
      posValue += (ethIs0 ? a.amount0 : a.amount1) + tokenValue(launch, plan, ethIs0 ? a.amount1 : a.amount0);
    }
    const dep = deposited();
    const depValue = dep.eth + tokenValue(launch, plan, dep.token);
    secondInfo = {
      feesEth: eth(fe),
      feesToken: unitsToFixed(ft, plan.tokenDecimals, 0),
      feesValueEth: eth(fe + tokenValue(launch, plan, ft)),
      positionsValueEth: eth(posValue),
      depositedValueAtEndEth: eth(depValue),
      priceMoveEffectEth: eth(posValue - depValue),
    };
    // depth in ETH terms: ETH in to move up 5%; token in (valued at mid) to move down 5%
    const upETH = (p: SimPool) => p.amountToMovePrice(...(plan.tokenIsCurrency0 ? [105n, 100n] : [100n, 105n]) as [bigint, bigint]);
    const downIn = (p: SimPool) => p.amountToMovePrice(...(plan.tokenIsCurrency0 ? [95n, 100n] : [100n, 95n]) as [bigint, bigint]);
    secondUp = upETH(s2);
    secondDown = tokenValue(s2, plan, downIn(s2));
  }
  const launchUp = launch.amountToMovePrice(...(plan.tokenIsCurrency0 ? [105n, 100n] : [100n, 105n]) as [bigint, bigint]);
  const launchDown = tokenValue(launch, plan, launch.amountToMovePrice(...(plan.tokenIsCurrency0 ? [95n, 100n] : [100n, 95n]) as [bigint, bigint]));

  return {
    methodology: SIMULATION_METHODOLOGY,
    strategy: { id: strategy.id, description: strategy.description },
    config: {
      fromBlock: config.fromBlock,
      toBlock: config.toBlock,
      capitalEth: eth(config.capital),
      inventory: config.inventory,
      gasPerTransactionEth: eth(config.gasPerTransaction, 8),
      secondPool: config.secondPool ? { feePercent: ratioToFixed(config.secondPool.feePips, 10_000n, 2), tickSpacing: config.secondPool.tickSpacing } : null,
    },
    period: { from: iso(swaps[0]?.timestamp ?? null), to: iso(swaps.at(-1)?.timestamp ?? null), tradesReplayed: swaps.length },
    tradesEqualToHistory: equal,
    price: { startEth: eth(startPrice, 18), endEth: eth(tokenValue(launch, plan, 10n ** BigInt(plan.tokenDecimals)), 18), endHistoricalEth: eth(histPrice, 18) },
    result: {
      valueEth: eth(endValue),
      valueUsd: usd ? ratioToFixed(endValue * usd.answer, 10n ** 18n * 10n ** BigInt(usdDec), 2) : null,
      vsCapitalEth: eth(endValue - config.capital),
      holdInventoryValueEth: eth(holdValue()),
      vsHoldEth: eth(endValue - holdValue()),
    },
    costs: { taxPaidEth: eth(ledger.taxPaid), gasPaidEth: eth(ledger.gasPaid, 8), transactions: ledger.transactions },
    secondPool: secondInfo,
    arbitrage: { count: arb.count, volumeEth: eth(arb.volumeEth), arbitrageurProfitEth: eth(arb.profitEth), taxGeneratedEth: eth(arb.taxGenerated) },
    tax: {
      historicalEth: eth(historicalTax),
      counterfactualRealTradesEth: eth(realTax),
      fromArbitrageEth: eth(arb.taxGenerated),
      fromStrategyEth: eth(strategyTax),
      changeEth: eth(taxChange),
      totalEth: eth(historicalTax + taxChange),
      creatorSharePercent: creator + protocol > 0n ? ratioToFixed(creator * 100n, creator + protocol, 2) : '0.00',
      creatorChangeEth: creator + protocol > 0n ? eth((taxChange * creator) / (creator + protocol)) : eth(0n),
    },
    depth5: { launchDownEth: eth(launchDown), launchUpEth: eth(launchUp), secondDownEth: eth(secondDown), secondUpEth: eth(secondUp) },
    market: {
      hours: logs.length,
      hourlySwingPercent: swing.toFixed(4),
      avgDepth5DownEth: eth(depthDown / BigInt(logs.length)),
      avgDepth5UpEth: eth(depthUp / BigInt(logs.length)),
    },
    routing: { sharePercent: ratioToFixed(share, 10_000n, 2), tradesSplit, toSecondPoolEth: eth(routedEth) },
    snapshots,
  };
}

export { fullRange, grossForNet };
