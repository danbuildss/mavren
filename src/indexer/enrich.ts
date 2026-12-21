import { getAddress, type Address, type Hex } from 'viem';
import type { ReadOnlyChain } from '../chain/readOnlyChain.js';
import { transaction, type Db } from '../store/db.js';
import { MavrenError } from '../util/errors.js';
import type { IndexPlan } from './plan.js';
import { computeBalances } from './sync.js';

/**
 * Facts about transactions and accounts that events do not carry (M3 part B).
 * - The sender (tx.from) of every trade transaction: the wallet that signed it. Trade events only name the
 *   router (`executor`), so they cannot count traders.
 * - Whether each current holder is a contract, an EIP-7702 delegated account, or a plain account.
 */

/** Fetches the sender of every trade transaction not yet stored. The transaction's block must equal the trade's. */
export async function fetchTradeSenders(db: Db, chain: ReadOnlyChain, log: (m: string) => void): Promise<void> {
  const missing = db
    .prepare(
      `SELECT t.tx_hash AS h, MIN(t.block_number) AS b, l.block_hash AS bh FROM trades t
       JOIN logs l ON l.block_number = t.block_number AND l.log_index = t.log_index
       LEFT JOIN txs x ON x.tx_hash = t.tx_hash WHERE x.tx_hash IS NULL GROUP BY t.tx_hash ORDER BY b`,
    )
    .all() as { h: Hex; b: number; bh: Hex }[];
  if (missing.length > 0) log(`trade senders: ${missing.length} transaction(s)`);
  const insert = db.prepare('INSERT INTO txs (tx_hash, block_number, block_hash, from_address, to_address) VALUES (?, ?, ?, ?, ?)');
  for (let i = 0; i < missing.length; i += 100) {
    // Requests in a batch run concurrently; the chain adapter still spaces them (minIntervalMs).
    const rows = await Promise.all(
      missing.slice(i, i + 100).map(async (m): Promise<[string, number, string, string, string | null]> => {
        const tx = await chain.getTransaction({ hash: m.h });
        if (tx.blockNumber !== BigInt(m.b) || tx.blockHash !== m.bh) {
          throw new MavrenError('SYNC_ERROR', `transaction ${m.h} is in block ${tx.blockNumber} (${tx.blockHash}), but its swap log is in block ${m.b} (${m.bh})`);
        }
        return [m.h, m.b, m.bh, getAddress(tx.from), tx.to ? getAddress(tx.to) : null];
      }),
    );
    transaction(db, () => {
      for (const r of rows) insert.run(...r);
    });
  }
}

export type CodeKind = 'account' | 'delegated' | 'contract';

/** EIP-7702: an account delegating to code has code 0xef0100 followed by the 20-byte delegate address. */
export function codeKind(code: Hex | undefined): CodeKind {
  if (!code || code === '0x') return 'account';
  if (code.length === 2 + 46 && code.toLowerCase().startsWith('0xef0100')) return 'delegated';
  return 'contract';
}

/** Reads the code of every address holding the token at the target block and stores its kind. */
export async function classifyHolders(db: Db, official: ReadOnlyChain, target: bigint, log: (m: string) => void): Promise<void> {
  const holders = [...computeBalances(db, Number(target)).entries()].filter(([, v]) => v > 0n).map(([a]) => a);
  log(`holder accounts: ${holders.length}`);
  const rows = await Promise.all(
    holders.map(async (a): Promise<[string, string, number]> => [a, codeKind(await official.getCode({ address: a as Address, blockNumber: target })), Number(target)]),
  );
  transaction(db, () => {
    db.prepare('DELETE FROM accounts').run();
    const insert = db.prepare('INSERT INTO accounts (address, code_kind, block_number) VALUES (?, ?, ?)');
    for (const r of rows) insert.run(...r);
  });
}

/** Protocol addresses: they hold tokens for the protocol, not for a person. */
export function protocolAddresses(plan: IndexPlan, extra: Record<string, Address> = {}): Map<string, string> {
  const m = new Map<string, string>([
    [plan.poolManager, 'Uniswap V4 PoolManager (pool reserves; shared by every V4 pool holding the token)'],
    [plan.hook, 'Clanker V5 hook'],
    [plan.feeEscrow, 'Clanker fee escrow'],
    [plan.token, 'the token contract itself'],
    ['0x0000000000000000000000000000000000000000', 'zero address (burn)'],
    ['0x000000000000000000000000000000000000dEaD', 'dead address (burn)'],
  ]);
  for (const [label, address] of Object.entries(extra)) m.set(getAddress(address), label);
  return m;
}
