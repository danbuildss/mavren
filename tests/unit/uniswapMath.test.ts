import { describe, expect, it } from 'vitest';
import {
  computeSwapStep,
  getAmount0Delta,
  getAmount1Delta,
  getNextSqrtPriceFromInput,
  getNextSqrtPriceFromOutput,
  getSqrtPriceAtTick,
  getTickAtSqrtPrice,
  LIMITS,
  MAX_SQRT_PRICE,
  MAX_TICK,
  MIN_SQRT_PRICE,
  MIN_TICK,
  nextInitializedTickWithinOneWord,
} from '../../src/protocols/uniswap-v4/math.js';

/**
 * Expected values are copied from Uniswap v4-core's own Solidity tests at commit
 * bea7f6d1c11cd5dc4f0d5151ffa37a1c239feee6 (test/libraries/TickMath.t.sol, SqrtPriceMath.t.sol,
 * SwapMath.t.sol, TickBitmap.t.sol), so the port is checked against the contracts' authors, not against itself.
 */

const { MAX_UINT128, MAX_UINT160, MAX_UINT256 } = LIMITS;
const E18 = 10n ** 18n;
const SQRT_PRICE_1_1 = 79228162514264337593543950336n;
const SQRT_PRICE_1_4 = 39614081257132168796771975168n;
const SQRT_PRICE_121_100 = 87150978765690771352898345369n;
const SQRT_PRICE_101_100 = 79623317895830914510639640423n;
const SQRT_PRICE_1000_100 = 250541448375047931186413801569n;
const SQRT_PRICE_10000_100 = 792281625142643375935439503360n;

describe('TickMath (Uniswap test vectors)', () => {
  it('converts the extreme ticks exactly', () => {
    expect(getSqrtPriceAtTick(MIN_TICK)).toBe(MIN_SQRT_PRICE);
    expect(getSqrtPriceAtTick(MIN_TICK + 1)).toBe(4295343490n);
    expect(getSqrtPriceAtTick(MAX_TICK)).toBe(MAX_SQRT_PRICE);
    expect(getSqrtPriceAtTick(MAX_TICK - 1)).toBe(1461373636630004318706518188784493106690254656249n);
    expect(getTickAtSqrtPrice(MIN_SQRT_PRICE)).toBe(MIN_TICK);
    expect(getTickAtSqrtPrice(4295343490n)).toBe(MIN_TICK + 1);
    expect(getTickAtSqrtPrice(MAX_SQRT_PRICE - 1n)).toBe(MAX_TICK - 1);
  });

  it('rejects ticks and prices out of range', () => {
    expect(() => getSqrtPriceAtTick(MIN_TICK - 1)).toThrow();
    expect(() => getSqrtPriceAtTick(MAX_TICK + 1)).toThrow();
    expect(() => getTickAtSqrtPrice(MIN_SQRT_PRICE - 1n)).toThrow();
    expect(() => getTickAtSqrtPrice(MAX_SQRT_PRICE)).toThrow();
  });

  it('round-trips: the tick of a tick price is that tick, and one below it is the previous tick', () => {
    for (const t of [MIN_TICK + 1, -887200, -100000, -1, 0, 1, 169895, 186666, 196999, 197000, 500000, MAX_TICK - 1]) {
      const p = getSqrtPriceAtTick(t);
      expect(getTickAtSqrtPrice(p)).toBe(t);
      expect(getTickAtSqrtPrice(p - 1n)).toBe(t - 1);
    }
    expect(getSqrtPriceAtTick(0)).toBe(SQRT_PRICE_1_1);
  });
});

describe('SqrtPriceMath (Uniswap test vectors)', () => {
  it('getNextSqrtPriceFromInput', () => {
    expect(getNextSqrtPriceFromInput(SQRT_PRICE_1_1, E18, E18 / 10n, false)).toBe(SQRT_PRICE_121_100);
    expect(getNextSqrtPriceFromInput(SQRT_PRICE_1_1, E18, E18 / 10n, true)).toBe(72025602285694852357767227579n);
    expect(getNextSqrtPriceFromInput(SQRT_PRICE_1_1, 10n * E18, 2n ** 100n, true)).toBe(624999999995069620n);
    expect(getNextSqrtPriceFromInput(SQRT_PRICE_1_1, 1n, MAX_UINT256 / 2n, true)).toBe(1n);
    expect(getNextSqrtPriceFromInput(1n, 1n, 2n ** 255n, true)).toBe(1n);
    expect(getNextSqrtPriceFromInput(MAX_UINT160 - 1n, MAX_UINT128, MAX_UINT256 - MAX_UINT128, true)).toBe(1n);
    expect(getNextSqrtPriceFromInput(SQRT_PRICE_1_1, E18, 0n, true)).toBe(SQRT_PRICE_1_1);
    expect(() => getNextSqrtPriceFromInput(MAX_UINT160 - 1n, 1024n, 1024n, false)).toThrow();
    expect(() => getNextSqrtPriceFromInput(0n, 1n, E18 / 10n, false)).toThrow();
    expect(() => getNextSqrtPriceFromInput(1n, 0n, E18 / 10n, true)).toThrow();
  });

  it('getNextSqrtPriceFromOutput', () => {
    expect(getNextSqrtPriceFromOutput(SQRT_PRICE_1_1, E18, E18 / 10n, false)).toBe(88031291682515930659493278152n);
    expect(getNextSqrtPriceFromOutput(SQRT_PRICE_1_1, E18, E18 / 10n, true)).toBe(71305346262837903834189555302n);
    const p = 20282409603651670423947251286016n;
    expect(() => getNextSqrtPriceFromOutput(p, 1024n, 4n, false)).toThrow();
    expect(() => getNextSqrtPriceFromOutput(p, 1024n, 5n, false)).toThrow();
    expect(() => getNextSqrtPriceFromOutput(p, 1024n, 262144n, true)).toThrow();
    expect(() => getNextSqrtPriceFromOutput(p, 1024n, 262145n, true)).toThrow();
  });

  it('getAmount0Delta and getAmount1Delta, rounding up and down', () => {
    expect(getAmount0Delta(SQRT_PRICE_1_1, SQRT_PRICE_121_100, E18, true)).toBe(90909090909090910n);
    expect(getAmount0Delta(SQRT_PRICE_1_1, SQRT_PRICE_121_100, E18, false)).toBe(90909090909090909n);
    expect(getAmount1Delta(SQRT_PRICE_1_1, SQRT_PRICE_121_100, E18, true)).toBe(100000000000000000n);
    expect(getAmount1Delta(SQRT_PRICE_1_1, SQRT_PRICE_121_100, E18, false)).toBe(99999999999999999n);
    expect(getAmount0Delta(SQRT_PRICE_1_1, SQRT_PRICE_1_1, E18, true)).toBe(0n);
    const a = 2787593149816327892691964784081045188247552n;
    const b = 22300745198530623141535718272648361505980416n;
    expect(getAmount0Delta(a, b, E18, true)).toBe(getAmount0Delta(a, b, E18, false) + 1n);
  });
});

describe('SwapMath.computeSwapStep (Uniswap test vectors)', () => {
  const step = (p: bigint, t: bigint, l: bigint, r: bigint, f: bigint) => computeSwapStep(p, t, l, r, f);

  it('exact input capped at the target price, one-for-zero', () => {
    const s = step(SQRT_PRICE_1_1, SQRT_PRICE_101_100, 2n * E18, -E18, 600n);
    expect(s).toEqual({ sqrtPriceNextX96: SQRT_PRICE_101_100, amountIn: 9975124224178055n, amountOut: 9925619580021728n, feeAmount: 5988667735148n });
  });

  it('exact output capped at the target price gives the same step', () => {
    const s = step(SQRT_PRICE_1_1, SQRT_PRICE_101_100, 2n * E18, E18, 600n);
    expect(s).toEqual({ sqrtPriceNextX96: SQRT_PRICE_101_100, amountIn: 9975124224178055n, amountOut: 9925619580021728n, feeAmount: 5988667735148n });
  });

  it('exact input fully spent before the target', () => {
    const s = step(SQRT_PRICE_1_1, SQRT_PRICE_1000_100, 2n * E18, -E18, 600n);
    expect(s.amountIn).toBe(999400000000000000n);
    expect(s.feeAmount).toBe(600000000000000n);
    expect(s.amountOut).toBe(666399946655997866n);
    expect(s.amountIn + s.feeAmount).toBe(E18);
  });

  it('exact output fully received before the target', () => {
    const s = step(SQRT_PRICE_1_1, SQRT_PRICE_10000_100, 2n * E18, E18, 600n);
    expect(s.amountIn).toBe(2000000000000000000n);
    expect(s.feeAmount).toBe(1200720432259356n);
    expect(s.amountOut).toBe(E18);
  });

  it('edge cases from the Uniswap suite', () => {
    expect(step(417332158212080721273783715441582n, 1452870262520218020823638996n, 159344665391607089467575320103n, 1n, 1n)).toEqual({
      sqrtPriceNextX96: 417332158212080721273783715441581n,
      amountIn: 1n,
      amountOut: 1n,
      feeAmount: 1n,
    });
    expect(step(2n, 1n, 1n, -3915081100057732413702495386755767n, 1n)).toEqual({ sqrtPriceNextX96: 1n, amountIn: SQRT_PRICE_1_4, amountOut: 0n, feeAmount: 39614120871253040049813n });
    expect(step(2413n, 79887613182836312n, 1985041575832132834610021537970n, -10n, 1872n)).toEqual({ sqrtPriceNextX96: 2413n, amountIn: 9n, amountOut: 0n, feeAmount: 1n });
    const p = 20282409603651670423947251286016n;
    expect(step(p, (p * 11n) / 10n, 1024n, 4n, 3000n)).toEqual({ sqrtPriceNextX96: (p * 11n) / 10n, amountIn: 26215n, amountOut: 0n, feeAmount: 79n });
    expect(step(p, (p * 9n) / 10n, 1024n, 263000n, 3000n)).toEqual({ sqrtPriceNextX96: (p * 9n) / 10n, amountIn: 1n, amountOut: 26214n, feeAmount: 1n });
  });
});

describe('TickBitmap.nextInitializedTickWithinOneWord (Uniswap test vectors)', () => {
  // The Uniswap test initialises these ticks with tickSpacing 1 (535 is listed but not flipped).
  const base = new Set([-10000, -200, -55, -4, 70, 78, 84, 139, 240]);
  const next = (tick: number, lte: boolean, extra: number[] = []) => nextInitializedTickWithinOneWord(new Set([...base, ...extra]), tick, 1, lte);

  it('searching right (lte = false)', () => {
    expect(next(78, false)).toEqual({ next: 84, initialized: true });
    expect(next(-55, false)).toEqual({ next: -4, initialized: true });
    expect(next(77, false)).toEqual({ next: 78, initialized: true });
    expect(next(-56, false)).toEqual({ next: -55, initialized: true });
    expect(next(255, false)).toEqual({ next: 511, initialized: false });
    expect(next(-257, false)).toEqual({ next: -200, initialized: true });
    expect(next(328, false, [340])).toEqual({ next: 340, initialized: true });
    expect(next(508, false)).toEqual({ next: 511, initialized: false });
    expect(next(383, false)).toEqual({ next: 511, initialized: false });
  });

  it('searching left (lte = true)', () => {
    expect(next(78, true)).toEqual({ next: 78, initialized: true });
    expect(next(79, true)).toEqual({ next: 78, initialized: true });
    expect(next(258, true)).toEqual({ next: 256, initialized: false });
    expect(next(256, true)).toEqual({ next: 256, initialized: false });
    expect(next(72, true)).toEqual({ next: 70, initialized: true });
    expect(next(-257, true)).toEqual({ next: -512, initialized: false });
    expect(next(1023, true)).toEqual({ next: 768, initialized: false });
    expect(next(900, true)).toEqual({ next: 768, initialized: false });
    expect(next(456, true, [329])).toEqual({ next: 329, initialized: true });
  });
});
