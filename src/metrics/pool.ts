import { stateFromHistory } from '../indexer/onlineChecks.js';
import type { IndexPlan } from '../indexer/plan.js';
import { getAmount0Delta, getAmount1Delta, getSqrtPriceAtTick, MAX_SQRT_PRICE, MIN_SQRT_PRICE } from '../protocols/uniswap-v4/math.js';
import { liquidityAtTick, liquidityMapFrom, simulateSwap, type LiquidityMap, type PoolState, type SwapResult } from '../protocols/uniswap-v4/swap.js';
import type { Db } from '../store/db.js';
import { isqrt } from '../util/decimal.js';

/**
 * Pool model (methodology: docs/methodology/pool-model.md). The pool's state and liquidity come from the
 * stored history; trades are simulated with Uniswap's exact integer math; the Clanker tax is applied
 * around the pool swap as floor(gross × rate / scale), the rule observed on every historical trade.
 */

export interface PoolModel {
  plan: IndexPlan;
  block: number;
  state: PoolState;
  map: LiquidityMap;
  positions: { tickLower: number; tickUpper: number; liquidityDelta: bigint }[];
}

/**
 * An amount larger than any pool can absorb, for "swap until the price limit". The model is exact integer
 * arithmetic, so it need not respect int128; what matters is that the price limit, not this amount, ends the swap.
 */
const UNLIMITED = 1n << 200n;

export function buildPoolModel(db: Db, plan: IndexPlan, toBlock: number): PoolModel {
  const positions = (db.prepare("SELECT args FROM logs WHERE stream = 'pm:ModifyLiquidity' AND block_number <= ? ORDER BY block_number, log_index").all(toBlock) as { args: string }[])
    .map((r) => JSON.parse(r.args) as { tickLower: number; tickUpper: number; liquidityDelta: string })
    .map((a) => ({ tickLower: Number(a.tickLower), tickUpper: Number(a.tickUpper), liquidityDelta: BigInt(a.liquidityDelta) }));
  return { plan, block: toBlock, state: stateFromHistory(db, plan, toBlock), map: liquidityMapFrom(plan.tickSpacing, positions), positions };
}

// ---- direction helpers: the token may be currency0 or currency1

/** Swap direction for buying the token (paying the quote currency). */
const buyIsZeroForOne = (plan: IndexPlan) => !plan.tokenIsCurrency0;
const quoteOf = (plan: IndexPlan, r: SwapResult) => (plan.tokenIsCurrency0 ? r.amount1 : r.amount0);
const tokenOf = (plan: IndexPlan, r: SwapResult) => (plan.tokenIsCurrency0 ? r.amount0 : r.amount1);

export function taxOn(gross: bigint, rate: bigint, scale: bigint): bigint {
  return (gross * rate) / scale;
}

/** The smallest gross amount whose after-tax remainder is at least `net`. */
export function grossForNet(net: bigint, rate: bigint, scale: bigint): bigint {
  if (net <= 0n) return 0n;
  let g = (net * scale + (scale - rate) - 1n) / (scale - rate);
  while (g - taxOn(g, rate, scale) < net) g++;
  while (g > 0n && g - 1n - taxOn(g - 1n, rate, scale) >= net) g--;
  return g;
}

/** Mid price as an exact ratio: quote units per token unit (raw integer units, decimals not applied). */
export function midPriceRaw(model: PoolModel): { numerator: bigint; denominator: bigint } {
  const s2 = model.state.sqrtPriceX96 * model.state.sqrtPriceX96;
  const q192 = 1n << 192n;
  // price of currency0 in currency1 = s2 / 2^192
  return model.plan.tokenIsCurrency0 ? { numerator: s2, denominator: q192 } : { numerator: q192, denominator: s2 };
}

/**
 * sqrt price at which the token's price (quote per token) is multiplied by num/den.
 * Token = currency1: quote per token ∝ 1/sqrtP², so sqrtP scales by sqrt(den/num).
 */
export function sqrtPriceForTokenPriceFactor(model: PoolModel, num: bigint, den: bigint): bigint {
  const s = model.state.sqrtPriceX96;
  const [n, d] = model.plan.tokenIsCurrency0 ? [num, den] : [den, num];
  const target = isqrt((s * s * n) / d);
  return target <= MIN_SQRT_PRICE ? MIN_SQRT_PRICE + 1n : target >= MAX_SQRT_PRICE ? MAX_SQRT_PRICE - 1n : target;
}

export interface BuyResult {
  /** What the buyer pays, including tax. */
  quoteGross: bigint;
  quoteTax: bigint;
  /** What reaches the pool. */
  quoteNet: bigint;
  tokensOut: bigint;
  after: PoolState;
  hitLimit: boolean;
}

export interface SellResult {
  tokensIn: bigint;
  /** What the pool pays out, before tax. */
  quoteGross: bigint;
  quoteTax: bigint;
  /** What the seller receives. */
  quoteNet: bigint;
  after: PoolState;
  hitLimit: boolean;
}

export function simulateBuy(model: PoolModel, quoteGross: bigint): BuyResult {
  const { plan } = model;
  const tax = taxOn(quoteGross, plan.buyTaxRate, plan.taxScale);
  const net = quoteGross - tax;
  const r = simulateSwap(model.state, model.map, { zeroForOne: buyIsZeroForOne(plan), amountSpecified: -net });
  return { quoteGross, quoteTax: tax, quoteNet: -quoteOf(plan, r), tokensOut: tokenOf(plan, r), after: r.state, hitLimit: r.hitLimit };
}

export function simulateSell(model: PoolModel, tokensIn: bigint): SellResult {
  const { plan } = model;
  const r = simulateSwap(model.state, model.map, { zeroForOne: !buyIsZeroForOne(plan), amountSpecified: -tokensIn });
  const gross = quoteOf(plan, r);
  const tax = taxOn(gross, plan.sellTaxRate, plan.taxScale);
  return { tokensIn: -tokenOf(plan, r), quoteGross: gross, quoteTax: tax, quoteNet: gross - tax, after: r.state, hitLimit: r.hitLimit };
}

/** Buy until the token's price has risen by num/den (e.g. 102/100). */
export function buyToPrice(model: PoolModel, num: bigint, den: bigint): BuyResult {
  const { plan } = model;
  const limit = sqrtPriceForTokenPriceFactor(model, num, den);
  const r = simulateSwap(model.state, model.map, { zeroForOne: buyIsZeroForOne(plan), amountSpecified: -UNLIMITED, sqrtPriceLimitX96: limit });
  const net = -quoteOf(plan, r);
  const gross = grossForNet(net, plan.buyTaxRate, plan.taxScale);
  return { quoteGross: gross, quoteTax: gross - net, quoteNet: net, tokensOut: tokenOf(plan, r), after: r.state, hitLimit: r.hitLimit };
}

/** Sell until the token's price has fallen to num/den of the current price (e.g. 98/100). */
export function sellToPrice(model: PoolModel, num: bigint, den: bigint): SellResult {
  const { plan } = model;
  const limit = sqrtPriceForTokenPriceFactor(model, num, den);
  const r = simulateSwap(model.state, model.map, { zeroForOne: !buyIsZeroForOne(plan), amountSpecified: -UNLIMITED, sqrtPriceLimitX96: limit });
  const gross = quoteOf(plan, r);
  const tax = taxOn(gross, plan.sellTaxRate, plan.taxScale);
  return { tokensIn: -tokenOf(plan, r), quoteGross: gross, quoteTax: tax, quoteNet: gross - tax, after: r.state, hitLimit: r.hitLimit };
}

/** Everything sellers could take out: sell until the price limit, through every range of liquidity. */
export function sellCeiling(model: PoolModel): SellResult {
  const { plan } = model;
  const limit = buyIsZeroForOne(plan) ? MAX_SQRT_PRICE - 1n : MIN_SQRT_PRICE + 1n;
  const r = simulateSwap(model.state, model.map, { zeroForOne: !buyIsZeroForOne(plan), amountSpecified: -UNLIMITED, sqrtPriceLimitX96: limit });
  const gross = quoteOf(plan, r);
  const tax = taxOn(gross, plan.sellTaxRate, plan.taxScale);
  return { tokensIn: -tokenOf(plan, r), quoteGross: gross, quoteTax: tax, quoteNet: gross - tax, after: r.state, hitLimit: r.hitLimit };
}

export interface ReplayResult {
  swaps: number;
  exact: number;
  exactInput: number;
  exactOutput: number;
  mismatches: { txHash: string; block: number }[];
}

/**
 * Replays every stored swap from the state before it and requires the simulation to reproduce the swap's
 * amounts and resulting price, tick and liquidity exactly. The swap's mode (exact input or exact output) is
 * not in the event, so both are tried.
 */
export function replaySwaps(db: Db, plan: IndexPlan, toBlock: number): ReplayResult {
  const model = buildPoolModel(db, plan, toBlock);
  const rows = db.prepare("SELECT block_number, tx_hash, args FROM logs WHERE stream = 'pm:Swap' AND block_number <= ? ORDER BY block_number, log_index").all(toBlock) as {
    block_number: number;
    tx_hash: string;
    args: string;
  }[];
  let state: PoolState = { sqrtPriceX96: plan.initialSqrtPriceX96, tick: plan.initialTick, liquidity: liquidityAtTick(model.map, plan.initialTick) };
  const result: ReplayResult = { swaps: rows.length, exact: 0, exactInput: 0, exactOutput: 0, mismatches: [] };
  for (const row of rows) {
    const s = JSON.parse(row.args) as { amount0: string; amount1: string; sqrtPriceX96: string; tick: number; liquidity: string; fee: number };
    const a0 = BigInt(s.amount0);
    const a1 = BigInt(s.amount1);
    const after: PoolState = { sqrtPriceX96: BigInt(s.sqrtPriceX96), tick: Number(s.tick), liquidity: BigInt(s.liquidity) };
    const zeroForOne = a0 < 0n;
    const attempts: ['in' | 'out', bigint][] = zeroForOne ? [['in', a0], ['out', a1]] : [['in', a1], ['out', a0]];
    let matched: 'in' | 'out' | null = null;
    for (const [mode, amountSpecified] of attempts) {
      try {
        const r = simulateSwap(state, model.map, { zeroForOne, amountSpecified, feePips: BigInt(s.fee) });
        if (r.amount0 === a0 && r.amount1 === a1 && r.state.sqrtPriceX96 === after.sqrtPriceX96 && r.state.tick === after.tick && r.state.liquidity === after.liquidity) {
          matched = mode;
          break;
        }
      } catch {
        // an impossible mode for this swap; try the other
      }
    }
    if (matched) {
      result.exact++;
      if (matched === 'in') result.exactInput++;
      else result.exactOutput++;
    } else {
      result.mismatches.push({ txHash: row.tx_hash, block: row.block_number });
    }
    state = after;
  }
  return result;
}

/** What the pool holds for its positions at the current price (rounded down, as owed to liquidity providers). */
export function poolReserves(model: PoolModel): { quote: bigint; token: bigint } {
  let a0 = 0n;
  let a1 = 0n;
  const s = model.state.sqrtPriceX96;
  for (const p of model.positions) {
    if (p.liquidityDelta <= 0n) continue;
    const sa = getSqrtPriceAtTick(p.tickLower);
    const sb = getSqrtPriceAtTick(p.tickUpper);
    if (s <= sa) a0 += getAmount0Delta(sa, sb, p.liquidityDelta, false);
    else if (s >= sb) a1 += getAmount1Delta(sa, sb, p.liquidityDelta, false);
    else {
      a0 += getAmount0Delta(s, sb, p.liquidityDelta, false);
      a1 += getAmount1Delta(sa, s, p.liquidityDelta, false);
    }
  }
  return model.plan.tokenIsCurrency0 ? { token: a0, quote: a1 } : { quote: a0, token: a1 };
}
