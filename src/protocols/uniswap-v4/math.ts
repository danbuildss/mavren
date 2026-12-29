// Ported to TypeScript bigint from Uniswap v4-core (https://github.com/Uniswap/v4-core, commit bea7f6d),
// files src/libraries/{FullMath,UnsafeMath,TickMath,SqrtPriceMath,SwapMath,TickBitmap}.sol, each marked
// "SPDX-License-Identifier: MIT". See THIRD_PARTY_NOTICES.md. Rounding and overflow behaviour follow the
// Solidity code exactly, including its unchecked overflow fallbacks, so results match onchain to the wei (D-013).

const Q96 = 1n << 96n;
const MAX_UINT256 = (1n << 256n) - 1n;
const MAX_UINT160 = (1n << 160n) - 1n;
const MAX_UINT128 = (1n << 128n) - 1n;

export const MIN_TICK = -887272;
export const MAX_TICK = 887272;
export const MIN_SQRT_PRICE = 4295128739n;
export const MAX_SQRT_PRICE = 1461446703485210103287273052203988822378723970342n;
export const MAX_SWAP_FEE = 1_000_000n;

export class UniswapMathError extends Error {
  constructor(readonly reason: string) {
    super(`Uniswap math: ${reason}`);
    this.name = 'UniswapMathError';
  }
}

const fail = (reason: string): never => {
  throw new UniswapMathError(reason);
};

const toUint160 = (x: bigint): bigint => (x > MAX_UINT160 ? fail('SafeCastOverflow') : x);

// ---------------- FullMath / UnsafeMath

export function mulDiv(a: bigint, b: bigint, denominator: bigint): bigint {
  if (denominator === 0n) fail('mulDiv by zero');
  const result = (a * b) / denominator;
  return result > MAX_UINT256 ? fail('mulDiv overflow') : result;
}

export function mulDivRoundingUp(a: bigint, b: bigint, denominator: bigint): bigint {
  const result = mulDiv(a, b, denominator);
  if ((a * b) % denominator > 0n) {
    if (result === MAX_UINT256) fail('mulDivRoundingUp overflow');
    return result + 1n;
  }
  return result;
}

/** UnsafeMath.divRoundingUp: ceil(x / y); Solidity returns 0 when y == 0. */
export function divRoundingUp(x: bigint, y: bigint): bigint {
  if (y === 0n) return 0n;
  return x / y + (x % y > 0n ? 1n : 0n);
}

// ---------------- TickMath

const TICK_FACTORS: [number, bigint][] = [
  [0x2, 0xfff97272373d413259a46990580e213an],
  [0x4, 0xfff2e50f5f656932ef12357cf3c7fdccn],
  [0x8, 0xffe5caca7e10e4e61c3624eaa0941cd0n],
  [0x10, 0xffcb9843d60f6159c9db58835c926644n],
  [0x20, 0xff973b41fa98c081472e6896dfb254c0n],
  [0x40, 0xff2ea16466c96a3843ec78b326b52861n],
  [0x80, 0xfe5dee046a99a2a811c461f1969c3053n],
  [0x100, 0xfcbe86c7900a88aedcffc83b479aa3a4n],
  [0x200, 0xf987a7253ac413176f2b074cf7815e54n],
  [0x400, 0xf3392b0822b70005940c7a398e4b70f3n],
  [0x800, 0xe7159475a2c29b7443b29c7fa6e889d9n],
  [0x1000, 0xd097f3bdfd2022b8845ad8f792aa5825n],
  [0x2000, 0xa9f746462d870fdf8a65dc1f90e061e5n],
  [0x4000, 0x70d869a156d2a1b890bb3df62baf32f7n],
  [0x8000, 0x31be135f97d08fd981231505542fcfa6n],
  [0x10000, 0x9aa508b5b7a84e1c677de54f3e99bc9n],
  [0x20000, 0x5d6af8dedb81196699c329225ee604n],
  [0x40000, 0x2216e584f5fa1ea926041bedfe98n],
  [0x80000, 0x48a170391f7dc42444e8fa2n],
];

/** getSqrtPriceAtTick is pure, so answers are remembered (M8: simulations ask for the same ticks millions of times). */
const SQRT_PRICE_CACHE = new Map<number, bigint>();
const SQRT_PRICE_CACHE_MAX = 1_000_000;

export function getSqrtPriceAtTick(tick: number): bigint {
  const hit = SQRT_PRICE_CACHE.get(tick);
  if (hit !== undefined) return hit;
  const v = computeSqrtPriceAtTick(tick);
  if (SQRT_PRICE_CACHE.size >= SQRT_PRICE_CACHE_MAX) SQRT_PRICE_CACHE.clear();
  SQRT_PRICE_CACHE.set(tick, v);
  return v;
}

function computeSqrtPriceAtTick(tick: number): bigint {
  if (!Number.isInteger(tick)) fail('tick must be an integer');
  const absTick = Math.abs(tick);
  if (absTick > MAX_TICK) fail(`InvalidTick(${tick})`);
  let price = absTick & 0x1 ? 0xfffcb933bd6fad37aa2d162d1a594001n : 1n << 128n;
  for (const [bit, factor] of TICK_FACTORS) {
    if (absTick & bit) price = (price * factor) >> 128n;
  }
  if (tick > 0) price = MAX_UINT256 / price;
  // Q128.128 → Q128.96, rounding up
  return (price + (1n << 32n) - 1n) >> 32n;
}

/**
 * The greatest tick whose sqrt price is ≤ the given sqrt price. This is the documented contract of v4's
 * getTickAtSqrtPrice; it is computed here by binary search over getSqrtPriceAtTick, which gives the same result.
 */
export function getTickAtSqrtPrice(sqrtPriceX96: bigint): number {
  if (sqrtPriceX96 < MIN_SQRT_PRICE || sqrtPriceX96 >= MAX_SQRT_PRICE) fail(`InvalidSqrtPrice(${sqrtPriceX96})`);
  let lo = MIN_TICK;
  let hi = MAX_TICK - 1;
  while (lo < hi) {
    const mid = Math.floor((lo + hi + 1) / 2);
    if (getSqrtPriceAtTick(mid) <= sqrtPriceX96) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

// ---------------- SqrtPriceMath

export function getNextSqrtPriceFromAmount0RoundingUp(sqrtPX96: bigint, liquidity: bigint, amount: bigint, add: boolean): bigint {
  if (amount === 0n) return sqrtPX96;
  const numerator1 = liquidity << 96n;
  const product = amount * sqrtPX96;
  if (add) {
    // Solidity computes `product` unchecked and falls back to another formula if it (or the sum) overflows 256 bits.
    if (product <= MAX_UINT256) {
      const denominator = numerator1 + product;
      if (denominator <= MAX_UINT256) return mulDivRoundingUp(numerator1, sqrtPX96, denominator);
    }
    const fallbackDenominator = numerator1 / sqrtPX96 + amount;
    if (fallbackDenominator > MAX_UINT256) fail('overflow');
    return divRoundingUp(numerator1, fallbackDenominator);
  }
  if (product > MAX_UINT256 || numerator1 <= product) fail('PriceOverflow');
  return toUint160(mulDivRoundingUp(numerator1, sqrtPX96, numerator1 - product));
}

export function getNextSqrtPriceFromAmount1RoundingDown(sqrtPX96: bigint, liquidity: bigint, amount: bigint, add: boolean): bigint {
  if (add) {
    const quotient = amount <= MAX_UINT160 ? (amount << 96n) / liquidity : mulDiv(amount, Q96, liquidity);
    return toUint160(sqrtPX96 + quotient);
  }
  const quotient = amount <= MAX_UINT160 ? divRoundingUp(amount << 96n, liquidity) : mulDivRoundingUp(amount, Q96, liquidity);
  if (sqrtPX96 <= quotient) fail('NotEnoughLiquidity');
  return sqrtPX96 - quotient;
}

export function getNextSqrtPriceFromInput(sqrtPX96: bigint, liquidity: bigint, amountIn: bigint, zeroForOne: boolean): bigint {
  if (sqrtPX96 === 0n || liquidity === 0n) fail('InvalidPriceOrLiquidity');
  return zeroForOne
    ? getNextSqrtPriceFromAmount0RoundingUp(sqrtPX96, liquidity, amountIn, true)
    : getNextSqrtPriceFromAmount1RoundingDown(sqrtPX96, liquidity, amountIn, true);
}

export function getNextSqrtPriceFromOutput(sqrtPX96: bigint, liquidity: bigint, amountOut: bigint, zeroForOne: boolean): bigint {
  if (sqrtPX96 === 0n || liquidity === 0n) fail('InvalidPriceOrLiquidity');
  return zeroForOne
    ? getNextSqrtPriceFromAmount1RoundingDown(sqrtPX96, liquidity, amountOut, false)
    : getNextSqrtPriceFromAmount0RoundingUp(sqrtPX96, liquidity, amountOut, false);
}

export function getAmount0Delta(sqrtPriceAX96: bigint, sqrtPriceBX96: bigint, liquidity: bigint, roundUp: boolean): bigint {
  let a = sqrtPriceAX96;
  let b = sqrtPriceBX96;
  if (a > b) [a, b] = [b, a];
  if (a === 0n) fail('InvalidPrice');
  const numerator1 = liquidity << 96n;
  const numerator2 = b - a;
  return roundUp ? divRoundingUp(mulDivRoundingUp(numerator1, numerator2, b), a) : mulDiv(numerator1, numerator2, b) / a;
}

export function getAmount1Delta(sqrtPriceAX96: bigint, sqrtPriceBX96: bigint, liquidity: bigint, roundUp: boolean): bigint {
  const diff = sqrtPriceAX96 > sqrtPriceBX96 ? sqrtPriceAX96 - sqrtPriceBX96 : sqrtPriceBX96 - sqrtPriceAX96;
  const amount = mulDiv(liquidity, diff, Q96);
  return roundUp && (liquidity * diff) % Q96 > 0n ? amount + 1n : amount;
}

// ---------------- SwapMath

export function getSqrtPriceTarget(zeroForOne: boolean, sqrtPriceNextX96: bigint, sqrtPriceLimitX96: bigint): bigint {
  return zeroForOne
    ? sqrtPriceNextX96 < sqrtPriceLimitX96 ? sqrtPriceLimitX96 : sqrtPriceNextX96
    : sqrtPriceNextX96 > sqrtPriceLimitX96 ? sqrtPriceLimitX96 : sqrtPriceNextX96;
}

export interface SwapStep {
  sqrtPriceNextX96: bigint;
  amountIn: bigint;
  amountOut: bigint;
  feeAmount: bigint;
}

/** amountRemaining < 0: exact input; > 0: exact output (v4 sign convention). feePips in millionths. */
export function computeSwapStep(sqrtPriceCurrentX96: bigint, sqrtPriceTargetX96: bigint, liquidity: bigint, amountRemaining: bigint, feePips: bigint): SwapStep {
  const zeroForOne = sqrtPriceCurrentX96 >= sqrtPriceTargetX96;
  let sqrtPriceNextX96: bigint;
  let amountIn: bigint;
  let amountOut: bigint;
  let feeAmount: bigint;
  if (amountRemaining < 0n) {
    const amountRemainingLessFee = mulDiv(-amountRemaining, MAX_SWAP_FEE - feePips, MAX_SWAP_FEE);
    amountIn = zeroForOne
      ? getAmount0Delta(sqrtPriceTargetX96, sqrtPriceCurrentX96, liquidity, true)
      : getAmount1Delta(sqrtPriceCurrentX96, sqrtPriceTargetX96, liquidity, true);
    if (amountRemainingLessFee >= amountIn) {
      sqrtPriceNextX96 = sqrtPriceTargetX96;
      feeAmount = feePips === MAX_SWAP_FEE ? amountIn : mulDivRoundingUp(amountIn, feePips, MAX_SWAP_FEE - feePips);
    } else {
      amountIn = amountRemainingLessFee;
      sqrtPriceNextX96 = getNextSqrtPriceFromInput(sqrtPriceCurrentX96, liquidity, amountRemainingLessFee, zeroForOne);
      feeAmount = -amountRemaining - amountIn;
    }
    amountOut = zeroForOne
      ? getAmount1Delta(sqrtPriceNextX96, sqrtPriceCurrentX96, liquidity, false)
      : getAmount0Delta(sqrtPriceCurrentX96, sqrtPriceNextX96, liquidity, false);
  } else {
    amountOut = zeroForOne
      ? getAmount1Delta(sqrtPriceTargetX96, sqrtPriceCurrentX96, liquidity, false)
      : getAmount0Delta(sqrtPriceCurrentX96, sqrtPriceTargetX96, liquidity, false);
    if (amountRemaining >= amountOut) {
      sqrtPriceNextX96 = sqrtPriceTargetX96;
    } else {
      amountOut = amountRemaining;
      sqrtPriceNextX96 = getNextSqrtPriceFromOutput(sqrtPriceCurrentX96, liquidity, amountOut, zeroForOne);
    }
    amountIn = zeroForOne
      ? getAmount0Delta(sqrtPriceNextX96, sqrtPriceCurrentX96, liquidity, true)
      : getAmount1Delta(sqrtPriceCurrentX96, sqrtPriceNextX96, liquidity, true);
    feeAmount = mulDivRoundingUp(amountIn, feePips, MAX_SWAP_FEE - feePips);
  }
  return { sqrtPriceNextX96, amountIn, amountOut, feeAmount };
}

// ---------------- TickBitmap (over a set of initialized ticks instead of storage words)

/** floor(tick / tickSpacing), as TickBitmap.compress. */
export function compress(tick: number, tickSpacing: number): number {
  return Math.floor(tick / tickSpacing);
}

/**
 * The next initialized tick within one 256-bit bitmap word, as TickBitmap.nextInitializedTickWithinOneWord.
 * Swaps stop at word boundaries even when no tick is initialized there, which affects rounding, so this is
 * reproduced exactly.
 */
export function nextInitializedTickWithinOneWord(initialized: ReadonlySet<number>, tick: number, tickSpacing: number, lte: boolean): { next: number; initialized: boolean } {
  let compressed = compress(tick, tickSpacing);
  if (lte) {
    const bitPos = ((compressed % 256) + 256) % 256;
    // search compressed, compressed-1, … down to the start of the word
    for (let c = compressed; c >= compressed - bitPos; c--) {
      if (initialized.has(c * tickSpacing)) return { next: c * tickSpacing, initialized: true };
    }
    return { next: (compressed - bitPos) * tickSpacing, initialized: false };
  }
  compressed += 1;
  const bitPos = ((compressed % 256) + 256) % 256;
  for (let c = compressed; c <= compressed + (255 - bitPos); c++) {
    if (initialized.has(c * tickSpacing)) return { next: c * tickSpacing, initialized: true };
  }
  return { next: (compressed + (255 - bitPos)) * tickSpacing, initialized: false };
}

export const LIMITS = { MAX_UINT128, MAX_UINT160, MAX_UINT256, Q96 };
