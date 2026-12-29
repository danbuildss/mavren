import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { createRequire } from 'node:module';
import type { DatabaseSync } from 'node:sqlite';
import { MavrenError } from '../util/errors.js';

/**
 * Local SQLite store (D-006), using Node's built-in `node:sqlite` so there is no extra dependency.
 * The database is a cache of public chain data: it can always be deleted and rebuilt with `mavren sync`.
 * It lives under data/ (git-ignored) and never goes into the repository.
 */

export const SCHEMA_VERSION = 1;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- One row per log stream (contract + event + filter). synced_to = last block fully covered.
CREATE TABLE IF NOT EXISTS cursors (
  stream     TEXT PRIMARY KEY,
  address    TEXT NOT NULL,
  event      TEXT NOT NULL,
  from_block INTEGER NOT NULL,
  synced_to  INTEGER NOT NULL
);

-- Block hashes at the end of each completed sync, from the official RPC. Used to detect chain reorganisations.
CREATE TABLE IF NOT EXISTS checkpoints (
  block_number INTEGER PRIMARY KEY,
  block_hash   TEXT NOT NULL,
  recorded_at  TEXT NOT NULL
);

-- Every downloaded log, exactly as received, plus its decoded arguments (bigints as decimal strings).
CREATE TABLE IF NOT EXISTS logs (
  block_number INTEGER NOT NULL,
  log_index    INTEGER NOT NULL,
  block_hash   TEXT NOT NULL,
  tx_hash      TEXT NOT NULL,
  tx_index     INTEGER NOT NULL,
  address      TEXT NOT NULL,
  stream       TEXT NOT NULL,
  event        TEXT NOT NULL,
  topics       TEXT NOT NULL,
  data         TEXT NOT NULL,
  args         TEXT NOT NULL,
  PRIMARY KEY (block_number, log_index)
);
CREATE INDEX IF NOT EXISTS logs_by_event ON logs (event, block_number, log_index);
CREATE INDEX IF NOT EXISTS logs_by_tx ON logs (tx_hash);

-- Timestamps of blocks that hold trades, transfers or liquidity changes (M3). The hash must equal the logs' block hash.
CREATE TABLE IF NOT EXISTS blocks (
  block_number INTEGER PRIMARY KEY,
  block_hash   TEXT NOT NULL,
  timestamp    INTEGER NOT NULL
);

-- Sender of every trade transaction (M3 part B). The block hash must equal the swap log's.
CREATE TABLE IF NOT EXISTS txs (
  tx_hash      TEXT PRIMARY KEY,
  block_number INTEGER NOT NULL,
  block_hash   TEXT NOT NULL,
  from_address TEXT NOT NULL,
  to_address   TEXT
);

-- Code kind of every holder at the last synced block: account, delegated (EIP-7702) or contract.
CREATE TABLE IF NOT EXISTS accounts (
  address      TEXT PRIMARY KEY,
  code_kind    TEXT NOT NULL CHECK (code_kind IN ('account', 'delegated', 'contract')),
  block_number INTEGER NOT NULL
);

-- Derived from logs on every sync (deterministic). One row per swap in the pool, tax-aware.
-- Second-pool census (M9, D-028): Uniswap V4 pools on the same PoolManager for tokens launched with the same
-- Clanker hook as this market. Public chain data; rebuilt by \`mavren census\`.
CREATE TABLE IF NOT EXISTS census_pools (
  pool_id      TEXT PRIMARY KEY,
  token        TEXT NOT NULL,
  fee          INTEGER NOT NULL,
  tick_spacing INTEGER NOT NULL,
  hooks        TEXT NOT NULL,
  block_number INTEGER NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('launch', 'second'))
);
-- Swaps in tracked census pools: second pools with a fee of at most 1%, and their tokens' launch pools.
CREATE TABLE IF NOT EXISTS census_swaps (
  pool_id        TEXT NOT NULL,
  block_number   INTEGER NOT NULL,
  log_index      INTEGER NOT NULL,
  eth_abs        TEXT NOT NULL,
  liquidity      TEXT NOT NULL,
  sqrt_price_x96 TEXT NOT NULL,
  PRIMARY KEY (block_number, log_index)
);

CREATE TABLE IF NOT EXISTS trades (
  block_number   INTEGER NOT NULL,
  log_index      INTEGER NOT NULL,
  tx_hash        TEXT NOT NULL,
  side           TEXT NOT NULL CHECK (side IN ('buy', 'sell')),
  quote_net      TEXT NOT NULL,
  quote_tax      TEXT NOT NULL,
  quote_gross    TEXT NOT NULL,
  token_amount   TEXT NOT NULL,
  sqrt_price_x96 TEXT NOT NULL,
  tick           INTEGER NOT NULL,
  swap_sender    TEXT NOT NULL,
  executor       TEXT NOT NULL,
  referrer       TEXT NOT NULL,
  PRIMARY KEY (block_number, log_index)
);
`;

export type Db = DatabaseSync;

export function openDb(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const { DatabaseSync } = loadSqlite();
  let db: Db;
  try {
    db = new DatabaseSync(path);
  } catch (cause) {
    throw new MavrenError('STORE_ERROR', `cannot open database at ${path}`, { cause });
  }
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  const version = getMeta(db, 'schema_version');
  if (version === undefined) setMeta(db, 'schema_version', String(SCHEMA_VERSION));
  else if (version !== String(SCHEMA_VERSION)) {
    throw new MavrenError('STORE_ERROR', `database schema ${version} is not supported (expected ${SCHEMA_VERSION}); delete ${path} and sync again`);
  }
  return db;
}

export function getMeta(db: Db, key: string): string | undefined {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined;
  return row?.value;
}

export function setMeta(db: Db, key: string, value: string): void {
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
}

/** Runs `fn` in one transaction: either all of it is stored or none of it. */
export function transaction<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * `node:sqlite` is marked experimental in Node 22 and prints a warning when loaded. The API Mavren uses
 * (DatabaseSync, prepare, run, get, all, exec) has been stable since Node 22.5. Silence only that warning.
 */
function loadSqlite(): typeof import('node:sqlite') {
  const original = process.emitWarning;
  process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
    const text = typeof warning === 'string' ? warning : warning.message;
    if (/SQLite is an experimental feature/.test(text)) return;
    (original as (...a: unknown[]) => void).call(process, warning, ...rest);
  }) as typeof process.emitWarning;
  try {
    return createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
  } finally {
    process.emitWarning = original;
  }
}
