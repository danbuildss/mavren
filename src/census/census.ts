import { decodeEventLog, getAddress, type AbiEvent, type Address, type Hex } from 'viem';
import type { ReadOnlyChain } from '../chain/readOnlyChain.js';
import type { IndexPlan } from '../indexer/plan.js';
import { initializeEvent, swapEvent } from '../protocols/uniswap-v4/abis.js';
import { getMeta, setMeta, transaction, type Db } from '../store/db.js';
import { MavrenError } from '../util/errors.js';

/**
 * Second-pool census (M9, D-028; method: docs/methodology/weekly-review.md).
 *
 * Read-only scan of public logs on the market's Uniswap V4 PoolManager:
 * - every `Initialize` with native ETH as currency0 whose hook is this market's Clanker hook is a **launch pool**;
 * - every other pool initialised later for one of those tokens is a **second pool**;
 * - `Swap` events are stored for **tracked** pools: second pools with a static fee of at most 1%, and the launch
 *   pools of their tokens. A router would not choose a pool with a higher fee.
 *
 * The scan starts at a configured block (config/weekly.json; the free history provider keeps only about the last
 * 310 days of logs, so the hook's deployment in 2025 is out of reach) and moves forward in chunks to the market's
 * synced block, so the census never runs ahead of the market's history. Coverage starts at that block: a pool
 * created earlier is not in the census, and the review says from which block it covers.
 * Each chunk is stored with its cursor in one transaction: an interrupted scan resumes where it stopped.
 */

export const CENSUS_METHODOLOGY = 'census/1';
export const MAX_TRACKED_FEE = 10_000; // 1% in Uniswap pips
const DYNAMIC_FEE_FLAG = 0x800000;
const IDS_PER_REQUEST = 40;
const ZERO = '0x0000000000000000000000000000000000000000';

export interface CensusResult {
  fromBlock: number;
  toBlock: number;
  newLaunchPools: number;
  newSecondPools: number;
  newSwaps: number;
  tracked: number;
}

/** Tracked pool ids: second pools with a static fee of at most 1%, plus their tokens' launch pools. */
export function trackedPools(db: Db): string[] {
  const rows = db
    .prepare(
      `SELECT pool_id FROM census_pools WHERE kind = 'second' AND fee <= ? AND (fee & ?) = 0
       UNION SELECT l.pool_id FROM census_pools l JOIN census_pools s ON s.token = l.token
       WHERE l.kind = 'launch' AND s.kind = 'second' AND s.fee <= ? AND (s.fee & ?) = 0
       ORDER BY pool_id`,
    )
    .all(MAX_TRACKED_FEE, DYNAMIC_FEE_FLAG, MAX_TRACKED_FEE, DYNAMIC_FEE_FLAG) as { pool_id: string }[];
  return rows.map((r) => r.pool_id);
}

const abs = (x: bigint) => (x < 0n ? -x : x);
const isTrackedFee = (fee: number) => fee <= MAX_TRACKED_FEE && (fee & DYNAMIC_FEE_FLAG) === 0;

/** One getLogs call, halving the range on provider errors down to one block (as `sync` does). */
async function logsIn(chain: ReadOnlyChain, params: { address: Address; event: AbiEvent; args: Record<string, unknown> }, from: bigint, to: bigint): Promise<Record<string, unknown>[]> {
  try {
    return (await chain.getLogs({ ...params, fromBlock: from, toBlock: to } as never)) as unknown as Record<string, unknown>[];
  } catch (cause) {
    if (to > from) {
      const mid = (from + to) / 2n;
      return [...(await logsIn(chain, params, from, mid)), ...(await logsIn(chain, params, mid + 1n, to))];
    }
    throw new MavrenError('RPC_ERROR', `census: the history provider failed at block ${from}: ${(cause as Error).message}`, { cause });
  }
}

/** Validates a log and decodes it ourselves (strict), as `sync` does: a provider's own decoding is not trusted. */
function checkLog(l: Record<string, unknown>, event: AbiEvent, poolManager: Address, from: bigint, to: bigint): { block: number; logIndex: number; args: Record<string, unknown> } {
  const block = l.blockNumber as bigint | null;
  const logIndex = l.logIndex as number | null;
  if (l.removed) throw new MavrenError('SYNC_ERROR', 'census: provider returned a removed log');
  if (block === null || logIndex === null) throw new MavrenError('SYNC_ERROR', 'census: provider returned a pending log');
  if (block < from || block > to) throw new MavrenError('SYNC_ERROR', `census: log at block ${block} is outside the requested range ${from}–${to}`);
  if (getAddress(l.address as string) !== poolManager) throw new MavrenError('SYNC_ERROR', `census: log from unexpected contract ${String(l.address)}`);
  let args: Record<string, unknown>;
  try {
    ({ args } = decodeEventLog({ abi: [event], topics: l.topics as [Hex, ...Hex[]], data: l.data as Hex, strict: true }) as unknown as { args: Record<string, unknown> });
  } catch (cause) {
    throw new MavrenError('SYNC_ERROR', `census: log at block ${block} is not a valid ${event.name} event`, { cause });
  }
  return { block: Number(block), logIndex, args };
}

/**
 * Brings the census up to the market's synced block. `chain` must serve eth_getLogs (the history provider);
 * `fromBlock` applies to the first run only; later runs continue after the last scanned block.
 */
export async function updateCensus(
  db: Db,
  chain: ReadOnlyChain,
  plan: IndexPlan,
  options: { fromBlock: bigint; chunkSize?: bigint; log?: (m: string) => void },
): Promise<CensusResult> {
  const log = options.log ?? (() => {});
  const chunk = options.chunkSize ?? 50_000n;
  const synced = getMeta(db, 'synced_block');
  if (synced === undefined) throw new MavrenError('USAGE', 'no history yet: run mavren sync first');
  const target = BigInt(synced);
  const pm = getAddress(plan.poolManager);
  const hook = getAddress(plan.hook).toLowerCase();

  let start = getMeta(db, 'census_start_block');
  if (start === undefined) {
    start = options.fromBlock.toString();
    setMeta(db, 'census_start_block', start);
  }
  const scanned = getMeta(db, 'census_scanned_block');
  let from = scanned === undefined ? BigInt(start) : BigInt(scanned) + 1n;
  const first = from;
  const result: CensusResult = { fromBlock: Number(first), toBlock: Number(target), newLaunchPools: 0, newSecondPools: 0, newSwaps: 0, tracked: 0 };
  if (from > target) {
    result.tracked = trackedPools(db).length;
    return result;
  }
  log(`census: blocks ${from}–${target}`);
  const launchOf = db.prepare("SELECT 1 FROM census_pools WHERE kind = 'launch' AND token = ?");
  const insertPool = db.prepare('INSERT OR IGNORE INTO census_pools (pool_id, token, fee, tick_spacing, hooks, block_number, kind) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const insertSwap = db.prepare('INSERT OR IGNORE INTO census_swaps (pool_id, block_number, log_index, eth_abs, liquidity, sqrt_price_x96) VALUES (?, ?, ?, ?, ?, ?)');

  while (from <= target) {
    const to = from + chunk - 1n < target ? from + chunk - 1n : target;
    const inits = await logsIn(chain, { address: pm, event: initializeEvent as AbiEvent, args: { currency0: ZERO } }, from, to);
    const pools: [string, string, number, number, string, number, 'launch' | 'second'][] = [];
    const launched = new Set<string>();
    const sorted = inits.map((l) => checkLog(l, initializeEvent as AbiEvent, pm, from, to)).sort((a, b) => a.block - b.block || a.logIndex - b.logIndex);
    for (const { args, block } of sorted) {
      const a = args as { id: Hex; currency0: Address; currency1: Address; fee: number; tickSpacing: number; hooks: Address };
      if (getAddress(a.currency0) !== ZERO) throw new MavrenError('SYNC_ERROR', 'census: provider returned a pool whose currency0 is not ETH');
      const token = getAddress(a.currency1).toLowerCase();
      const hooks = getAddress(a.hooks).toLowerCase();
      if (hooks === hook) {
        pools.push([a.id.toLowerCase(), token, Number(a.fee), Number(a.tickSpacing), hooks, block, 'launch']);
        launched.add(token);
      } else if (launched.has(token) || launchOf.get(token)) {
        pools.push([a.id.toLowerCase(), token, Number(a.fee), Number(a.tickSpacing), hooks, block, 'second']);
      }
    }
    // Pools found in this chunk are tracked from this chunk on, so a second pool created here has its swaps here too.
    const tracked = new Set(trackedPools(db));
    const launchIdOf = (token: string) =>
      pools.find((p) => p[6] === 'launch' && p[1] === token)?.[0] ?? (db.prepare("SELECT pool_id FROM census_pools WHERE kind = 'launch' AND token = ?").get(token) as { pool_id: string } | undefined)?.pool_id;
    for (const p of pools) {
      if (p[6] !== 'second' || !isTrackedFee(p[2])) continue;
      tracked.add(p[0]);
      const l = launchIdOf(p[1]);
      if (l) tracked.add(l);
    }
    const ids = [...tracked].sort();
    const swaps: [string, number, number, string, string, string][] = [];
    for (let i = 0; i < ids.length; i += IDS_PER_REQUEST) {
      const batch = ids.slice(i, i + IDS_PER_REQUEST);
      const logs = await logsIn(chain, { address: pm, event: swapEvent as AbiEvent, args: { id: batch } }, from, to);
      for (const l of logs) {
        const { block, logIndex, args } = checkLog(l, swapEvent as AbiEvent, pm, from, to);
        const a = args as { id: Hex; amount0: bigint; sqrtPriceX96: bigint; liquidity: bigint };
        const id = a.id.toLowerCase();
        if (!tracked.has(id)) throw new MavrenError('SYNC_ERROR', `census: provider returned a swap for an untracked pool ${id}`);
        swaps.push([id, block, logIndex, abs(a.amount0).toString(), a.liquidity.toString(), a.sqrtPriceX96.toString()]);
      }
    }
    transaction(db, () => {
      for (const p of pools) {
        const r = insertPool.run(...p);
        if (Number(r.changes) > 0) p[6] === 'launch' ? result.newLaunchPools++ : result.newSecondPools++;
      }
      for (const s of swaps) result.newSwaps += Number(insertSwap.run(...s).changes);
      setMeta(db, 'census_scanned_block', to.toString());
    });
    from = to + 1n;
  }
  result.tracked = trackedPools(db).length;
  log(`census: ${result.newLaunchPools} new launch pool(s), ${result.newSecondPools} new second pool(s), ${result.newSwaps} swap(s); ${result.tracked} pools tracked`);
  return result;
}
