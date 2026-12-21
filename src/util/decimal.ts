/** Exact decimal formatting of rationals. Mavren never converts amounts to floating point before display. */

/** numerator/denominator to a fixed number of decimal places, rounding half away from zero. */
export function ratioToFixed(numerator: bigint, denominator: bigint, places: number): string {
  if (denominator === 0n) throw new Error('division by zero');
  const negative = numerator < 0n !== denominator < 0n && numerator !== 0n;
  const n = numerator < 0n ? -numerator : numerator;
  const d = denominator < 0n ? -denominator : denominator;
  const scale = 10n ** BigInt(places);
  const scaled = (n * scale * 2n + d) / (2n * d); // round half up on the absolute value
  const whole = scaled / scale;
  const frac = (scaled % scale).toString().padStart(places, '0');
  const body = places > 0 ? `${whole}.${frac}` : `${whole}`;
  return negative && scaled !== 0n ? `-${body}` : body;
}

/** An integer amount with `decimals` decimals (e.g. wei) to a fixed number of places. */
export function unitsToFixed(amount: bigint, decimals: number, places: number): string {
  return ratioToFixed(amount, 10n ** BigInt(decimals), places);
}

/** floor(sqrt(n)) for n ≥ 0, by Newton's method from an over-estimate (exact for any size). */
export function isqrt(n: bigint): bigint {
  if (n < 0n) throw new Error('isqrt of a negative number');
  if (n < 2n) return n;
  let x = 1n << BigInt(Math.ceil(n.toString(2).length / 2)); // ≥ sqrt(n)
  for (;;) {
    const y = (x + n / x) >> 1n;
    if (y >= x) return x;
    x = y;
  }
}
