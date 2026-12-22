import {
  computeSwapStep,
  getSqrtPriceAtTick,
  getSqrtPriceTarget,
  getTickAtSqrtPrice,
  MAX_SQRT_PRICE,
  MAX_TICK,
  MIN_SQRT_PRICE,
  MIN_TICK,
  nextInitializedTickWithinOneWord,
  UniswapMathError,
} from './math.js';

/**
 * Off-chain simulation of a swap in one Uniswap V4 pool, built on the MIT-licensed math in ./math.ts.
 *
 * This loop is Mavren's own code, written from the protocol's documented behaviour: step to the next
 * initialized tick within one bitmap word, compute the step, cross ticks and update liquidity. It is not
 * copied from v4-core's Pool.sol (BUSL-1.1). It is checked against reality by replaying every real swap
 * of the pool to the wei (see docs/methodology/pool-model.md).
 *
 * Not modelled: hooks. The caller adds or removes a hook's tax around the pool swap.
 */

export interface PoolState {
  sqrtPriceX96: bigint;
  tick: number;
  liquidity: bigint;
}

export interface LiquidityMap {
  tickSpacing: number;
  /** liquidityNet per initialized tick: added when the price crosses the tick upwards. */
  net: ReadonlyMap<number, bigint>;
}

export interface SwapParams {
  zeroForOne: boolean;
  /** Negative = exact input, positive = exact output (v4 convention). */
  amountSpecified: bigint;
  sqrtPriceLimitX96?: bigint;
  /** LP fee in millionths (KELD's pool: 0). */
  feePips?: bigint;
}

export interface SwapResult {
  /** From the swapper's side, like the PoolManager Swap event: negative = paid into the pool. */
  amount0: bigint;
  amount1: bigint;
  state: PoolState;
  /** True when the swap stopped at the price limit before the specified amount was used. */
  hitLimit: boolean;
  ticksCrossed: number;
  /** Each step's LP fee (in the input currency), with the active liquidity and the tick it was earned at (M7: fee attribution). */
  steps: { feeAmount: bigint; liquidity: bigint; tick: number }[];
}

/** Builds the liquidity map from position changes (ModifyLiquidity events). */
export function liquidityMapFrom(tickSpacing: number, changes: { tickLower: number; tickUpper: number; liquidityDelta: bigint }[]): LiquidityMap {
  const net = new Map<number, bigint>();
  for (const c of changes) {
    net.set(c.tickLower, (net.get(c.tickLower) ?? 0n) + c.liquidityDelta);
    net.set(c.tickUpper, (net.get(c.tickUpper) ?? 0n) - c.liquidityDelta);
  }
  // A tick whose position liquidity went back to zero is uninitialized again. This approximation is exact
  // when no position was fully removed; KELD's pool has a single permanent position.
  for (const [t, v] of net) if (v === 0n) net.delete(t);
  return { tickSpacing, net };
}

/** In-range liquidity at a tick: the sum of liquidityNet of all initialized ticks at or below it. */
export function liquidityAtTick(map: LiquidityMap, tick: number): bigint {
  let l = 0n;
  for (const [t, v] of map.net) if (t <= tick) l += v;
  return l;
}

export function simulateSwap(state: PoolState, map: LiquidityMap, params: SwapParams): SwapResult {
  const { zeroForOne, amountSpecified } = params;
  const fee = params.feePips ?? 0n;
  const limit = params.sqrtPriceLimitX96 ?? (zeroForOne ? MIN_SQRT_PRICE + 1n : MAX_SQRT_PRICE - 1n);
  if (amountSpecified === 0n) return { amount0: 0n, amount1: 0n, state: { ...state }, hitLimit: false, ticksCrossed: 0, steps: [] };
  if (zeroForOne ? limit >= state.sqrtPriceX96 || limit <= MIN_SQRT_PRICE : limit <= state.sqrtPriceX96 || limit >= MAX_SQRT_PRICE) {
    throw new UniswapMathError('price limit already exceeded or out of bounds');
  }

  const initialized = new Set(map.net.keys());
  let remaining = amountSpecified;
  let calculated = 0n;
  let { sqrtPriceX96, tick, liquidity } = state;
  let crossed = 0;
  const steps: SwapResult['steps'] = [];

  while (remaining !== 0n && sqrtPriceX96 !== limit) {
    const start = sqrtPriceX96;
    let { next, initialized: isInit } = nextInitializedTickWithinOneWord(initialized, tick, map.tickSpacing, zeroForOne);
    if (next <= MIN_TICK) next = MIN_TICK;
    if (next >= MAX_TICK) next = MAX_TICK;
    const sqrtPriceNext = getSqrtPriceAtTick(next);

    const step = computeSwapStep(sqrtPriceX96, getSqrtPriceTarget(zeroForOne, sqrtPriceNext, limit), liquidity, remaining, fee);
    if (step.feeAmount > 0n) steps.push({ feeAmount: step.feeAmount, liquidity, tick });
    sqrtPriceX96 = step.sqrtPriceNextX96;
    if (amountSpecified > 0n) {
      remaining -= step.amountOut;
      calculated -= step.amountIn + step.feeAmount;
    } else {
      remaining += step.amountIn + step.feeAmount;
      calculated += step.amountOut;
    }

    if (sqrtPriceX96 === sqrtPriceNext) {
      if (isInit) {
        const net = map.net.get(next) ?? 0n;
        liquidity += zeroForOne ? -net : net;
        if (liquidity < 0n) throw new UniswapMathError('liquidity underflow');
        crossed++;
      }
      tick = zeroForOne ? next - 1 : next;
    } else if (sqrtPriceX96 !== start) {
      tick = getTickAtSqrtPrice(sqrtPriceX96);
    }
  }

  const used = amountSpecified - remaining;
  // Exact input zeroForOne / exact output oneForZero: the specified amount is currency0.
  const specifiedIsToken0 = zeroForOne === amountSpecified < 0n;
  return {
    amount0: specifiedIsToken0 ? used : calculated,
    amount1: specifiedIsToken0 ? calculated : used,
    state: { sqrtPriceX96, tick, liquidity },
    hitLimit: remaining !== 0n,
    ticksCrossed: crossed,
    steps,
  };
}
