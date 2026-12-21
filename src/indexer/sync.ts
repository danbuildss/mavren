import { decodeEventLog, getAddress, type Address, type Hex } from 'viem';
import type { ReadOnlyChain } from '../chain/readOnlyChain.js';
import { balanceOfAbi } from '../protocols/uniswap-v4/abis.js';
import { getMeta, setMeta, transaction, type Db } from '../store/db.js';
import { MavrenError } from '../util/errors.js';
import { classifyHolders, fetchTradeSenders } from './enrich.js';
import { clankerV5FeeEscrowAbi } from '../protocols/clanker-v5/abis.js';
import { runOnlineChecks } from './onlineChecks.js';
import { baseStreams, escrowStreams, planToJson, type IndexPlan, type StreamDef } from './plan.js';
import { rebuildTrades } from './trades.js';

export const DEFAULT_CHUNK = 50_000n;
/** How far back to re-download when a stored checkpoint no longer matches the chain. */
export const REORG_DEPTH = 1_000n;

export interface SyncOptions {
  db: Db;
  /** Provider used for log history (eth_getLogs). */
  history: ReadOnlyChain;
  /** Official provider: block hashes, checkpoint checks and balance spot checks. */
  official: ReadOnlyChain;
  plan: IndexPlan;
  /** The block to sync to. Must be finalized on the official provider. */
  target: { number: bigint; hash: Hex };
  /** Token total supply at the target block, for the balance check. */
  totalSupply: bigint;
  chunkSize?: bigint;
  /** How many top holders to check against balanceOf on the official provider. */
  holderSpotChecks?: number;
  log?: (message: string) => void;
  /** Testing only: stop after this many chunks, as if the process had been killed. */
  stopAfterChunks?: number;
}

export interface SyncResult {
  syncedTo: bigint;
  newLogs: number;
  streams: number;
  rolledBackTo: bigint | null;
  interrupted: boolean;
  holderCheck: HolderCheck;
}

export interface HolderCheck {
  block: string;
  checked: number;
  mismatches: { holder: Address; computed: string; onchain: string }[];
}

class Interrupted extends Error {}

export async function sync(options: SyncOptions): Promise<SyncResult> {
  const { db, plan, target } = options;
  const log = options.log ?? (() => {});
  const chunkSize = options.chunkSize ?? DEFAULT_CHUNK;
  let chunksLeft = options.stopAfterChunks ?? Infinity;

  bindDbToMarket(db, plan);

  const syncedBefore = getMeta(db, 'synced_block');
  if (syncedBefore !== undefined && BigInt(syncedBefore) > target.number) {
    throw new MavrenError('USAGE', `database is already synced to block ${syncedBefore}, past the requested block ${target.number}`);
  }

  const rolledBackTo = await checkReorg(db, options.official, log);

  let newLogs = 0;
  const syncStreams = async (streams: StreamDef[]) => {
    for (const stream of streams) {
      ensureCursor(db, stream);
      newLogs += await syncStream(db, options.history, stream, target.number, chunkSize, log, () => {
        if (chunksLeft-- <= 0) throw new Interrupted();
      });
    }
  };

  try {
    await syncStreams(baseStreams(plan));
    // Escrow streams for every creator-tax recipient seen in the pool's history (recipients can change over time).
    await syncStreams(creatorRecipients(db).flatMap((r) => escrowStreams(plan, r)));
  } catch (err) {
    if (err instanceof Interrupted) {
      log('stopped early (test interruption); progress so far is saved');
      return { syncedTo: minSyncedTo(db), newLogs, streams: countStreams(db), rolledBackTo, interrupted: true, holderCheck: emptyHolderCheck(target.number) };
    }
    throw err;
  }

  await fetchBlockTimestamps(db, options.history, target, log);

  const inconsistent = db
    .prepare('SELECT block_number FROM logs GROUP BY block_number HAVING COUNT(DISTINCT block_hash) > 1 LIMIT 1')
    .get() as { block_number: number } | undefined;
  if (inconsistent) {
    throw new MavrenError('SYNC_ERROR', `logs for block ${inconsistent.block_number} carry different block hashes; the history provider is inconsistent`);
  }

  transaction(db, () => {
    rebuildTrades(db, plan);
    db.prepare('INSERT OR REPLACE INTO checkpoints (block_number, block_hash, recorded_at) VALUES (?, ?, ?)').run(
      Number(target.number),
      target.hash,
      new Date().toISOString(),
    );
    setMeta(db, 'synced_block', target.number.toString());
    setMeta(db, 'synced_block_hash', target.hash);
    setMeta(db, 'total_supply', options.totalSupply.toString());
    setMeta(db, 'plan', planToJson(plan));
  });

  await fetchTradeSenders(db, options.history, log);
  await classifyHolders(db, options.official, target.number, log);

  const holderCheck = await checkTopHolders(db, options.official, plan.token, target.number, options.holderSpotChecks ?? 10);
  setMeta(db, 'holder_check', JSON.stringify(holderCheck));
  setMeta(db, 'online_checks', JSON.stringify(await runOnlineChecks(db, options.official, plan, target.number)));
  setMeta(db, 'escrow_owed', JSON.stringify(await readEscrowOwed(db, options.official, plan, target.number)));

  return { syncedTo: target.number, newLogs, streams: countStreams(db), rolledBackTo, interrupted: false, holderCheck };
}

/** A database holds one market. Refuse to mix markets or pools. */
function bindDbToMarket(db: Db, plan: IndexPlan): void {
  const expected = { market_id: plan.marketId, chain_id: String(plan.chainId), pool_id: plan.poolId, token: plan.token };
  for (const [key, value] of Object.entries(expected)) {
    const stored = getMeta(db, key);
    if (stored === undefined) setMeta(db, key, value);
    else if (stored !== value) throw new MavrenError('STORE_ERROR', `database belongs to ${key}=${stored}, not ${value}; use another --db file`);
  }
}

function ensureCursor(db: Db, stream: StreamDef): void {
  const row = db.prepare('SELECT address, event, from_block FROM cursors WHERE stream = ?').get(stream.id) as
    | { address: string; event: string; from_block: number }
    | undefined;
  if (!row) {
    db.prepare('INSERT INTO cursors (stream, address, event, from_block, synced_to) VALUES (?, ?, ?, ?, ?)').run(
      stream.id,
      stream.address,
      stream.event.name,
      Number(stream.fromBlock),
      Number(stream.fromBlock - 1n),
    );
  } else if (row.address !== stream.address || row.from_block !== Number(stream.fromBlock)) {
    throw new MavrenError('STORE_ERROR', `stream ${stream.id} was created with different settings; delete the database and sync again`);
  }
}

async function syncStream(
  db: Db,
  chain: ReadOnlyChain,
  stream: StreamDef,
  target: bigint,
  chunkSize: bigint,
  log: (m: string) => void,
  tick: () => void,
): Promise<number> {
  const { synced_to } = db.prepare('SELECT synced_to FROM cursors WHERE stream = ?').get(stream.id) as { synced_to: number };
  let from = BigInt(synced_to) + 1n;
  if (from > target) return 0;
  log(`${stream.id}: blocks ${from}–${target}`);
  let size = chunkSize;
  let added = 0;
  const insert = db.prepare(
    'INSERT INTO logs (block_number, log_index, block_hash, tx_hash, tx_index, address, stream, event, topics, data, args) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  const advance = db.prepare('UPDATE cursors SET synced_to = ? WHERE stream = ?');

  while (from <= target) {
    const to = from + size - 1n < target ? from + size - 1n : target;
    let logs: Awaited<ReturnType<ReadOnlyChain['getLogs']>>;
    try {
      logs = await chain.getLogs({ address: stream.address, event: stream.event, args: stream.args, fromBlock: from, toBlock: to } as never);
    } catch (cause) {
      // Providers limit block ranges and result sizes. Halve the range and try again, down to one block.
      if (size > 1n) {
        size = size / 2n;
        continue;
      }
      throw new MavrenError('RPC_ERROR', `history provider failed for ${stream.id} at block ${from}: ${(cause as Error).message}`, { cause });
    }
    tick();
    const rows = logs.map((l) => toRow(l, stream, from, to));
    transaction(db, () => {
      for (const r of rows) insert.run(...r);
      advance.run(Number(to), stream.id);
    });
    added += rows.length;
    from = to + 1n;
    size = chunkSize;
  }
  return added;
}

type Row = [number, number, string, string, number, string, string, string, string, string, string];

/** Validates one log and converts it to a database row. Anything unexpected stops the sync (fail closed). */
function toRow(l: Record<string, unknown>, stream: StreamDef, from: bigint, to: bigint): Row {
  const blockNumber = l.blockNumber as bigint | null;
  const logIndex = l.logIndex as number | null;
  if (l.removed) throw new MavrenError('SYNC_ERROR', `${stream.id}: provider returned a removed log`);
  if (blockNumber === null || logIndex === null || !l.blockHash || !l.transactionHash) {
    throw new MavrenError('SYNC_ERROR', `${stream.id}: provider returned a pending log`);
  }
  if (blockNumber < from || blockNumber > to) {
    throw new MavrenError('SYNC_ERROR', `${stream.id}: log at block ${blockNumber} is outside the requested range ${from}–${to}`);
  }
  if (getAddress(l.address as string) !== stream.address) {
    throw new MavrenError('SYNC_ERROR', `${stream.id}: log from unexpected contract ${String(l.address)}`);
  }
  const topics = l.topics as [Hex, ...Hex[]];
  const data = l.data as Hex;
  let args: unknown;
  try {
    ({ args } = decodeEventLog({ abi: [stream.event], topics, data, strict: true }));
  } catch (cause) {
    throw new MavrenError('SYNC_ERROR', `${stream.id}: cannot decode log ${String(l.transactionHash)}:${logIndex}`, { cause });
  }
  if (stream.args) {
    for (const [key, value] of Object.entries(stream.args)) {
      const got = (args as Record<string, unknown>)[key];
      if (String(got).toLowerCase() !== String(value).toLowerCase()) {
        throw new MavrenError('SYNC_ERROR', `${stream.id}: provider returned a log that does not match the filter (${key}=${String(got)})`);
      }
    }
  }
  return [
    Number(blockNumber),
    logIndex,
    l.blockHash as string,
    l.transactionHash as string,
    l.transactionIndex as number,
    stream.address,
    stream.id,
    stream.event.name,
    JSON.stringify(topics),
    data,
    JSON.stringify(args, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v)),
  ];
}

/**
 * Compares stored checkpoints with the official chain, newest first. If the newest no longer matches,
 * everything after the newest matching checkpoint (minus a safety margin) is deleted and downloaded again.
 * Mavren syncs only to finalized blocks, so this should never trigger; it exists as a guard.
 */
async function checkReorg(db: Db, official: ReadOnlyChain, log: (m: string) => void): Promise<bigint | null> {
  const checkpoints = db.prepare('SELECT block_number, block_hash FROM checkpoints ORDER BY block_number DESC').all() as {
    block_number: number;
    block_hash: string;
  }[];
  if (checkpoints.length === 0) return null;
  let safe: bigint | null = null;
  for (const [i, cp] of checkpoints.entries()) {
    const block = await official.getBlock({ blockNumber: BigInt(cp.block_number) });
    if (block.hash === cp.block_hash) {
      if (i === 0) return null;
      safe = BigInt(cp.block_number);
      break;
    }
  }
  const rollbackTo = safe === null ? -1n : safe - REORG_DEPTH;
  log(`chain reorganisation detected: re-downloading everything after block ${rollbackTo < 0n ? 'launch' : rollbackTo}`);
  transaction(db, () => {
    const keep = Number(rollbackTo);
    db.prepare('DELETE FROM logs WHERE block_number > ?').run(keep);
    db.prepare('DELETE FROM checkpoints WHERE block_number > ?').run(keep);
    db.prepare('DELETE FROM blocks WHERE block_number > ?').run(keep);
    db.prepare('DELETE FROM txs WHERE block_number > ?').run(keep);
    db.prepare('DELETE FROM accounts').run();
    db.prepare('UPDATE cursors SET synced_to = MAX(from_block - 1, MIN(synced_to, ?))').run(keep);
    db.prepare('DELETE FROM meta WHERE key IN (?, ?)').run('synced_block', 'synced_block_hash');
  });
  return rollbackTo;
}

/**
 * Timestamps for every block that holds a swap, transfer or liquidity change. Base's block interval is not
 * fixed (it is about 0.2 s, with small variations), so timestamps are read, never computed from block numbers.
 * Each block's hash must equal the hash its logs carry. Saved in batches, so an interruption loses little.
 */
async function fetchBlockTimestamps(db: Db, chain: ReadOnlyChain, target: { number: bigint; hash: Hex }, log: (m: string) => void): Promise<void> {
  const missing = db
    .prepare(
      `SELECT DISTINCT l.block_number AS b, l.block_hash AS h FROM logs l LEFT JOIN blocks k ON k.block_number = l.block_number
       WHERE k.block_number IS NULL AND l.block_number <= ? AND (l.stream IN ('pm:Swap', 'token:Transfer', 'pm:ModifyLiquidity') OR l.stream LIKE 'escrow:%')
       ORDER BY l.block_number`,
    )
    .all(Number(target.number)) as { b: number; h: string }[];
  if (missing.length > 0) log(`block timestamps: ${missing.length} block(s)`);
  const insert = db.prepare('INSERT INTO blocks (block_number, block_hash, timestamp) VALUES (?, ?, ?)');
  for (let i = 0; i < missing.length; i += 100) {
    const batch = missing.slice(i, i + 100);
    // Concurrent within a batch; the chain adapter still spaces the requests.
    const rows = await Promise.all(
      batch.map(async ({ b, h }): Promise<[number, string, number]> => {
        const block = await chain.getBlock({ blockNumber: BigInt(b) });
        if (block.hash !== h) throw new MavrenError('SYNC_ERROR', `block ${b} has hash ${block.hash} but its logs carry ${h}`);
        return [b, h, Number(block.timestamp)];
      }),
    );
    transaction(db, () => {
      for (const r of rows) insert.run(...r);
    });
  }
  const t = Number(target.number);
  if (!db.prepare('SELECT 1 FROM blocks WHERE block_number = ?').get(t)) {
    const block = await chain.getBlock({ blockNumber: target.number });
    if (block.hash !== target.hash) throw new MavrenError('SYNC_ERROR', `history provider has a different block ${t} (hash ${block.hash}, expected ${target.hash})`);
    insert.run(t, target.hash, Number(block.timestamp));
  }
}

/**
 * The fee escrow's claimable balance (`owed`) at the target, for every creator-tax recipient and every currency
 * seen in its escrow events (always including the pool's quote currency). M4 reconciles its ledger against it.
 */
export interface EscrowOwed {
  block: string;
  balances: { recipient: string; currency: string; owed: string }[];
}

async function readEscrowOwed(db: Db, official: ReadOnlyChain, plan: IndexPlan, target: bigint): Promise<EscrowOwed> {
  const balances: EscrowOwed['balances'] = [];
  for (const recipient of creatorRecipients(db)) {
    const seen = db
      .prepare("SELECT DISTINCT json_extract(args, '$.currency') AS c FROM logs WHERE stream IN (?, ?)")
      .all(`escrow:Credited:${recipient}`, `escrow:Claimed:${recipient}`) as { c: string }[];
    const currencies = [...new Set([plan.quoteCurrency, ...seen.map((x) => getAddress(x.c))])].sort();
    for (const currency of currencies) {
      const owed = (await official.readContract({ address: plan.feeEscrow, abi: clankerV5FeeEscrowAbi, functionName: 'owed', args: [recipient, currency as Address], blockNumber: target })) as bigint;
      balances.push({ recipient, currency, owed: owed.toString() });
    }
  }
  return { block: target.toString(), balances };
}

function creatorRecipients(db: Db): Address[] {
  const rows = db.prepare("SELECT DISTINCT json_extract(args, '$.recipient') AS r FROM logs WHERE stream = 'hook:CreatorTaxCredited' ORDER BY r").all() as {
    r: string;
  }[];
  return rows.map((x) => getAddress(x.r));
}

/** Computed balance of every holder from the Transfer history (address zero excluded: it is mint and burn). */
export function computeBalances(db: Db, toBlock?: number): Map<string, bigint> {
  const rows = db
    .prepare("SELECT args FROM logs WHERE stream = 'token:Transfer' AND block_number <= ? ORDER BY block_number, log_index")
    .all(toBlock ?? Number.MAX_SAFE_INTEGER) as { args: string }[];
  const balances = new Map<string, bigint>();
  const zero = '0x0000000000000000000000000000000000000000';
  for (const { args } of rows) {
    const { from, to, value } = JSON.parse(args) as { from: string; to: string; value: string };
    const v = BigInt(value);
    if (from !== zero) balances.set(from, (balances.get(from) ?? 0n) - v);
    if (to !== zero) balances.set(to, (balances.get(to) ?? 0n) + v);
  }
  return balances;
}

async function checkTopHolders(db: Db, official: ReadOnlyChain, token: Address, block: bigint, n: number): Promise<HolderCheck> {
  const top = [...computeBalances(db, Number(block)).entries()]
    .filter(([, v]) => v > 0n)
    .sort((a, b) => (b[1] > a[1] ? 1 : b[1] < a[1] ? -1 : a[0].localeCompare(b[0])))
    .slice(0, n);
  const mismatches: HolderCheck['mismatches'] = [];
  for (const [holder, computed] of top) {
    const onchain = (await official.readContract({ address: token, abi: balanceOfAbi, functionName: 'balanceOf', args: [holder as Address], blockNumber: block })) as bigint;
    if (onchain !== computed) mismatches.push({ holder: holder as Address, computed: computed.toString(), onchain: onchain.toString() });
  }
  return { block: block.toString(), checked: top.length, mismatches };
}

const emptyHolderCheck = (block: bigint): HolderCheck => ({ block: block.toString(), checked: 0, mismatches: [] });

function minSyncedTo(db: Db): bigint {
  const row = db.prepare('SELECT MIN(synced_to) AS m FROM cursors').get() as { m: number | null };
  return BigInt(row.m ?? 0);
}

function countStreams(db: Db): number {
  return (db.prepare('SELECT COUNT(*) AS c FROM cursors').get() as { c: number }).c;
}
