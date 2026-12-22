import { getAddress, type Address } from 'viem';
import type { ReadOnlyChain } from '../chain/readOnlyChain.js';
import { MavrenError } from '../util/errors.js';
import { feedProxyAbi } from '../protocols/chainlink/abis.js';
import { stateViewAbi } from '../protocols/uniswap-v4/abis.js';
import type { Db } from '../store/db.js';
import type { IndexPlan, UsdFeed } from './plan.js';

/**
 * Checks made against the official RPC at the end of a sync, stored in the database so `metrics` and
 * `stats` can report them offline.
 */

export interface OnlineChecks {
  block: string;
  /** Timestamp of the target block on the official RPC; it must equal the stored one (read from the history provider). */
  blockTime: { timestamp: string; stored: string | null; matches: boolean };
  /** The pool's state onchain must equal the state after the last stored swap. */
  poolState: { onchain: { sqrtPriceX96: string; tick: number; liquidity: string }; fromHistory: { sqrtPriceX96: string; tick: number; liquidity: string }; matches: boolean };
  /** The feed's latestRoundData at the target must equal the last stored AnswerUpdated event. */
  usdFeed?: { aggregatorAtLaunch: string; aggregatorAtTarget: string; description: string; decimals: number; onchain: { answer: string; updatedAt: string }; fromHistory: { answer: string; updatedAt: string } | null; matches: boolean };
}

export function stateFromHistory(db: Db, plan: IndexPlan, toBlock: number): { sqrtPriceX96: bigint; tick: number; liquidity: bigint } {
  const last = db
    .prepare("SELECT args FROM logs WHERE stream = 'pm:Swap' AND block_number <= ? ORDER BY block_number DESC, log_index DESC LIMIT 1")
    .get(toBlock) as { args: string } | undefined;
  if (!last) return { sqrtPriceX96: plan.initialSqrtPriceX96, tick: plan.initialTick, liquidity: 0n };
  const a = JSON.parse(last.args) as { sqrtPriceX96: string; tick: number; liquidity: string };
  return { sqrtPriceX96: BigInt(a.sqrtPriceX96), tick: Number(a.tick), liquidity: BigInt(a.liquidity) };
}

/**
 * The ETH/USD proxy on Base (a Chainlink SVR "shared" feed) shows a new round some seconds after the aggregator
 * emits it: measured 31 s on 2026-12-22 (round 26179, event block 73663740, first shown by the proxy 155 blocks later).
 * A stored round younger than this at the checked block may therefore not be visible through the proxy yet.
 * Allowance: 4 × the measured delay.
 */
export const USD_PROXY_DELAY_ALLOWANCE_SECONDS = 120n;

/**
 * Whether the proxy's latestRoundData at the target is consistent with the stored history: it equals the latest
 * stored round, or an earlier stored round when every newer stored round was published less than the allowance
 * before the target (so the proxy may not show it yet).
 */
export function usdAnswerConsistent(db: Db, toBlock: number, targetTimestamp: bigint, onchain: { answer: bigint; updatedAt: bigint }): { matches: boolean; pendingRounds: number } {
  const rows = (db
    .prepare("SELECT args FROM logs WHERE stream = 'usd:AnswerUpdated' AND block_number <= ? ORDER BY block_number DESC, log_index DESC LIMIT 20")
    .all(toBlock) as { args: string }[]).map((r) => JSON.parse(r.args) as { current: string; updatedAt: string });
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (BigInt(r.current) === onchain.answer && BigInt(r.updatedAt) === onchain.updatedAt) {
      const newer = rows.slice(0, i);
      return { matches: newer.every((n) => targetTimestamp - BigInt(n.updatedAt) < USD_PROXY_DELAY_ALLOWANCE_SECONDS), pendingRounds: newer.length };
    }
  }
  return { matches: false, pendingRounds: 0 };
}

export function lastUsdAnswer(db: Db, toBlock: number): { answer: bigint; updatedAt: bigint; block: number } | null {
  const row = db
    .prepare("SELECT block_number, args FROM logs WHERE stream = 'usd:AnswerUpdated' AND block_number <= ? ORDER BY block_number DESC, log_index DESC LIMIT 1")
    .get(toBlock) as { block_number: number; args: string } | undefined;
  if (!row) return null;
  const a = JSON.parse(row.args) as { current: string; updatedAt: string };
  return { answer: BigInt(a.current), updatedAt: BigInt(a.updatedAt), block: row.block_number };
}

export async function runOnlineChecks(db: Db, official: ReadOnlyChain, plan: IndexPlan, target: bigint): Promise<OnlineChecks> {
  const targetBlock = await official.getBlock({ blockNumber: target });
  const stored = db.prepare('SELECT timestamp FROM blocks WHERE block_number = ?').get(Number(target)) as { timestamp: number } | undefined;

  const [sqrtPriceX96, tick] = (await official.readContract({ address: plan.stateView, abi: stateViewAbi, functionName: 'getSlot0', args: [plan.poolId], blockNumber: target })) as readonly [bigint, number, number, number];
  const liquidity = (await official.readContract({ address: plan.stateView, abi: stateViewAbi, functionName: 'getLiquidity', args: [plan.poolId], blockNumber: target })) as bigint;
  const hist = stateFromHistory(db, plan, Number(target));

  const result: OnlineChecks = {
    block: target.toString(),
    blockTime: {
      timestamp: targetBlock.timestamp.toString(),
      stored: stored ? String(stored.timestamp) : null,
      matches: stored !== undefined && BigInt(stored.timestamp) === targetBlock.timestamp,
    },
    poolState: {
      onchain: { sqrtPriceX96: sqrtPriceX96.toString(), tick: Number(tick), liquidity: liquidity.toString() },
      fromHistory: { sqrtPriceX96: hist.sqrtPriceX96.toString(), tick: hist.tick, liquidity: hist.liquidity.toString() },
      matches: sqrtPriceX96 === hist.sqrtPriceX96 && Number(tick) === hist.tick && liquidity === hist.liquidity,
    },
  };

  if (plan.usdFeed) {
    const f = plan.usdFeed;
    const read = (functionName: 'aggregator' | 'description' | 'decimals' | 'latestRoundData', blockNumber: bigint) =>
      official.readContract({ address: f.proxy, abi: feedProxyAbi, functionName, blockNumber });
    const aggregatorAtLaunch = (await read('aggregator', plan.launchBlock)) as string;
    const aggregatorAtTarget = (await read('aggregator', target)) as string;
    const description = (await read('description', target)) as string;
    const decimals = Number(await read('decimals', target));
    const [, answer, , updatedAt] = (await read('latestRoundData', target)) as readonly [bigint, bigint, bigint, bigint, bigint];
    const last = lastUsdAnswer(db, Number(target));
    result.usdFeed = {
      aggregatorAtLaunch,
      aggregatorAtTarget,
      description,
      decimals,
      onchain: { answer: answer.toString(), updatedAt: updatedAt.toString() },
      fromHistory: last ? { answer: last.answer.toString(), updatedAt: last.updatedAt.toString() } : null,
      matches:
        aggregatorAtLaunch.toLowerCase() === f.aggregator.toLowerCase() &&
        aggregatorAtTarget.toLowerCase() === f.aggregator.toLowerCase() &&
        description === f.description &&
        decimals === f.decimals &&
        last !== null &&
        usdAnswerConsistent(db, Number(target), targetBlock.timestamp, { answer, updatedAt }).matches,
    };
  }
  return result;
}

/**
 * Resolves a configured USD feed at a block: the aggregator behind the proxy (whose AnswerUpdated events are
 * indexed), its decimals, and its description, which must equal the configured one (fail closed).
 */
export async function resolveUsdFeed(
  official: ReadOnlyChain,
  config: { proxy: Address; description: string; heartbeatSeconds: number },
  blockNumber: bigint,
): Promise<UsdFeed> {
  const read = (functionName: 'aggregator' | 'decimals' | 'description') => official.readContract({ address: config.proxy, abi: feedProxyAbi, functionName, blockNumber });
  const aggregator = getAddress((await read('aggregator')) as string);
  const decimals = Number(await read('decimals'));
  const description = (await read('description')) as string;
  if (description !== config.description) {
    throw new MavrenError('CONFIG_INVALID', `USD feed ${config.proxy} describes itself as "${description}", expected "${config.description}"`);
  }
  return { proxy: config.proxy, aggregator, decimals, description, heartbeatSeconds: config.heartbeatSeconds };
}
