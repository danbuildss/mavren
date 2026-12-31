import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { z } from 'zod';
import { computeStats, loadPlan } from '../indexer/stats.js';
import { MavrenError } from '../util/errors.js';
import { getMeta, openDb, SCHEMA_VERSION, setMeta } from './db.js';

/**
 * History backup (D-029). Once a week the hourly run saves a copy of the database and of the notify state,
 * with a manifest of fingerprints. If a run starts without its stored database, it restores the latest backup:
 * every file must match its SHA-256, the database must be this market's, at the recorded block, and its history
 * digest and offline checks must agree. Anything else is refused and the run rebuilds from the history provider.
 * A backup holds public chain data and the record of what was sent; no secret is ever in it.
 */

export const BACKUP_VERSION = 'backup/1';
export const BACKUP_EVERY_DAYS = 7;
const DB_FILE = 'database.sqlite';
const STATE_FILE = 'notify-state.json';
const MANIFEST = 'manifest.json';

const manifestSchema = z.object({
  version: z.literal(BACKUP_VERSION),
  market: z.string().min(1),
  schemaVersion: z.number().int(),
  syncedBlock: z.string().regex(/^\d+$/),
  historyDigest: z.string().regex(/^[0-9a-f]{64}$/),
  createdAt: z.string(),
  files: z.record(z.string(), z.string().regex(/^[0-9a-f]{64}$/)),
});
export type BackupManifest = z.infer<typeof manifestSchema>;

const sha256 = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');

/** Whether a backup is due: none yet, or the last one is at least `BACKUP_EVERY_DAYS` old. */
export function backupDue(lastBackupAt: string | undefined, now: Date): boolean {
  if (lastBackupAt === undefined) return true;
  const t = Date.parse(lastBackupAt);
  return !Number.isFinite(t) || now.getTime() - t >= BACKUP_EVERY_DAYS * 86_400_000;
}

/**
 * Writes a backup of `dbPath` (and `statePath`, if it exists) into `outDir` when due, or always with `force`.
 * The database copy is made with SQLite's `VACUUM INTO`, a consistent copy of the open database.
 */
export function makeBackup(dbPath: string, outDir: string, options: { statePath?: string; now: Date; force?: boolean }): BackupManifest | null {
  if (!existsSync(dbPath)) throw new MavrenError('USAGE', `no database at ${dbPath}; nothing to back up`);
  const db = openDb(dbPath);
  try {
    if (!options.force && !backupDue(getMeta(db, 'last_backup_at'), options.now)) return null;
    const plan = loadPlan(db);
    const stats = computeStats(db);
    if (stats.status !== 'VERIFIED') throw new MavrenError('STORE_ERROR', 'the history checks do not pass; a backup of it would not be trustworthy');
    setMeta(db, 'last_backup_at', options.now.toISOString());
    mkdirSync(outDir, { recursive: true });
    const dbOut = join(outDir, DB_FILE);
    rmSync(dbOut, { force: true });
    db.prepare('VACUUM INTO ?').run(dbOut);
    const files: Record<string, string> = { [DB_FILE]: sha256(dbOut) };
    if (options.statePath && existsSync(options.statePath)) {
      copyFileSync(options.statePath, join(outDir, STATE_FILE));
      files[STATE_FILE] = sha256(join(outDir, STATE_FILE));
    }
    const manifest: BackupManifest = {
      version: BACKUP_VERSION,
      market: plan.marketId,
      schemaVersion: SCHEMA_VERSION,
      syncedBlock: String(getMeta(db, 'synced_block')),
      historyDigest: stats.digest,
      createdAt: options.now.toISOString(),
      files,
    };
    writeFileSync(join(outDir, MANIFEST), JSON.stringify(manifest, null, 2) + '\n');
    return manifest;
  } finally {
    db.close();
  }
}

/**
 * Restores a backup into `dbPath` (and `statePath`). Never overwrites: refuses if a database is already there.
 * Fails closed on any mismatch; nothing is moved into place until every check has passed.
 */
export function restoreBackup(fromDir: string, dbPath: string, options: { statePath?: string; market: string }): BackupManifest {
  if (existsSync(dbPath)) throw new MavrenError('USAGE', `a database already exists at ${dbPath}; restore only replaces a missing one`);
  let manifest: BackupManifest;
  try {
    manifest = manifestSchema.parse(JSON.parse(readFileSync(join(fromDir, MANIFEST), 'utf8')));
  } catch (cause) {
    throw new MavrenError('STORE_ERROR', `${fromDir} has no valid ${BACKUP_VERSION} manifest`, { cause });
  }
  if (manifest.market !== options.market) throw new MavrenError('STORE_ERROR', `the backup is for market ${manifest.market}, not ${options.market}`);
  if (!(DB_FILE in manifest.files)) throw new MavrenError('STORE_ERROR', 'the backup has no database');
  for (const [name, hash] of Object.entries(manifest.files)) {
    if (basename(name) !== name) throw new MavrenError('STORE_ERROR', `unexpected file name in the backup: ${name}`);
    const p = join(fromDir, name);
    if (!existsSync(p) || sha256(p) !== hash) throw new MavrenError('STORE_ERROR', `${name} in the backup does not match its fingerprint`);
  }
  // Check a working copy before anything is put in place.
  mkdirSync(dirname(dbPath), { recursive: true });
  const temp = `${dbPath}.restoring`;
  rmSync(temp, { force: true });
  copyFileSync(join(fromDir, DB_FILE), temp);
  try {
    const db = openDb(temp); // refuses another schema version
    try {
      if (loadPlan(db).marketId !== options.market) throw new MavrenError('STORE_ERROR', 'the backed-up database belongs to another market');
      if (getMeta(db, 'synced_block') !== manifest.syncedBlock) throw new MavrenError('STORE_ERROR', 'the backed-up database is not at the block its manifest records');
      const stats = computeStats(db);
      if (stats.digest !== manifest.historyDigest) throw new MavrenError('STORE_ERROR', 'the backed-up history does not match its recorded digest');
      if (stats.status !== 'VERIFIED') throw new MavrenError('STORE_ERROR', 'the backed-up history does not pass its checks');
    } finally {
      db.close();
    }
  } catch (error) {
    rmSync(temp, { force: true });
    for (const s of ['-wal', '-shm']) rmSync(temp + s, { force: true });
    throw error;
  }
  for (const s of ['-wal', '-shm']) rmSync(temp + s, { force: true });
  renameSync(temp, dbPath);
  if (options.statePath && STATE_FILE in manifest.files && !existsSync(options.statePath)) {
    mkdirSync(dirname(options.statePath), { recursive: true });
    copyFileSync(join(fromDir, STATE_FILE), options.statePath);
  }
  return manifest;
}
