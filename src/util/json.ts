/** JSON helpers that keep bigint values exact. */

const BIGINT_TAG = '__bigint';

export function stringifyWithBigInt(value: unknown, space?: number): string {
  return JSON.stringify(
    value,
    (_key, v: unknown) => (typeof v === 'bigint' ? { [BIGINT_TAG]: v.toString() } : v),
    space,
  );
}

export function parseWithBigInt<T = unknown>(text: string): T {
  return JSON.parse(text, (_key, v: unknown) => {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const keys = Object.keys(v);
      if (keys.length === 1 && keys[0] === BIGINT_TAG) {
        return BigInt((v as Record<string, string>)[BIGINT_TAG] as string);
      }
    }
    return v;
  }) as T;
}

/** Plain JSON for reports: bigint becomes a decimal string. */
export function toReportJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => (typeof v === 'bigint' ? v.toString() : v), 2);
}
