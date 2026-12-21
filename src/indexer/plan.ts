import type { AbiEvent, Address, Hex } from 'viem';
import { clankerV5FeeEscrowEventsAbi, clankerV5HookEventsAbi } from '../protocols/clanker-v5/abis.js';
import { answerUpdatedEvent } from '../protocols/chainlink/abis.js';
import { modifyLiquidityEvent, swapEvent, transferEvent } from '../protocols/uniswap-v4/abis.js';
import type { MarketPassport } from '../discovery/passport.js';
import { MavrenError } from '../util/errors.js';

/** What the indexer needs to know about a market. Built only from a VERIFIED passport, so it never indexes an unverified pool. */
export interface IndexPlan {
  marketId: string;
  chainId: number;
  poolId: Hex;
  launchBlock: bigint;
  token: Address;
  tokenIsCurrency0: boolean;
  quoteCurrency: Address;
  poolManager: Address;
  stateView: Address;
  hook: Address;
  feeEscrow: Address;
  /** From the PoolKey and the Initialize event (M3 pool model). */
  tickSpacing: number;
  initialSqrtPriceX96: bigint;
  initialTick: number;
  tokenDecimals: number;
  quoteDecimals: number;
  /** Tax in the quote currency, as a rate over taxScale (Clanker: 1e8). Verified equal to the effective rate by the passport. */
  buyTaxRate: bigint;
  sellTaxRate: bigint;
  taxScale: bigint;
  /** Chainlink quote/USD feed, if configured (D-017). */
  usdFeed?: UsdFeed;
}

export interface UsdFeed {
  proxy: Address;
  aggregator: Address;
  decimals: number;
  description: string;
  heartbeatSeconds: number;
}

/** USD feed updates are read from this many blocks before launch, so the price in force at launch is known. */
export const USD_FEED_LOOKBACK = 10_000n;

export interface StreamDef {
  id: string;
  address: Address;
  event: AbiEvent;
  args?: Record<string, unknown>;
  fromBlock: bigint;
}

export function planFromPassport(
  passport: MarketPassport,
  contracts: { poolManager: Address; stateView: Address; hook: Address; feeEscrow: Address },
  usdFeed?: UsdFeed,
): IndexPlan {
  if (passport.status !== 'VERIFIED') {
    throw new MavrenError('SYNC_ERROR', `market ${passport.market.id} did not verify at block ${passport.block.number}; refusing to index it`);
  }
  return {
    marketId: passport.market.id,
    chainId: passport.market.chainId,
    poolId: passport.pool.poolId,
    launchBlock: passport.pool.launch.block,
    token: passport.token.address,
    tokenIsCurrency0: passport.pool.tokenIsCurrency0,
    quoteCurrency: passport.pool.quoteCurrency,
    ...contracts,
    tickSpacing: passport.pool.poolKey.tickSpacing,
    initialSqrtPriceX96: passport.pool.launch.initialSqrtPriceX96,
    initialTick: passport.pool.launch.initialTick,
    tokenDecimals: passport.token.decimals,
    quoteDecimals: passport.pool.quoteIsNativeEth ? 18 : fail('only native-ETH quote pools are supported by the M3 pool model'),
    buyTaxRate: passport.tax.raw.buyTaxRate,
    sellTaxRate: passport.tax.raw.sellTaxRate,
    taxScale: passport.tax.raw.scale,
    ...(usdFeed ? { usdFeed } : {}),
  };
}

const hookEvent = (name: string) => {
  const e = clankerV5HookEventsAbi.find((x) => x.name === name);
  if (!e) throw new Error(`unknown hook event ${name}`);
  return e as unknown as AbiEvent;
};
const escrowEvent = (name: 'Credited' | 'Claimed') => clankerV5FeeEscrowEventsAbi.find((x) => x.name === name) as unknown as AbiEvent;

export const HOOK_EVENTS = ['Trade', 'ProtocolFeeCredited', 'CreatorTaxCredited', 'DividendTaxCredited', 'BurnTaxCredited', 'IntegratorTaxCredited'] as const;

/** The fixed streams for a market. Every stream starts at the launch block: the token and pool did not exist before it. */
export function baseStreams(plan: IndexPlan): StreamDef[] {
  const from = plan.launchBlock;
  return [
    { id: 'pm:Swap', address: plan.poolManager, event: swapEvent as AbiEvent, args: { id: plan.poolId }, fromBlock: from },
    { id: 'pm:ModifyLiquidity', address: plan.poolManager, event: modifyLiquidityEvent as AbiEvent, args: { id: plan.poolId }, fromBlock: from },
    ...HOOK_EVENTS.map((name) => ({ id: `hook:${name}`, address: plan.hook, event: hookEvent(name), args: { poolId: plan.poolId }, fromBlock: from })),
    { id: 'token:Transfer', address: plan.token, event: transferEvent as AbiEvent, fromBlock: from },
    ...(plan.usdFeed
      ? [{ id: 'usd:AnswerUpdated', address: plan.usdFeed.aggregator, event: answerUpdatedEvent as AbiEvent, fromBlock: from - USD_FEED_LOOKBACK }]
      : []),
  ];
}

const fail = (message: string): never => {
  throw new MavrenError('SYNC_ERROR', message);
};

/** Serialises a plan for the database (bigints as strings) and reads it back. */
export function planToJson(plan: IndexPlan): string {
  return JSON.stringify(plan, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v));
}

export function planFromJson(raw: string): IndexPlan {
  const p = JSON.parse(raw) as Record<string, unknown>;
  for (const key of ['launchBlock', 'initialSqrtPriceX96', 'buyTaxRate', 'sellTaxRate', 'taxScale']) {
    if (p[key] === undefined) throw new MavrenError('STORE_ERROR', `database plan lacks ${key}; run mavren sync again to update it`);
    p[key] = BigInt(p[key] as string);
  }
  return p as unknown as IndexPlan;
}

/**
 * Fee-escrow streams for one creator-tax recipient. The escrow pools a recipient's fees from every token
 * they earn on, so these streams can include other tokens' credits; M4 attributes them (D-012).
 */
export function escrowStreams(plan: IndexPlan, recipient: Address): StreamDef[] {
  return (['Credited', 'Claimed'] as const).map((name) => ({
    id: `escrow:${name}:${recipient}`,
    address: plan.feeEscrow,
    event: escrowEvent(name),
    args: { recipient },
    fromBlock: plan.launchBlock,
  }));
}
