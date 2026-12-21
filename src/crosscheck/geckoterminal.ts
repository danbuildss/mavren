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
