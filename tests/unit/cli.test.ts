import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../../src/cli/index.js';

afterEach(() => vi.restoreAllMocks());

describe('cli', () => {
  it('prints usage and exits 1 with no command', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await main([])).toBe(1);
    expect(log.mock.calls[0]?.[0]).toContain('Usage: mavren verify');
  });

  it('exits 0 for --help', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await main(['--help'])).toBe(0);
  });

  it('rejects an unknown command', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await main(['trade'])).toBe(1);
  });

  it('rejects a non-numeric --block before touching the network', async () => {
    await expect(main(['verify', '--block', 'latest'])).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('rejects options that belong to another command', async () => {
    await expect(main(['sync', '--block', '1'])).rejects.toMatchObject({ code: 'USAGE' });
    await expect(main(['stats', '--chunk', '10'])).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('rejects a non-numeric --to or a zero --chunk before touching the network', async () => {
    await expect(main(['sync', '--to', 'finalized'])).rejects.toMatchObject({ code: 'USAGE' });
    await expect(main(['sync', '--chunk', '0'])).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('stats on a database that has never synced explains what to do', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mavren-'));
    await expect(main(['stats', '--db', join(dir, 'empty.sqlite')])).rejects.toMatchObject({ code: 'STORE_ERROR' });
  });

  it('rejects unknown options', async () => {
    await expect(main(['verify', '--private-key', 'x'])).rejects.toThrow();
  });
});

describe('notify --archive (D-026)', () => {
  it('saves the full report once, on the run that sends the daily brief, and not again that day', async () => {
    const { existsSync, readdirSync, readFileSync } = await import('node:fs');
    const { openDb } = await import('../../src/store/db.js');
    const { syncFixture } = await import('./helpers/keldFixture.js');
    const dir = mkdtempSync(join(tmpdir(), 'mavren-archive-'));
    const dbPath = join(dir, 'keld.sqlite');
    const db = openDb(dbPath);
    await syncFixture(db);
    db.close();
    const sent: string[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
      sent.push(JSON.parse(init.body).text as string);
      return { ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: 1 } }) };
    });
    vi.stubEnv('TELEGRAM_BOT_TOKEN', '123456:ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef');
    vi.stubEnv('TELEGRAM_CHAT_ID', '1');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const archive = join(dir, 'daily-report');
    const args = ['notify', '--db', dbPath, '--state', join(dir, 'state.json'), '--archive', archive];
    // Before 08:00 UTC: no brief, nothing archived.
    expect(await main([...args, '--at', '2026-12-09T07:30:00Z'])).toBe(0);
    expect(existsSync(archive)).toBe(false);
    // 08:05 UTC: the brief is sent and its report archived.
    expect(await main([...args, '--at', '2026-12-09T08:05:00Z'])).toBe(0);
    expect(readdirSync(archive).sort()).toEqual(['2026-12-09.json', '2026-12-09.md']);
    expect(JSON.parse(readFileSync(join(archive, '2026-12-09.json'), 'utf8')).date).toBe('2026-12-09');
    expect(log.mock.calls.some((c) => String(c[0]).startsWith('Archived the daily report for 2026-12-09'))).toBe(true);
    // 09:05 UTC the same day: no second brief, so no second archive message.
    log.mockClear();
    expect(await main([...args, '--at', '2026-12-09T09:05:00Z'])).toBe(0);
    expect(log.mock.calls.some((c) => String(c[0]).startsWith('Archived'))).toBe(false);
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('refuses --archive on another command', async () => {
    await expect(main(['report', '--archive', 'x'])).rejects.toMatchObject({ code: 'USAGE' });
  });
});

describe('benchmark and strategy list (M8)', () => {
  it('lists every strategy', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await main(['simulate', '--strategy', 'list'])).toBe(0);
    const ids = String(log.mock.calls[0]?.[0]).split('\n');
    expect(ids).toHaveLength(23);
    expect(ids).toContain('recentre-side-0.05%-narrow');
  });

  it('refuses benchmark options on other commands and a bad --jobs', async () => {
    await expect(main(['simulate', '--jobs', '2'])).rejects.toMatchObject({ code: 'USAGE' });
    await expect(main(['report', '--bench-config', 'x.json'])).rejects.toMatchObject({ code: 'USAGE' });
    await expect(main(['benchmark', '--strategy', 'hold'])).rejects.toMatchObject({ code: 'USAGE' });
    await expect(main(['benchmark', '--jobs', '0'])).rejects.toMatchObject({ code: 'USAGE' });
    await expect(main(['benchmark', '--jobs', 'two'])).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('benchmark on a database that has never synced explains what to do', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mavren-bench-cli-'));
    await expect(main(['benchmark', '--db', join(dir, 'empty.sqlite')])).rejects.toThrow(/run mavren sync first/);
  });
});
