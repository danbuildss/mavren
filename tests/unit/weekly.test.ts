import { encodeAbiParameters, encodeEventTopics, getAddress, keccak256, toHex, type Address, type Hex } from 'viem';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { main } from '../../src/cli/index.js';
import { trackedPools, updateCensus } from '../../src/census/census.js';
import { renderWeeklyBrief } from '../../src/notify/messages.js';
import { EMPTY_STATE, loadNotifyConfig, weeklyDue } from '../../src/notify/run.js';
import { initializeEvent, swapEvent } from '../../src/protocols/uniswap-v4/abis.js';
import { buildWeeklyReview, loadWeeklyConfig, renderWeekly, weekEndAt } from '../../src/report/weekly.js';
import { openDb, setMeta, type Db } from '../../src/store/db.js';
import { unitsToFixed } from '../../src/util/decimal.js';
import { fakeHistory, type RawLog } from './helpers/fakeChain.js';
import { KELD_PLAN, syncFixture } from './helpers/keldFixture.js';

const CONFIG = await loadWeeklyConfig('config/weekly.json');
const NOTIFY = await loadNotifyConfig('config/notify.json');
const LAUNCH = 67_823_431;
const ts = (iso: string) => Date.parse(iso) / 1000;

/**
 * The recorded KELD history covers about an hour. To test whole weeks, its blocks are spread out in time:
 * the real trades, in the real order, 600 s apart per block, starting on Friday 4 Dec 2026. A gap can be
 * inserted to make an empty week.
 */
async function stretched(gapAfterBlock?: number, gapSeconds = 0): Promise<Db> {
  const db = openDb(':memory:');
  await syncFixture(db);
  db.prepare('UPDATE blocks SET timestamp = ? + (block_number - ?) * 600 + CASE WHEN block_number > ? THEN ? ELSE 0 END').run(ts('2026-12-04T00:00:00Z'), LAUNCH, gapAfterBlock ?? 1e12, gapSeconds);
  return db;
}

describe('week boundaries', () => {
  it('the week ends at 00:00 UTC on the configured day, at or before the time', () => {
    expect(weekEndAt(ts('2026-12-28T00:00:00Z'), 1)).toBe(ts('2026-12-28T00:00:00Z')); // a Monday, exactly at midnight
    expect(weekEndAt(ts('2026-12-27T23:59:59Z'), 1)).toBe(ts('2026-12-21T00:00:00Z'));
    expect(weekEndAt(ts('2026-12-29T08:30:00Z'), 1)).toBe(ts('2026-12-28T00:00:00Z'));
    expect(weekEndAt(ts('2026-12-29T08:30:00Z'), 0)).toBe(ts('2026-12-27T00:00:00Z')); // Sunday
  });
});

describe('weekly review on real KELD trades (stretched in time)', () => {
  const at = new Date('2026-12-15T08:30:00Z'); // the week 7–13 Dec

  it('covers exactly the trades of the week, and its totals agree with the database', async () => {
    const db = await stretched();
    const r = buildWeeklyReview(db, { at, config: CONFIG });
    expect(r.week).toMatchObject({ start: '2026-12-07T00:00:00.000Z', end: '2026-12-14T00:00:00.000Z', label: '2026-12-07 to 2026-12-13' });
    const s = ts(r.week.start);
    const e = ts(r.week.end);
    const rows = db
      .prepare('SELECT t.side, t.quote_gross FROM trades t JOIN blocks b USING (block_number) WHERE b.timestamp > ? AND b.timestamp <= ?')
      .all(s, e) as { side: string; quote_gross: string }[];
    const sum = (side?: string) => rows.filter((x) => !side || x.side === side).reduce((t, x) => t + BigInt(x.quote_gross), 0n);
    expect(rows.length).toBeGreaterThan(0);
    expect(r.trading.trades).toBe(rows.length);
    expect(r.trading.buys + r.trading.sells).toBe(rows.length);
    expect(r.trading.volumeEth).toBe(unitsToFixed(sum(), 18, 6));
    expect(r.trading.buyEth).toBe(unitsToFixed(sum('buy'), 18, 6));
    expect(r.trading.sellEth).toBe(unitsToFixed(sum('sell'), 18, 6));
    // start and end are the last stored blocks at or before the boundaries
    const last = (t: number) => (db.prepare('SELECT max(block_number) b FROM blocks WHERE timestamp <= ?').get(t) as { b: number }).b;
    expect(r.week.startBlock).toBe(last(s));
    expect(r.week.endBlock).toBe(last(e));
    // every listed hour is one of the week's, and the moves are the biggest first-to-last ones
    expect(r.moves.length).toBeLessThanOrEqual(CONFIG.biggestMoves);
    for (const m of r.moves) {
      expect(ts(m.hourStart)).toBeGreaterThanOrEqual(s);
      // only the wallets that pushed the price that way: net buyers in a rise, net sellers in a fall
      for (const w of m.wallets) expect(w.netEth.startsWith('-')).toBe(m.changePercent.startsWith('-'));
    }
    expect(r.moves.length).toBeGreaterThan(0);
    expect(r.trading.boughtAndSold).toBeLessThanOrEqual(r.trading.traders);
    // the market launched inside the week before, so only one full week counts for the calm condition
    expect(r.watch.calm.weeks).toHaveLength(1);
    expect(r.watch.calm.met).toBe(false);
    // without a census the review says so instead of guessing
    expect(r.watch.routing).toMatchObject({ scannedTo: null, current: false, met: null });
    expect(r.status).toBe('DEGRADED');
    expect(r.reasons).toEqual(['the second-pool census has not run; run mavren census']);
  });

  it('is the same, byte for byte, for any time in the following week and on a repeat run', async () => {
    const db = await stretched();
    const a = JSON.stringify(buildWeeklyReview(db, { at, config: CONFIG }));
    const b = JSON.stringify(buildWeeklyReview(db, { at: new Date('2026-12-20T23:59:59Z'), config: CONFIG }));
    expect(b).toBe(a);
    expect(JSON.stringify(buildWeeklyReview(db, { at, config: CONFIG }))).toBe(a);
    expect(renderWeekly(buildWeeklyReview(db, { at, config: CONFIG }))).toBe(renderWeekly(JSON.parse(a)));
  });

  it('marks the calm condition met only when every needed week is calm', async () => {
    const db = await stretched();
    const loose = { ...CONFIG, watch: { ...CONFIG.watch, calmWeeksNeeded: 1, calmHourlySwingPercent: 1000 } };
    expect(buildWeeklyReview(db, { at, config: loose }).watch.calm.met).toBe(true);
    const strict = { ...loose, watch: { ...loose.watch, calmHourlySwingPercent: 0.0001 } };
    expect(buildWeeklyReview(db, { at, config: strict }).watch.calm.met).toBe(false);
  });

  it('refuses a week the history does not reach, and a week before launch', async () => {
    const db = await stretched();
    expect(() => buildWeeklyReview(db, { at: new Date('2026-12-22T08:00:00Z'), config: CONFIG })).toThrow(/does not reach the end of the week/);
    expect(() => buildWeeklyReview(db, { at: new Date('2026-12-08T08:00:00Z'), config: CONFIG })).toThrow(/starts before the market launched/);
  });

  it('refuses a week that starts after launch but before the first trade', async () => {
    const db = openDb(':memory:');
    await syncFixture(db);
    // launch at 23:00 on Sunday 6 Dec, first trade 8 hours later, history to the following Monday
    db.prepare('UPDATE blocks SET timestamp = ? + (block_number - ?) * 300').run(ts('2026-12-06T23:00:00Z'), LAUNCH);
    expect(() => buildWeeklyReview(db, { at: new Date('2026-12-14T08:00:00Z'), config: CONFIG })).toThrow(/starts before the market's first trade/);
  });

  it('reports a week without trades plainly: no moves, no volume, unchanged depth', async () => {
    const db = await stretched(LAUNCH + 1200, 14 * 86_400); // nothing happens from about 12 Dec to 26 Dec
    const r = buildWeeklyReview(db, { at: new Date('2026-12-21T08:00:00Z'), config: CONFIG });
    expect(r.trading).toMatchObject({ trades: 0, volumeEth: '0.000000', traders: 0, topBuyers: [], topSellers: [] });
    expect(r.moves).toEqual([]);
    expect(r.glance.high).toBeNull();
    expect(r.glance.priceEth.changePercent).toBe('0.0000');
    expect(r.health.depth5Eth.start).toEqual(r.health.depth5Eth.end);
    expect(r.health.hourlySwingPercent).toBe('0.0000');
    expect(r.creatorTax.earnedEth).toBe('0.000000');
    expect(renderWeekly(r)).toContain('No trades this week.');
    expect(renderWeeklyBrief(r, NOTIFY.timeZone)).toContain('No trades this week.');
  });
});

describe('second-pool watch from the census', () => {
  const T = '0x1111111111111111111111111111111111111111';
  async function withCensus(secondEth: bigint, launchEth: bigint, liquidity: bigint): Promise<Db> {
    const db = await stretched();
    const insertPool = db.prepare('INSERT INTO census_pools VALUES (?, ?, ?, ?, ?, ?, ?)');
    insertPool.run('0xaa', T, 0, 200, KELD_PLAN.hook.toLowerCase(), LAUNCH, 'launch');
    insertPool.run('0xbb', T, 3000, 60, '0x0000000000000000000000000000000000000000', LAUNCH + 10, 'second');
    insertPool.run('0xcc', T, 600_000, 200, '0x0000000000000000000000000000000000000000', LAUNCH + 10, 'second'); // 60% fee: not a candidate
    const sw = db.prepare('INSERT INTO census_swaps VALUES (?, ?, 0, ?, ?, ?)');
    const q96 = 1n << 96n;
    sw.run('0xaa', LAUNCH + 700, launchEth.toString(), '1', q96.toString());
    sw.run('0xbb', LAUNCH + 701, secondEth.toString(), liquidity.toString(), q96.toString()); // √P = 1: liquidity in ETH = L
    sw.run('0xcc', LAUNCH + 702, (100n * 10n ** 18n).toString(), '1', q96.toString());
    setMeta(db, 'census_scanned_block', String(LAUNCH + 2069));
    return db;
  }
  const at = new Date('2026-12-15T08:30:00Z');

  it('is met when a cheap second pool takes enough of its token\'s trading with enough liquidity', async () => {
    const r = buildWeeklyReview(await withCensus(2n * 10n ** 18n, 8n * 10n ** 18n, 3n * 10n ** 18n), { at, config: CONFIG });
    expect(r.watch.routing).toMatchObject({ current: true, secondPools: 1, met: true });
    expect(r.watch.routing.pools[0]).toMatchObject({ poolId: '0xbb', sharePercent: '20.00', liquidityEth: '3.000000', feePercent: '0.30', qualifies: true });
    expect(r.reasons).toEqual([]);
  });

  it('is not met with too little liquidity or too small a share', async () => {
    expect(buildWeeklyReview(await withCensus(2n * 10n ** 18n, 8n * 10n ** 18n, 10n ** 17n), { at, config: CONFIG }).watch.routing.met).toBe(false);
    expect(buildWeeklyReview(await withCensus(10n ** 17n, 8n * 10n ** 18n, 3n * 10n ** 18n), { at, config: CONFIG }).watch.routing.met).toBe(false);
  });

  it('does not count liquidity that is added and removed around a single trade', async () => {
    const db = await withCensus(2n * 10n ** 18n, 8n * 10n ** 18n, 50n * 10n ** 18n);
    db.prepare('INSERT INTO census_swaps VALUES (?, ?, 0, ?, ?, ?)').run('0xbb', LAUNCH + 705, '0', '0', (1n << 96n).toString()); // the next swap sees none
    const r = buildWeeklyReview(db, { at, config: CONFIG });
    expect(r.watch.routing.pools[0]).toMatchObject({ liquidityEth: '0.000000', qualifies: false });
    expect(r.watch.routing.met).toBe(false);
  });

  it('says unknown when the census is behind the week', async () => {
    const db = await withCensus(2n * 10n ** 18n, 8n * 10n ** 18n, 3n * 10n ** 18n);
    setMeta(db, 'census_scanned_block', String(LAUNCH + 100));
    const r = buildWeeklyReview(db, { at, config: CONFIG });
    expect(r.watch.routing.met).toBeNull();
    expect(r.reasons[0]).toMatch(/census reaches block .* before the end of the week/);
  });
});

// ---- census against a fake chain

const PM = KELD_PLAN.poolManager;
const ETH = '0x0000000000000000000000000000000000000000' as Address;
let txn = 0;
function raw(block: number, logIndex: number, topics: Hex[], data: Hex): RawLog {
  const h = keccak256(toHex(`tx${txn++}`));
  return { blockNumber: String(block), logIndex, blockHash: keccak256(toHex(`b${block}`)), transactionHash: h, transactionIndex: 0, address: PM, topics, data };
}
function init(block: number, id: Hex, token: Address, fee: number, hooks: Address): RawLog {
  const topics = encodeEventTopics({ abi: [initializeEvent], eventName: 'Initialize', args: { id, currency0: ETH, currency1: token } }) as Hex[];
  const data = encodeAbiParameters([{ type: 'uint24' }, { type: 'int24' }, { type: 'address' }, { type: 'uint160' }, { type: 'int24' }], [fee, 200, hooks, 1n << 96n, 0]);
  return raw(block, 0, topics, data);
}
function swap(block: number, id: Hex, amount0: bigint, liquidity: bigint): RawLog {
  const topics = encodeEventTopics({ abi: [swapEvent], eventName: 'Swap', args: { id, sender: ETH } }) as Hex[];
  const data = encodeAbiParameters(
    [{ type: 'int128' }, { type: 'int128' }, { type: 'uint160' }, { type: 'uint128' }, { type: 'int24' }, { type: 'uint24' }],
    [amount0, -amount0, 1n << 96n, liquidity, 0, 3000],
  );
  return raw(block, 1, topics, data);
}

describe('second-pool census', () => {
  const id = (n: number) => keccak256(toHex(`pool${n}`));
  const T1 = getAddress('0x2222222222222222222222222222222222222222');
  const T9 = getAddress('0x9999999999999999999999999999999999999999');
  const logs = [
    init(150, id(1), T1, 0, KELD_PLAN.hook), // launch pool of a Clanker token
    init(160, id(9), T9, 3000, ETH), // a token not launched with the hook: ignored
    init(200, id(2), T1, 3000, ETH), // second pool, 0.3%: tracked
    init(210, id(3), T1, 600_000, ETH), // second pool, 60%: stored, not tracked
    swap(205, id(2), 10n ** 18n, 5n), // in the same chunk as its pool's creation
    swap(250, id(1), -(5n * 10n ** 18n), 7n),
    swap(270, id(3), 10n ** 18n, 1n),
    swap(280, id(9), 10n ** 18n, 1n),
    swap(1500, id(2), 2n * 10n ** 18n, 6n),
  ];
  const chain = (maxRange?: bigint) => fakeHistory(logs, maxRange === undefined ? {} : { maxRange });

  it('starts at the configured block, keeps only Clanker tokens\' pools, and stores swaps of tracked pools only', async () => {
    const db = openDb(':memory:');
    setMeta(db, 'synced_block', '1000');
    const r = await updateCensus(db, chain(30n), KELD_PLAN, { fromBlock: 100n, chunkSize: 64n });
    expect(r).toMatchObject({ fromBlock: 100, toBlock: 1000, newLaunchPools: 1, newSecondPools: 2, newSwaps: 2, tracked: 2 });
    const pools = db.prepare('SELECT pool_id, kind, fee FROM census_pools ORDER BY block_number').all();
    expect(pools.map((p) => (p as { kind: string }).kind)).toEqual(['launch', 'second', 'second']);
    expect(trackedPools(db)).toEqual([id(1), id(2)].map((x) => x.toLowerCase()).sort());
    const swaps = db.prepare('SELECT pool_id, block_number, eth_abs, liquidity FROM census_swaps ORDER BY block_number').all() as { pool_id: string; block_number: number; eth_abs: string }[];
    expect(swaps.map((s) => [s.block_number, s.eth_abs])).toEqual([
      [205, '1000000000000000000'],
      [250, '5000000000000000000'],
    ]);
    // a later run continues from where it stopped and never runs ahead of the market's history
    expect((await updateCensus(db, chain(), KELD_PLAN, { fromBlock: 100n })).newSwaps).toBe(0);
    setMeta(db, 'synced_block', '2000');
    expect(await updateCensus(db, chain(), KELD_PLAN, { fromBlock: 100n })).toMatchObject({ fromBlock: 1001, toBlock: 2000, newSwaps: 1 });
  });

  it('refuses a log the provider decoded into something else, and needs the market history first', async () => {
    const db = openDb(':memory:');
    await expect(updateCensus(db, chain(), KELD_PLAN, { fromBlock: 100n })).rejects.toThrow(/run mavren sync first/);
    setMeta(db, 'synced_block', '1000');
    const bad = fakeHistory(logs, { tamper: (l) => ({ ...l, data: '0x00' }) });
    await expect(updateCensus(db, bad, KELD_PLAN, { fromBlock: 100n })).rejects.toThrow(/not a valid Initialize event/);
  });
});

describe('weekly sending (notify/3)', () => {
  it('is due from 08:00 UTC on Monday, once, and for a day after', () => {
    expect(NOTIFY.weeklyReviewHourUtc).toBe(8);
    expect(weeklyDue(EMPTY_STATE, NOTIFY, new Date('2027-01-04T07:59:00Z'), 1)).toBeNull();
    expect(weeklyDue(EMPTY_STATE, NOTIFY, new Date('2027-01-04T08:07:00Z'), 1)).toBe('2027-01-03');
    expect(weeklyDue({ ...EMPTY_STATE, lastWeekly: '2027-01-03' }, NOTIFY, new Date('2027-01-04T09:07:00Z'), 1)).toBeNull();
    expect(weeklyDue(EMPTY_STATE, NOTIFY, new Date('2027-01-05T07:59:00Z'), 1)).toBe('2027-01-03'); // catch-up after a missed run
    expect(weeklyDue(EMPTY_STATE, NOTIFY, new Date('2027-01-05T08:07:00Z'), 1)).toBeNull();
  });
});

describe('weekly from the command line', () => {
  async function dbFile(start = '2026-12-04T00:00:00Z', spacing = 600): Promise<{ dir: string; dbPath: string }> {
    const dir = mkdtempSync(join(tmpdir(), 'mavren-weekly-'));
    const dbPath = join(dir, 'keld.sqlite');
    const db = openDb(dbPath);
    await syncFixture(db);
    db.prepare('UPDATE blocks SET timestamp = ? + (block_number - ?) * ?').run(ts(start), LAUNCH, spacing);
    db.close();
    return { dir, dbPath };
  }

  it('mavren weekly saves the same JSON and text as the library builds', async () => {
    const { dir, dbPath } = await dbFile();
    const out = join(dir, 'weekly');
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await main(['weekly', '--db', dbPath, '--at', '2026-12-15T08:30:00Z', '--out', out])).toBe(0);
    write.mockRestore();
    expect(readdirSync(out).sort()).toEqual(['weekly-2026-12-13.json', 'weekly-2026-12-13.md']);
    const db = openDb(dbPath);
    const r = buildWeeklyReview(db, { at: new Date('2026-12-15T08:30:00Z'), config: CONFIG });
    db.close();
    expect(readFileSync(join(out, 'weekly-2026-12-13.json'), 'utf8')).toBe(JSON.stringify(r, null, 2) + '\n');
    expect(readFileSync(join(out, 'weekly-2026-12-13.md'), 'utf8')).toBe(renderWeekly(r));
    await expect(main(['weekly', '--strategy', 'hold'])).rejects.toMatchObject({ code: 'USAGE' });
    await expect(main(['report', '--weekly-config', 'x.json'])).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('notify sends the weekly review on Monday with the daily brief, archives it once, and not again that week', async () => {
    const { dir, dbPath } = await dbFile('2026-12-06T14:00:00Z', 320); // first trade 22:32 UTC on 6 Dec; the history ends at about 05:55 UTC on Monday 14 Dec
    const sent: string[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
      sent.push(JSON.parse(init.body).text as string);
      return { ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: 1 } }) };
    });
    vi.stubEnv('TELEGRAM_BOT_TOKEN', '123456:ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef');
    vi.stubEnv('TELEGRAM_CHAT_ID', '1');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const archive = join(dir, 'daily-report');
    const args = ['notify', '--db', dbPath, '--state', join(dir, 'state.json'), '--archive', archive];
    expect(await main([...args, '--at', '2026-12-14T08:05:00Z'])).toBe(0);
    expect(err.mock.calls).toEqual([]);
    expect(sent).toHaveLength(2);
    // D-029: a report that is not VERIFIED has its reasons in the run log
    const lines = log.mock.calls.map((c) => String(c[0]));
    const status = lines.find((l) => l.startsWith('Report status '))!;
    expect(status).toBeDefined();
    expect(status).toMatch(/^Report status (DEGRADED|FAILED)/); // the history ended hours before, so the data is stale
    expect(lines.some((l) => l.startsWith('  reason: '))).toBe(true);
    expect(sent[1]).toContain('<b>KELD · Weekly review</b> · Mon 7 Dec – Sun 13 Dec');
    expect(readdirSync(archive).sort()).toEqual(['2026-12-14.json', '2026-12-14.md', 'weekly-2026-12-13.json', 'weekly-2026-12-13.md']);
    expect(JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8')).lastWeekly).toBe('2026-12-13');
    expect(await main([...args, '--at', '2026-12-14T09:05:00Z'])).toBe(0);
    expect(sent.filter((t) => t.includes('Weekly review'))).toHaveLength(1);
    // a broken weekly settings file never stops the daily work
    expect(await main([...args, '--at', '2026-12-15T08:05:00Z', '--weekly-config', join(dir, 'missing.json')])).toBe(0);
    expect(err.mock.calls.some((c) => String(c[0]).startsWith('The weekly review is skipped'))).toBe(true);
    expect(sent).toHaveLength(3); // the next day's brief only
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
});
