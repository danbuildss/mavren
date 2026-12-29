import { getAmount0Delta, getAmount1Delta, getSqrtPriceAtTick, getTickAtSqrtPrice, MAX_SQRT_PRICE, MAX_TICK, MIN_SQRT_PRICE, MIN_TICK, mulDiv } from '../protocols/uniswap-v4/math.js';
import { liquidityAtTick, liquidityMapFrom, simulateSwap, type LiquidityMap, type PoolState, type SwapResult } from '../protocols/uniswap-v4/swap.js';
import { isqrt } from '../util/decimal.js';

/**
 * A simulated Uniswap V4-style pool (methodology: docs/methodology/simulation.md, `simulation/1`).
 * Swaps use the same exact integer maths as the pool model, which reproduces every historical KELD swap.
 * Liquidity fees are credited to the positions active in each swap step, as Uniswap does:
 * floor(floor(fee × 2^128 ÷ L) × L_position ÷ 2^128) per step.
 * Amounts are raw integer units of currency0 and currency1.
 */

export const Q96 = 1n << 96n;
const Q128 = 1n << 128n;

export interface SimPosition {
  id: number;
  owner: string;
  tickLower: number;
  tickUpper: number;
  liquidity: bigint;
  /** Uncollected fees, currency0 and currency1. */
  fees0: bigint;
  fees1: bigint;
}

export class SimPool {
  state: PoolState;
  private map: LiquidityMap;
  readonly positions: SimPosition[] = [];
  private nextId = 1;
  /** Liquidity that belongs to no simulated owner (for example, the launch pool's existing positions). */
  private base: { tickLower: number; tickUpper: number; liquidityDelta: bigint }[];

  constructor(
    readonly name: string,
    readonly tickSpacing: number,
    readonly feePips: bigint,
    state: PoolState,
    base: { tickLower: number; tickUpper: number; liquidityDelta: bigint }[] = [],
  ) {
    this.base = base;
    this.state = { ...state };
    this.map = liquidityMapFrom(tickSpacing, base);
    this.state.liquidity = liquidityAtTick(this.map, this.state.tick);
  }

  /** A new pool at a price, with no liquidity. */
  static empty(name: string, tickSpacing: number, feePips: bigint, sqrtPriceX96: bigint): SimPool {
    return new SimPool(name, tickSpacing, feePips, { sqrtPriceX96, tick: getTickAtSqrtPrice(sqrtPriceX96), liquidity: 0n });
  }

  private rebuild(): void {
    const changes = [...this.base, ...this.positions.filter((p) => p.liquidity > 0n).map((p) => ({ tickLower: p.tickLower, tickUpper: p.tickUpper, liquidityDelta: p.liquidity }))];
    this.map = liquidityMapFrom(this.tickSpacing, changes);
    this.state.liquidity = liquidityAtTick(this.map, this.state.tick);
  }

  /**
   * Moves the price of a pool that holds no liquidity at all (M8). Any trade through an empty pool moves its price
   * at no cost, so before liquidity is added again, the pool starts from the market price.
   */
  setPriceIfEmpty(sqrtPriceX96: bigint): void {
    if (this.map.net.size !== 0) throw new Error('the pool holds liquidity; its price moves only by trading');
    this.state = { sqrtPriceX96, tick: getTickAtSqrtPrice(sqrtPriceX96), liquidity: 0n };
  }

  /** Trial swap: the result without changing the pool. */
  quote(zeroForOne: boolean, amountSpecified: bigint, sqrtPriceLimitX96?: bigint): SwapResult {
    return simulateSwap(this.state, this.map, { zeroForOne, amountSpecified, feePips: this.feePips, ...(sqrtPriceLimitX96 === undefined ? {} : { sqrtPriceLimitX96 }) });
  }

  /** Executes a swap and credits its fees to the active positions. */
  swap(zeroForOne: boolean, amountSpecified: bigint, sqrtPriceLimitX96?: bigint): SwapResult {
    const r = this.quote(zeroForOne, amountSpecified, sqrtPriceLimitX96);
    for (const s of r.steps) {
      const growth = (s.feeAmount * Q128) / s.liquidity;
      for (const p of this.positions) {
        if (p.liquidity > 0n && p.tickLower <= s.tick && s.tick < p.tickUpper) {
          const owed = (growth * p.liquidity) / Q128;
          if (zeroForOne) p.fees0 += owed;
          else p.fees1 += owed;
        }
      }
    }
    this.state = r.state;
    return r;
  }

  /**
   * Adds the most liquidity that the given amounts allow over [tickLower, tickUpper) at the current price, as
   * Uniswap's LiquidityAmounts.getLiquidityForAmounts does, and returns the amounts actually used (rounded up).
   */
  addLiquidity(owner: string, tickLower: number, tickUpper: number, max0: bigint, max1: bigint): { position: SimPosition; used0: bigint; used1: bigint } {
    if (tickLower >= tickUpper || tickLower % this.tickSpacing !== 0 || tickUpper % this.tickSpacing !== 0) throw new Error('ticks must be ordered multiples of the tick spacing');
    const sa = getSqrtPriceAtTick(tickLower);
    const sb = getSqrtPriceAtTick(tickUpper);
    const s = this.state.sqrtPriceX96;
    const l0 = (sx: bigint) => (max0 === 0n ? 0n : mulDiv(mulDiv(max0, sx, Q96), sb, sb - sx));
    const l1 = (sx: bigint) => (max1 === 0n ? 0n : mulDiv(max1, Q96, sx - sa));
    let liquidity: bigint;
    if (s <= sa) liquidity = l0(sa);
    else if (s < sb) {
      const a = l0(s);
      const b = l1(s);
      liquidity = a < b ? a : b;
    } else liquidity = l1(sb);
    if (liquidity <= 0n) throw new Error('no liquidity for these amounts');
    const { amount0, amount1 } = this.amountsFor(tickLower, tickUpper, liquidity, true);
    const position: SimPosition = { id: this.nextId++, owner, tickLower, tickUpper, liquidity, fees0: 0n, fees1: 0n };
    this.positions.push(position);
    this.rebuild();
    return { position, used0: amount0, used1: amount1 };
  }

  /** Removes a position: its amounts (rounded down) and its fees. */
  removeLiquidity(id: number): { amount0: bigint; amount1: bigint; fees0: bigint; fees1: bigint } {
    const p = this.positions.find((x) => x.id === id && x.liquidity > 0n);
    if (!p) throw new Error(`no open position ${id}`);
    const a = this.amountsFor(p.tickLower, p.tickUpper, p.liquidity, false);
    const out = { amount0: a.amount0, amount1: a.amount1, fees0: p.fees0, fees1: p.fees1 };
    p.liquidity = 0n;
    p.fees0 = 0n;
    p.fees1 = 0n;
    this.rebuild();
    return out;
  }

  /** What a position holds at the current price. */
  amountsFor(tickLower: number, tickUpper: number, liquidity: bigint, roundUp: boolean): { amount0: bigint; amount1: bigint } {
    const sa = getSqrtPriceAtTick(tickLower);
    const sb = getSqrtPriceAtTick(tickUpper);
    const s = this.state.sqrtPriceX96;
    if (s <= sa) return { amount0: getAmount0Delta(sa, sb, liquidity, roundUp), amount1: 0n };
    if (s < sb) return { amount0: getAmount0Delta(s, sb, liquidity, roundUp), amount1: getAmount1Delta(sa, s, liquidity, roundUp) };
    return { amount0: 0n, amount1: getAmount1Delta(sa, sb, liquidity, roundUp) };
  }

  /** Whether the pool holds any liquidity at all, active at the current price or not. */
  hasLiquidity(): boolean {
    return this.map.net.size !== 0;
  }

  /**
   * The most input a swap in this direction can use before the pool runs out of liquidity (M8). A router or
   * arbitrageur never sends more, so the price never runs past the last position into empty ticks.
   */
  capacityIn(zeroForOne: boolean): bigint {
    if (this.map.net.size === 0) return 0n;
    const keys = [...this.map.net.keys()];
    const edge = getSqrtPriceAtTick(zeroForOne ? Math.min(...keys) : Math.max(...keys));
    const s = this.state.sqrtPriceX96;
    if (zeroForOne ? s <= edge || edge <= MIN_SQRT_PRICE : s >= edge || edge >= MAX_SQRT_PRICE) return 0n;
    const r = this.quote(zeroForOne, -(1n << 200n), edge);
    return zeroForOne ? -r.amount0 : -r.amount1;
  }

  /**
   * The amount of currency in needed to move the price by a factor num/den of the price of currency0 in currency1
   * (num > den: up; num < den: down), within the pool's liquidity.
   */
  amountToMovePrice(num: bigint, den: bigint): bigint {
    const s = this.state.sqrtPriceX96;
    let target = isqrt((s * s * num) / den);
    if (target <= MIN_SQRT_PRICE) target = MIN_SQRT_PRICE + 1n;
    if (target >= MAX_SQRT_PRICE) target = MAX_SQRT_PRICE - 1n;
    if (target === s) return 0n;
    const zeroForOne = target < s;
    if (this.state.liquidity === 0n && this.map.net.size === 0) return 0n;
    const r = this.quote(zeroForOne, -(1n << 200n), target);
    return zeroForOne ? -r.amount0 : -r.amount1;
  }
}

export interface SimPoolCapacity {
  capacityIn(zeroForOne: boolean): bigint;
}

/** The widest ticks usable with a tick spacing (a "full range" position). */
export function fullRange(tickSpacing: number): { tickLower: number; tickUpper: number } {
  return { tickLower: Math.ceil(MIN_TICK / tickSpacing) * tickSpacing, tickUpper: Math.floor(MAX_TICK / tickSpacing) * tickSpacing };
}
