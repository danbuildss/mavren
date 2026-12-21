import type { AbiEvent, Address, Hex } from 'viem';
import { clankerV5FeeEscrowEventsAbi, clankerV5HookEventsAbi } from '../protocols/clanker-v5/abis.js';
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
  hook: Address;
  feeEscrow: Address;
}

export interface StreamDef {
  id: string;
  address: Address;
  event: AbiEvent;
  args?: Record<string, unknown>;
  fromBlock: bigint;
}

export function planFromPassport(passport: MarketPassport, contracts: { poolManager: Address; hook: Address; feeEscrow: Address }): IndexPlan {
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
  ];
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
