import { z } from 'zod';

/**
 * GeckoTerminal public API, used only to cross-check Mavren's own numbers (D-018). Nothing read here
 * enters a metric. Endpoint: https://api.geckoterminal.com/api/v2/networks/{network}/pools/{pool}
 * (no key; documented at https://api.geckoterminal.com/docs). A failure is recorded, never fatal.
 */

export const GECKOTERMINAL_BASE = 'https://api.geckoterminal.com/api/v2';
const NETWORKS: Record<number, string> = { 8453: 'base' };

const decimalString = z.string().regex(/^\d+(\.\d+)?$/);
const poolSchema = z.object({
  data: z.object({
    attributes: z.object({
      address: z.string(),
      base_token_price_usd: decimalString,
      base_token_price_quote_token: decimalString,
      quote_token_price_usd: decimalString,
      reserve_in_usd: decimalString,
      volume_usd: z.object({ h24: decimalString }),
      transactions: z.object({ h24: z.object({ buys: z.number().int(), sells: z.number().int(), unique_traders: z.number().int().optional() }) }),
    }),
  }),
});

export interface GeckoTerminalSnapshot {
  source: 'geckoterminal';
  url: string;
  fetchedAt: string;
  ok: boolean;
  error?: string;
  pool?: {
    priceUsd: string;
    priceQuote: string;
    quoteUsd: string;
    reserveUsd: string;
    volumeUsd24h: string;
    buys24h: number;
    sells24h: number;
    uniqueTraders24h: number | null;
  };
}

export type FetchLike = (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export async function fetchGeckoTerminalPool(chainId: number, poolId: string, fetchFn: FetchLike = fetch as unknown as FetchLike, now = () => new Date()): Promise<GeckoTerminalSnapshot> {
  const network = NETWORKS[chainId];
  const url = network ? `${GECKOTERMINAL_BASE}/networks/${network}/pools/${poolId}` : '';
  const fetchedAt = now().toISOString();
  if (!network) return { source: 'geckoterminal', url, fetchedAt, ok: false, error: `no GeckoTerminal network for chain ${chainId}` };
  try {
    const res = await fetchFn(url, { signal: AbortSignal.timeout(15_000), headers: { accept: 'application/json' } });
    if (!res.ok) return { source: 'geckoterminal', url, fetchedAt, ok: false, error: `HTTP ${res.status}` };
    const parsed = poolSchema.safeParse(await res.json());
    if (!parsed.success) return { source: 'geckoterminal', url, fetchedAt, ok: false, error: 'unexpected response shape' };
    const a = parsed.data.data.attributes;
    if (a.address.toLowerCase() !== poolId.toLowerCase()) return { source: 'geckoterminal', url, fetchedAt, ok: false, error: `response is for pool ${a.address}` };
    return {
      source: 'geckoterminal',
      url,
      fetchedAt,
      ok: true,
      pool: {
        priceUsd: a.base_token_price_usd,
        priceQuote: a.base_token_price_quote_token,
        quoteUsd: a.quote_token_price_usd,
        reserveUsd: a.reserve_in_usd,
        volumeUsd24h: a.volume_usd.h24,
        buys24h: a.transactions.h24.buys,
        sells24h: a.transactions.h24.sells,
        uniqueTraders24h: a.transactions.h24.unique_traders ?? null,
      },
    };
  } catch (err) {
    return { source: 'geckoterminal', url, fetchedAt, ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * GeckoTerminal's own history at Mavren's block time (D-023), so the cross-check compares the same moment:
 * - the last one-minute candle that closed at or before the block (its close, in ETH per token);
 * - the hourly candles of the 24 full hours before the block's hour (volume in ETH).
 * Mavren syncs only finalized blocks (about 20 minutes old on Base); the live pool snapshot is therefore not
 * comparable in a fast market. Endpoint: /networks/{network}/pools/{pool}/ohlcv/{minute|hour}?currency=token.
 */
export interface GeckoTerminalHistory {
  source: 'geckoterminal-ohlcv';
  fetchedAt: string;
  blockTimestamp: number;
  ok: boolean;
  error?: string;
  /** Start of the minute candle (UNIX s) and its close, ETH per token. */
  minute?: { start: number; closeQuote: string } | null;
  /** Window [from, to) of full hours, the ETH volume of the candles in it, and how many candles had trades. */
  hours?: { from: number; to: number; volumeQuote: string; candles: number };
}

const ohlcvSchema = z.object({ data: z.object({ attributes: z.object({ ohlcv_list: z.array(z.tuple([z.number(), z.number(), z.number(), z.number(), z.number(), z.number()])) }) }) });

/** A JSON number as a plain decimal string (GeckoTerminal sends floats; this is a cross-check, not a metric). */
export function plainDecimal(n: number, places: number): string {
  if (!Number.isFinite(n) || n < 0) throw new Error(`not a non-negative number: ${n}`);
  return n.toFixed(places).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
}

export async function fetchGeckoTerminalHistory(
  chainId: number,
  poolId: string,
  blockTimestamp: number,
  fetchFn: FetchLike = fetch as unknown as FetchLike,
  now = () => new Date(),
  pause: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<GeckoTerminalHistory> {
  const network = NETWORKS[chainId];
  const base = { source: 'geckoterminal-ohlcv' as const, fetchedAt: now().toISOString(), blockTimestamp };
  if (!network) return { ...base, ok: false, error: `no GeckoTerminal network for chain ${chainId}` };
  const url = (frame: 'minute' | 'hour', before: number, limit: number) =>
    `${GECKOTERMINAL_BASE}/networks/${network}/pools/${poolId}/ohlcv/${frame}?aggregate=1&currency=token&before_timestamp=${before}&limit=${limit}`;
  const get = async (u: string) => {
    const res = await fetchFn(u, { signal: AbortSignal.timeout(15_000), headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const parsed = ohlcvSchema.safeParse(await res.json());
    if (!parsed.success) throw new Error('unexpected response shape');
    return parsed.data.data.attributes.ohlcv_list;
  };
  try {
    // Candles are listed newest first; before_timestamp includes a candle that starts exactly then.
    const minutes = await get(url('minute', blockTimestamp - 60, 1));
    const m = minutes.find((c) => c[0] + 60 <= blockTimestamp);
    await pause(2_000); // GeckoTerminal's public rate limit
    const to = Math.floor(blockTimestamp / 3600) * 3600;
    const from = to - 86_400;
    const hours = (await get(url('hour', to - 3600, 24))).filter((c) => c[0] >= from && c[0] < to);
    const volume = hours.reduce((s, c) => s + c[5], 0);
    return {
      ...base,
      ok: true,
      minute: m ? { start: m[0], closeQuote: plainDecimal(m[4], 18) } : null,
      hours: { from, to, volumeQuote: plainDecimal(volume, 12), candles: hours.length },
    };
  } catch (err) {
    return { ...base, ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
