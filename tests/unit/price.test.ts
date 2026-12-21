import { describe, expect, it } from 'vitest';
import { invert, price0In1, rateToPercent, ratioToDecimal } from '../../src/protocols/uniswap-v4/price.js';

const Q96 = 1n << 96n;

describe('price0In1', () => {
  it('sqrtPrice 2^96 is price 1', () => expect(ratioToDecimal(price0In1(Q96, 18, 18))).toBe('1'));
  it('sqrtPrice 2·2^96 is price 4', () => expect(ratioToDecimal(price0In1(2n * Q96, 18, 18))).toBe('4'));
  it('adjusts for decimals (18 vs 6)', () => expect(ratioToDecimal(price0In1(Q96, 18, 6))).toBe('1000000000000'));
  it('adjusts for decimals (6 vs 18)', () => expect(ratioToDecimal(price0In1(Q96, 6, 18))).toBe('0.000000000001'));
  it('rejects non-positive prices', () => expect(() => price0In1(0n, 18, 18)).toThrow());

  it('matches an independent exact computation for KELD at block 73300293', () => {
    // Expected values computed separately with Python fractions.Fraction / decimal (prec 60).
    const sqrt = 1052199513667125927078821912094357n;
    const kelPerEth = price0In1(sqrt, 18, 18); // ETH is currency0
    expect(ratioToDecimal(invert(kelPerEth))).toBe('0.000000005669737784959773');
    expect(ratioToDecimal(kelPerEth)).toBe('176374999.6785954');
  });
});

describe('ratioToDecimal', () => {
  it('rounds half up', () => {
    expect(ratioToDecimal({ numerator: 1n, denominator: 3n }, 5)).toBe('0.33333');
    expect(ratioToDecimal({ numerator: 2n, denominator: 3n }, 5)).toBe('0.66667');
    expect(ratioToDecimal({ numerator: 5n, denominator: 1000n }, 1)).toBe('0.005');
    expect(ratioToDecimal({ numerator: 15n, denominator: 10n }, 1)).toBe('2');
  });
  it('shows long integers in full', () => expect(ratioToDecimal({ numerator: 123456789n, denominator: 1n }, 3)).toBe('123456789'));
  it('handles zero and negatives', () => {
    expect(ratioToDecimal({ numerator: 0n, denominator: 7n })).toBe('0');
    expect(ratioToDecimal({ numerator: -1n, denominator: 4n })).toBe('-0.25');
  });
  it('rejects a zero denominator', () => expect(() => ratioToDecimal({ numerator: 1n, denominator: 0n })).toThrow());
});

describe('rateToPercent', () => {
  it('converts Clanker 1e8-scale rates', () => {
    expect(rateToPercent(1_000_000n, 100_000_000n)).toBe('1');
    expect(rateToPercent(500_000n, 100_000_000n)).toBe('0.5');
    expect(rateToPercent(99_000_000n, 100_000_000n)).toBe('99');
  });
  it('converts 1e24-scale effective rates', () => expect(rateToPercent(5_000_000_000_000_000_000_000n, 10n ** 24n)).toBe('0.5'));
});
