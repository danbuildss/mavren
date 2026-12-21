/**
 * Exact price maths from a V4 sqrtPriceX96 using bigint only (no floating point).
 * price(token1 per token0, raw units) = sqrtPriceX96² / 2¹⁹²
 */

const Q192 = 1n << 192n;

export interface Ratio {
  numerator: bigint;
  denominator: bigint;
}

/** Price of currency0 in units of currency1, adjusted for decimals. */
export function price0In1(sqrtPriceX96: bigint, decimals0: number, decimals1: number): Ratio {
  if (sqrtPriceX96 <= 0n) throw new RangeError('sqrtPriceX96 must be positive');
  const sq = sqrtPriceX96 * sqrtPriceX96;
  // raw ratio = sq / Q192 ; human = raw * 10^(d0 - d1)
  const shift = decimals0 - decimals1;
  return shift >= 0
    ? { numerator: sq * 10n ** BigInt(shift), denominator: Q192 }
    : { numerator: sq, denominator: Q192 * 10n ** BigInt(-shift) };
}

export function invert(r: Ratio): Ratio {
  if (r.numerator === 0n) throw new RangeError('cannot invert zero');
  return { numerator: r.denominator, denominator: r.numerator };
}

/**
 * Decimal string with at least `significant` significant digits, rounded half up.
 * Integer parts longer than that are shown in full. Exact: no floating point is used.
 * Example: 5.669737784959772e-9 is rendered "0.000000005669737784959772".
 */
export function ratioToDecimal(r: Ratio, significant = 16): string {
  if (r.denominator <= 0n) throw new RangeError('denominator must be positive');
  if (significant < 1) throw new RangeError('significant must be >= 1');
  if (r.numerator === 0n) return '0';
  const negative = r.numerator < 0n;
  const num = negative ? -r.numerator : r.numerator;
  const target = 10n ** BigInt(significant - 1);
  let f = 0;
  while ((num * 10n ** BigInt(f)) / r.denominator < target) f++;
  const scaled = num * 10n ** BigInt(f);
  let q = scaled / r.denominator;
  if ((scaled % r.denominator) * 2n >= r.denominator) q += 1n;
  const padded = q.toString().padStart(f + 1, '0');
  const intPart = padded.slice(0, padded.length - f);
  const frac = padded.slice(padded.length - f).replace(/0+$/, '');
  const out = frac ? `${intPart}.${frac}` : intPart;
  return negative ? `-${out}` : out;
}

/** A scaled integer rate as a percentage string, e.g. rate 1_000_000 at scale 1e8 → "1". */
export function rateToPercent(rate: bigint, scale: bigint): string {
  return ratioToDecimal({ numerator: rate * 100n, denominator: scale }, 12);
}
