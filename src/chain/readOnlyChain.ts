import { createPublicClient, http, type PublicClient } from 'viem';

/**
 * The only chain access Mavren has. It is a strict subset of viem's PublicClient: read methods only.
 * There is no wallet client, no account and no method that can sign or send anything (D-002).
 * A test asserts that no write-capable method is exposed.
 */
export const READ_METHODS = [
  'getChainId',
  'getBlockNumber',
  'getBlock',
  'getCode',
  'readContract',
  'getTransaction',
  'getTransactionReceipt',
  'getLogs',
] as const;

export type ReadOnlyChain = Pick<PublicClient, (typeof READ_METHODS)[number]>;

export interface ReadOnlyChainOptions {
  /** Minimum gap between requests, to respect public RPC limits (mainnet.base.org allows ~5/s). */
  minIntervalMs?: number;
  retryCount?: number;
  timeoutMs?: number;
}

export function createReadOnlyChain(rpcUrl: string, options: ReadOnlyChainOptions = {}): ReadOnlyChain {
  const client = createPublicClient({
    transport: http(rpcUrl, {
      batch: false,
      retryCount: options.retryCount ?? 8,
      retryDelay: 400,
      timeout: options.timeoutMs ?? 20_000,
    }),
  });
  return limitReadOnly(client, options.minIntervalMs ?? 250);
}

/** Wraps a client so only READ_METHODS exist, each call spaced at least `minIntervalMs` apart. */
export function limitReadOnly(client: ReadOnlyChain, minIntervalMs: number): ReadOnlyChain {
  let next = 0;
  const wait = async () => {
    const now = Date.now();
    const at = Math.max(now, next);
    next = at + minIntervalMs;
    if (at > now) await new Promise((resolve) => setTimeout(resolve, at - now));
  };
  const wrapped: Record<string, unknown> = {};
  for (const method of READ_METHODS) {
    const fn = (client[method] as (...args: unknown[]) => Promise<unknown>).bind(client);
    wrapped[method] = async (...args: unknown[]) => {
      await wait();
      return fn(...args);
    };
  }
  return Object.freeze(wrapped) as unknown as ReadOnlyChain;
}

/** Shows which RPC is used without leaking an API key that may sit in its path or query. */
export function describeRpcUrl(rpcUrl: string): string {
  try {
    const url = new URL(rpcUrl);
    const hidden = url.pathname.length > 1 || url.search ? '/…(hidden)' : '';
    return `${url.protocol}//${url.host}${hidden}`;
  } catch {
    return '(invalid URL)';
  }
}
