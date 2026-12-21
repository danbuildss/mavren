import { readFile } from 'node:fs/promises';
import { getAddress, isAddress, type Address } from 'viem';
import { z } from 'zod';
import { MavrenError } from '../util/errors.js';

const address = z
  .string()
  .refine((value) => isAddress(value, { strict: false }), { message: 'not a valid EVM address' })
  .transform((value) => getAddress(value) as Address);

/**
 * A market Mavren can verify. Everything here is public information; secrets never go in a market file.
 * Contract addresses are configurable so other operators can point Mavren at other deployments.
 */
export const marketConfigSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]+$/, 'lowercase letters, digits and dashes only'),
    name: z.string().min(1),
    chainId: z.number().int().positive(),
    protocol: z.literal('clanker-v5'),
    token: address,
    contracts: z
      .object({
        clankerFactory: address,
        clankerHook: address,
        uniswapPoolManager: address,
        uniswapStateView: address,
      })
      .strict(),
    /**
     * Optional Chainlink price feed for the quote currency in USD (D-017), e.g. ETH / USD on Base.
     * The proxy address must come from Chainlink's official directory; Mavren checks description and decimals onchain.
     */
    usdFeed: z
      .object({
        proxy: address,
        description: z.string().min(1),
        heartbeatSeconds: z.number().int().positive(),
        source: z.string().url(),
      })
      .strict()
      .optional(),
  })
  .strict();

export type MarketConfig = z.infer<typeof marketConfigSchema>;

export function parseMarketConfig(input: unknown, origin = 'market config'): MarketConfig {
  const result = marketConfigSchema.safeParse(input);
  if (!result.success) {
    const issues = result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
    throw new MavrenError('CONFIG_INVALID', `${origin} is invalid: ${issues}`);
  }
  return result.data;
}

export async function loadMarketConfig(path: string): Promise<MarketConfig> {
  let raw: string;
  try {
    raw = await readFile(path, 'utf8');
  } catch (cause) {
    throw new MavrenError('CONFIG_NOT_FOUND', `cannot read market config at ${path}`, { cause });
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (cause) {
    throw new MavrenError('CONFIG_INVALID', `${path} is not valid JSON`, { cause });
  }
  return parseMarketConfig(json, path);
}
