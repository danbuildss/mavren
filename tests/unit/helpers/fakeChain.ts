import { encodeAbiParameters, encodeEventTopics, getAddress, keccak256, toHex, type AbiEvent, type Address, type Hex } from 'viem';
import type { ReadOnlyChain } from '../../../src/chain/readOnlyChain.js';
import { clankerV5FeeEscrowEventsAbi, clankerV5HookEventsAbi } from '../../../src/protocols/clanker-v5/abis.js';
import { modifyLiquidityEvent, swapEvent, transferEvent } from '../../../src/protocols/uniswap-v4/abis.js';
import type { IndexPlan } from '../../../src/indexer/plan.js';

export interface RawLog {
  blockNumber: string;
  logIndex: number;
  blockHash: Hex;
  transactionHash: Hex;
  transactionIndex: number;
  address: Address;
  topics: Hex[];
  data: Hex;
}

const notSupported = (name: string) => async () => {
  throw new Error(`fake chain: ${name} not supported`);
};

/** A history provider that answers eth_getLogs from a fixed list of logs, like a real node would. */
export function fakeHistory(
  logs: RawLog[],
  options: {
    maxRange?: bigint;
    tamper?: (l: RawLog) => RawLog;
    calls?: { n: number };
    blocks?: Record<string, { hash: Hex; timestamp: string }>;
    /** Transaction senders; by default the last 20 bytes of the transaction hash. */
    txs?: Record<string, { from: Address; to: Address | null }>;
  } = {},
): ReadOnlyChain {
  return {
    getChainId: async () => 8453,
    getBlockNumber: notSupported('getBlockNumber'),
    // Block hashes come from the logs (or a supplied table); timestamps default to 1,000,000 + n/5 (0.2 s blocks).
    getBlock: (async ({ blockNumber }: { blockNumber: bigint }) => {
      const known = options.blocks?.[blockNumber.toString()];
      if (known) return { number: blockNumber, hash: known.hash, timestamp: BigInt(known.timestamp) };
      const fromLog = logs.find((l) => l.blockNumber === blockNumber.toString());
      return { number: blockNumber, hash: fromLog?.blockHash ?? blockHash(blockNumber), timestamp: 1_000_000n + blockNumber / 5n };
    }) as never,
    getCode: notSupported('getCode'),
    readContract: notSupported('readContract'),
    getTransaction: (async ({ hash }: { hash: Hex }) => {
      const l = logs.find((x) => x.transactionHash === hash);
      if (!l) throw new Error(`fake chain: unknown transaction ${hash}`);
      const known = options.txs?.[hash];
      return { hash, blockNumber: BigInt(l.blockNumber), blockHash: l.blockHash, from: known?.from ?? getAddress(`0x${hash.slice(-40)}`), to: known ? known.to : getAddress(`0x${'ab'.repeat(20)}`) };
    }) as never,
    getTransactionReceipt: notSupported('getTransactionReceipt'),
    getLogs: (async (params: { address: Address; event: AbiEvent; args?: Record<string, unknown>; fromBlock: bigint; toBlock: bigint }) => {
      if (options.calls) options.calls.n++;
      if (options.maxRange !== undefined && params.toBlock - params.fromBlock + 1n > options.maxRange) {
        throw new Error(`exceed maximum block range: ${options.maxRange}`);
      }
      const wanted = encodeEventTopics({ abi: [params.event], eventName: params.event.name, args: params.args } as never) as (Hex | Hex[] | null)[];
      return logs
        .filter((l) => getAddress(l.address) === getAddress(params.address))
        .filter((l) => BigInt(l.blockNumber) >= params.fromBlock && BigInt(l.blockNumber) <= params.toBlock)
        .filter((l) => wanted.every((t, i) => t === null || t === undefined || (Array.isArray(t) ? t : [t]).some((x) => l.topics[i]?.toLowerCase() === (x as Hex).toLowerCase())))
        .map((l) => (options.tamper ? options.tamper(l) : l))
        .map((l) => ({ ...l, blockNumber: BigInt(l.blockNumber), removed: false }));
    }) as never,
  } as ReadOnlyChain;
}

/** The official provider: block hashes and timestamps, balanceOf, pool state and USD feed reads. */
export function fakeOfficial(options: {
  hash: (n: bigint) => Hex;
  balances: Record<string, bigint>;
  timestamp?: (n: bigint) => bigint;
  reads?: Record<string, (blockNumber: bigint) => unknown>;
  /** Account code by address; '0x' (a plain account) if absent. */
  code?: Record<string, Hex>;
  /** FeeEscrow `owed(recipient, currency)` by `recipient|currency` (checksummed); 0 if absent. */
  owed?: Record<string, bigint>;
}): ReadOnlyChain {
  return {
    getChainId: async () => 8453,
    getBlockNumber: notSupported('getBlockNumber'),
    getBlock: (async ({ blockNumber }: { blockNumber: bigint }) => ({
      number: blockNumber,
      hash: options.hash(blockNumber),
      timestamp: options.timestamp ? options.timestamp(blockNumber) : 1_000_000n + blockNumber / 5n,
    })) as never,
    getCode: (async ({ address }: { address: Address }) => options.code?.[getAddress(address)] ?? '0x') as never,
    readContract: (async ({ functionName, args, blockNumber }: { functionName: string; args?: [Address]; blockNumber: bigint }) => {
      if (functionName === 'balanceOf') return options.balances[getAddress(args![0])] ?? 0n;
      if (functionName === 'owed') {
        const [recipient, currency] = args as unknown as [Address, Address];
        return options.owed?.[`${getAddress(recipient)}|${getAddress(currency)}`] ?? 0n;
      }
      const read = options.reads?.[functionName];
      if (read) return read(blockNumber);
      if (functionName === 'getSlot0') return [2n ** 96n, 0, 0, 0];
      if (functionName === 'getLiquidity') return 10n ** 18n;
      throw new Error(`fake chain: readContract ${functionName} not supported`);
    }) as never,
    getTransaction: notSupported('getTransaction'),
    getTransactionReceipt: notSupported('getTransactionReceipt'),
    getLogs: notSupported('getLogs') as never,
  } as ReadOnlyChain;
}

export const blockHash = (n: bigint | number, salt = ''): Hex => keccak256(toHex(`block-${n}${salt}`));

// ---------- a small synthetic market

const addr = (n: number) => getAddress(`0x${n.toString(16).padStart(40, '0')}`);
export const PLAN: IndexPlan = {
  marketId: 'test-market',
  chainId: 8453,
  poolId: keccak256(toHex('test-pool')),
  launchBlock: 100n,
  token: addr(0x70),
  tokenIsCurrency0: false,
  quoteCurrency: addr(0),
  poolManager: addr(0x91),
  stateView: addr(0x94),
  hook: addr(0x92),
  feeEscrow: addr(0x93),
  tickSpacing: 200,
  initialSqrtPriceX96: 2n ** 96n,
  initialTick: 0,
  tokenDecimals: 18,
  quoteDecimals: 18,
  buyTaxRate: 1_000_000n,
  sellTaxRate: 1_000_000n,
  taxScale: 100_000_000n,
};
export const ALICE = addr(0xa1);
export const BOB = addr(0xb0);
export const RECIPIENT = addr(0xc0);
export const PROTOCOL = addr(0xc1);
export const ZERO = addr(0);

function encode(event: AbiEvent, args: Record<string, unknown>): { topics: Hex[]; data: Hex } {
  const topics = encodeEventTopics({ abi: [event], eventName: event.name, args } as never) as Hex[];
  const nonIndexed = event.inputs.filter((i) => !i.indexed);
  const data = encodeAbiParameters(nonIndexed, nonIndexed.map((i) => args[i.name!]));
  return { topics, data };
}

const hookEv = (name: string) => clankerV5HookEventsAbi.find((e) => e.name === name) as unknown as AbiEvent;
const escrowEv = (name: string) => clankerV5FeeEscrowEventsAbi.find((e) => e.name === name) as unknown as AbiEvent;

export class LogBuilder {
  readonly logs: RawLog[] = [];
  private index = new Map<number, number>();

  private push(block: number, tx: string, address: Address, event: AbiEvent, args: Record<string, unknown>): this {
    const li = this.index.get(block) ?? 0;
    this.index.set(block, li + 1);
    this.logs.push({ blockNumber: String(block), logIndex: li, blockHash: blockHash(block), transactionHash: keccak256(toHex(tx)), transactionIndex: 0, address, ...encode(event, args) });
    return this;
  }
  swap(block: number, tx: string, amount0: bigint, amount1: bigint) {
    return this.push(block, tx, PLAN.poolManager, swapEvent as AbiEvent, { id: PLAN.poolId, sender: ALICE, amount0, amount1, sqrtPriceX96: 2n ** 96n, liquidity: 10n ** 18n, tick: 0, fee: 0 });
  }
  trade(block: number, tx: string, fee: bigint) {
    return this.push(block, tx, PLAN.hook, hookEv('Trade'), { poolId: PLAN.poolId, executor: ALICE, referrer: ZERO, quoteCurrency: PLAN.quoteCurrency, quoteFeeAmount: fee, comment: toHex(0, { size: 32 }) });
  }
  credits(block: number, tx: string, protocol: bigint, creator: bigint) {
    this.push(block, tx, PLAN.hook, hookEv('ProtocolFeeCredited'), { poolId: PLAN.poolId, recipient: PROTOCOL, currency: PLAN.quoteCurrency, amount: protocol });
    this.push(block, tx, PLAN.hook, hookEv('CreatorTaxCredited'), { poolId: PLAN.poolId, recipient: RECIPIENT, currency: PLAN.quoteCurrency, amount: creator });
    return this.push(block, tx, PLAN.feeEscrow, escrowEv('Credited'), { recipient: RECIPIENT, currency: PLAN.quoteCurrency, amount: creator });
  }
  transfer(block: number, tx: string, from: Address, to: Address, value: bigint) {
    return this.push(block, tx, PLAN.token, transferEvent as AbiEvent, { from, to, value });
  }
  liquidity(block: number, tx: string) {
    return this.push(block, tx, PLAN.poolManager, modifyLiquidityEvent as AbiEvent, { id: PLAN.poolId, sender: ALICE, tickLower: -200, tickUpper: 200, liquidityDelta: 10n ** 18n, salt: toHex(0, { size: 32 }) });
  }
  claim(block: number, tx: string, amount: bigint) {
    return this.push(block, tx, PLAN.feeEscrow, escrowEv('Claimed'), { recipient: RECIPIENT, currency: PLAN.quoteCurrency, destination: RECIPIENT, amount });
  }
}

export const SUPPLY = 1_000n;

/** Launch, two buys (one with two swaps in a single transaction), one sell, one fee claim. */
export function syntheticMarket(): LogBuilder {
  return new LogBuilder()
    .liquidity(100, 'launch')
    .transfer(100, 'launch', ZERO, PLAN.poolManager, SUPPLY)
    // buy: pays 198 net, tax 2 → gross 200; receives 50 tokens
    .swap(105, 'buy-a', -198n, 50n)
    .trade(105, 'buy-a', 2n)
    .credits(105, 'buy-a', 1n, 1n)
    .transfer(105, 'buy-a', PLAN.poolManager, ALICE, 50n)
    // sell: receives 100 gross including tax 2 → net 98; pays 20 tokens
    .swap(110, 'sell-b', 100n, -20n)
    .trade(110, 'sell-b', 2n)
    .credits(110, 'sell-b', 1n, 1n)
    .transfer(110, 'sell-b', ALICE, PLAN.poolManager, 20n)
    // one transaction, two swaps (router): paired in log order
    .swap(120, 'router-c', -99n, 10n)
    .trade(120, 'router-c', 1n)
    .swap(120, 'router-c', -297n, 30n)
    .trade(120, 'router-c', 3n)
    .credits(120, 'router-c', 2n, 2n)
    .transfer(120, 'router-c', PLAN.poolManager, BOB, 40n)
    .claim(125, 'claim', 4n);
}

export const TARGET = { number: 130n, hash: blockHash(130) };
export const BALANCES: Record<string, bigint> = { [PLAN.poolManager]: SUPPLY - 50n + 20n - 40n, [ALICE]: 30n, [BOB]: 40n };
