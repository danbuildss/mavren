import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { main } from '../../src/cli/index.js';
import { computeStats } from '../../src/indexer/stats.js';
import { backupDue, makeBackup, restoreBackup } from '../../src/store/backup.js';
import { getMeta, openDb, setMeta } from '../../src/store/db.js';
import { syncFixture } from './helpers/keldFixture.js';

afterEach(() => vi.restoreAllMocks());

async function syncedFile(): Promise<{ dir: string; dbPath: string; statePath: string }> {
  const dir = mkdtempSync(join(tmpdir(), 'mavren-backup-'));
  const dbPath = join(dir, 'keld.sqlite');
  const db = openDb(dbPath);
  await syncFixture(db);
  db.close();
  const statePath = join(dir, 'state.json');
  writeFileSync(statePath, JSON.stringify({ version: 'notify-state/1', lastDailyDate: '2026-12-30', lastStatus: 'VERIFIED', sent: {} }));
  return { dir, dbPath, statePath };
}
const digestOf = (path: string) => {
  const db = openDb(path);
  try {
    return computeStats(db).digest;
  } finally {
    db.close();
  }
};
const now = new Date('2026-12-31T09:00:00Z');

describe('when a backup is due', () => {
  it('is due with none yet, and then every 7 days', () => {
    expect(backupDue(undefined, now)).toBe(true);
    expect(backupDue('2026-12-25T09:00:01Z', now)).toBe(false);
    expect(backupDue('2026-12-24T09:00:00Z', now)).toBe(true);
    expect(backupDue('not a date', now)).toBe(true);
  });
});

describe('backup and restore', () => {
  it('round trip: the restored database has the same history, and the notify state comes back', async () => {
    const { dir, dbPath, statePath } = await syncedFile();
    const out = join(dir, 'backup');
    const m = makeBackup(dbPath, out, { statePath, now })!;
    expect(m).toMatchObject({ version: 'backup/1', market: 'keld-base', schemaVersion: 1, createdAt: now.toISOString() });
    expect(Object.keys(m.files).sort()).toEqual(['database.sqlite', 'notify-state.json']);
    expect(m.historyDigest).toBe(digestOf(dbPath));
    // not due again within the week
    expect(makeBackup(dbPath, join(dir, 'again'), { statePath, now: new Date('2027-01-06T08:00:00Z') })).toBeNull();
    expect(makeBackup(dbPath, join(dir, 'forced'), { statePath, now, force: true })).not.toBeNull();

    const target = join(dir, 'restored', 'keld.sqlite');
    const targetState = join(dir, 'restored', 'state.json');
    restoreBackup(out, target, { statePath: targetState, market: 'keld-base' });
    expect(digestOf(target)).toBe(m.historyDigest);
    const db = openDb(target);
    expect(getMeta(db, 'synced_block')).toBe(m.syncedBlock);
    db.close();
    expect(readFileSync(targetState, 'utf8')).toBe(readFileSync(statePath, 'utf8'));
  });

  it('refuses a damaged file, another market, a wrong block and an existing database', async () => {
    const { dir, dbPath, statePath } = await syncedFile();
    const out = join(dir, 'backup');
    makeBackup(dbPath, out, { statePath, now });
    const target = join(dir, 'r', 'keld.sqlite');
    expect(() => restoreBackup(out, target, { market: 'other-market' })).toThrow(/for market keld-base, not other-market/);
    expect(() => restoreBackup(out, dbPath, { market: 'keld-base' })).toThrow(/already exists/);

    const manifest = JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8'));
    writeFileSync(join(out, 'manifest.json'), JSON.stringify({ ...manifest, syncedBlock: '1' }));
    expect(() => restoreBackup(out, target, { market: 'keld-base' })).toThrow(/not at the block its manifest records/);
    writeFileSync(join(out, 'manifest.json'), JSON.stringify({ ...manifest, historyDigest: 'a'.repeat(64) }));
    expect(() => restoreBackup(out, target, { market: 'keld-base' })).toThrow(/does not match its recorded digest/);
    writeFileSync(join(out, 'manifest.json'), JSON.stringify({ ...manifest, files: { ...manifest.files, '../x': 'a'.repeat(64) } }));
    expect(() => restoreBackup(out, target, { market: 'keld-base' })).toThrow(/unexpected file name/);
    writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest));
    const bytes = readFileSync(join(out, 'database.sqlite'));
    bytes[bytes.length - 100] = bytes[bytes.length - 100]! ^ 0xff;
    writeFileSync(join(out, 'database.sqlite'), bytes);
    expect(() => restoreBackup(out, target, { market: 'keld-base' })).toThrow(/does not match its fingerprint/);
    writeFileSync(join(out, 'manifest.json'), '{}');
    expect(() => restoreBackup(out, target, { market: 'keld-base' })).toThrow(/no valid backup\/1 manifest/);
    // nothing was left in place by any refused restore
    expect(existsSync(target)).toBe(false);
    expect(existsSync(`${target}.restoring`)).toBe(false);
  });

  it('refuses to back up a history whose checks fail', async () => {
    const { dir, dbPath } = await syncedFile();
    const db = openDb(dbPath);
    db.prepare("DELETE FROM logs WHERE rowid IN (SELECT rowid FROM logs WHERE stream = 'pm:Swap' LIMIT 1)").run();
    db.close();
    expect(() => makeBackup(dbPath, join(dir, 'b'), { now })).toThrow(/checks do not pass/);
  });

  it('works from the command line, and the restored copy carries on where the backup stopped', async () => {
    const { dir, dbPath, statePath } = await syncedFile();
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const out = join(dir, 'cli-backup');
    expect(await main(['backup', '--db', dbPath, '--state', statePath, '--out', out])).toBe(0);
    expect(String(log.mock.calls.at(-1)?.[0])).toMatch(/^Backup saved in .*cli-backup: block \d+/);
    expect(await main(['backup', '--db', dbPath, '--state', statePath, '--out', out])).toBe(0);
    expect(String(log.mock.calls.at(-1)?.[0])).toBe('No backup due (the last one is less than 7 days old).');
    const target = join(dir, 'new.sqlite');
    expect(await main(['restore', '--db', target, '--state', join(dir, 'new-state.json'), '--backup', out])).toBe(0);
    expect(digestOf(target)).toBe(digestOf(dbPath));
    // the backup time travels with the database, so a restored run does not back up again at once
    const db = openDb(target);
    expect(getMeta(db, 'last_backup_at')).toBeDefined();
    setMeta(db, 'x', 'y');
    db.close();
    await expect(main(['restore', '--db', target])).rejects.toMatchObject({ code: 'USAGE' });
    await expect(main(['report', '--force'])).rejects.toMatchObject({ code: 'USAGE' });
    await expect(main(['report', '--backup', 'x'])).rejects.toMatchObject({ code: 'USAGE' });
  });
});
