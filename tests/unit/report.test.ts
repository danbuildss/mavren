import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { computeFees } from '../../src/fees/accounting.js';
import { computeMetrics, SAME_HOURS_VOLUME_ROW, SAME_MINUTE_PRICE_ROW } from '../../src/metrics/market.js';
import { buildDailyReport, DAY, loadThresholds, renderDailyReport, round, sig, type ReportThresholds } from '../../src/report/daily.js';
import { openDb, setMeta, type Db } from '../../src/store/db.js';
import { toReportJson } from '../../src/util/json.js';
import { fixture, syncFixture } from './helpers/keldFixture.js';

const THRESHOLDS = await loadThresholds('config/report-thresholds.json');
const TARGET_TS = Number(fixture.blocks[fixture.target.number]!.timestamp);
const fresh = new Date((TARGET_TS + 60) * 1000);

async function synced(): Promise<Db> {
  const db = openDb(':memory:');
  await syncFixture(db);
  return db;
}

function geckoSnapshot(db: Db, priceQuote: string, volumeUsd24h: string) {
  setMeta(
    db,
    'crosscheck_geckoterminal',
    JSON.stringify({ source: 'geckoterminal', url: 'x', fetchedAt: new Date((TARGET_TS + 30) * 1000).toISOString(), ok: true, pool: { priceUsd: '1', priceQuote, quoteUsd: '1', reserveUsd: '1', volumeUsd24h, buys24h: 1, sells24h: 1, uniqueTraders24h: null } }),
  );
}

describe('display rounding', () => {
  it('rounds half away from zero and to significant digits', () => {
    expect(round('1.23456', 2)).toBe('1.23');
    expect(round('1.235', 2)).toBe('1.24');
    expect(round('-1.235', 2)).toBe('-1.24');
    expect(round('-0.001', 2)).toBe('0.00');
    expect(round('596522883.029799', 0)).toBe('596522883');
    expect(sig('0.000000007826583838', 4)).toBe('0.000000007827');
    expect(sig('11581.52', 3)).toBe('11582');
    expect(sig('0', 4)).toBe('0');
  });
});

describe('daily report on real KELD history (recorded)', () => {
  it('is VERIFIED with fresh data, and its numbers are the same as metrics and fees', async () => {
    const db = await synced();
    const r = buildDailyReport(db, { at: fresh, thresholds: THRESHOLDS });
    const m = computeMetrics(db);
    const f = computeFees(db);
    expect(r.reasons).toEqual([]);
    expect(r.status).toBe('VERIFIED');
    expect(r.block).toEqual({ number: fixture.target.number, timestamp: new Date(TARGET_TS * 1000).toISOString(), dataAgeSeconds: 60 });
    expect(r.price).toMatchObject({ eth: m.price.quotePerToken, usd: m.price.usdPerToken });
    expect(r.marketCap.eth).toBe(m.valuation.fdvQuote);
    expect(r.volume24h).toMatchObject({ eth: m.volume[0]!.quoteGross, trades: m.volume[0]!.trades, traders: m.volume[0]!.uniqueWallets });
    expect(r.depth5.downEth).toBe(m.depth.find((d) => d.move === '-5%')!.quoteGross);
    expect(r.depth5.upEth).toBe(m.depth.find((d) => d.move === '+5%')!.quoteGross);
    expect(r.holders.count).toBe(m.holders.counts.holders);
    expect(r.creatorTax.unclaimedEth).toBe(f.totals.unclaimedThisMarket);
    expect(r.creatorTax.earnedAllEth).toBe(f.totals.earned);
    // less than a day of history: no 24h comparison
    expect(r.comparedWith).toBeNull();
    expect(r.price.change24hPercent).toBeNull();
    expect(r.checks.length).toBe(r.checks.filter((c) => c.status === 'pass').length);
  });

  it('gives a byte-identical report for the same data, block and time', async () => {
    const a = await synced();
    const b = await synced();
    const ra = buildDailyReport(a, { at: fresh, thresholds: THRESHOLDS });
    const rb = buildDailyReport(b, { at: fresh, thresholds: THRESHOLDS });
    expect(toReportJson(rb)).toBe(toReportJson(ra));
    expect(renderDailyReport(rb)).toBe(renderDailyReport(ra));
    expect(toReportJson(buildDailyReport(a, { at: fresh, thresholds: THRESHOLDS }))).toBe(toReportJson(ra));
  });

  it('is DEGRADED, not guessed, when the data is older than the limit (D-019)', async () => {
    const db = await synced();
    const r = buildDailyReport(db, { at: new Date((TARGET_TS + 3601) * 1000), thresholds: THRESHOLDS });
    expect(r.status).toBe('DEGRADED');
    expect(r.reasons).toEqual(['data is 3601 s old (limit 3600 s); run mavren sync']);
    expect(renderDailyReport(r)).toContain('status DEGRADED');
    // exactly at the limit is still fresh
    expect(buildDailyReport(db, { at: new Date((TARGET_TS + 3600) * 1000), thresholds: THRESHOLDS }).status).toBe('VERIFIED');
  });

  it('is FAILED, with the failed check named, when any source check fails', async () => {
    const db = await synced();
    db.prepare("DELETE FROM logs WHERE rowid = (SELECT rowid FROM logs WHERE stream LIKE 'escrow:Credited:%' ORDER BY block_number LIMIT 1)").run();
    const r = buildDailyReport(db, { at: fresh, thresholds: THRESHOLDS });
    expect(r.status).toBe('FAILED');
    expect(r.reasons.some((x) => x.startsWith('check failed: fees creator-credits-in-escrow'))).toBe(true);
    expect(renderDailyReport(r)).toContain('WARNING: a check failed');
  });

  it('refuses a report time before the report block', async () => {
    const db = await synced();
    expect(() => buildDailyReport(db, { at: new Date((TARGET_TS - 1) * 1000), thresholds: THRESHOLDS })).toThrow(/before block/);
  });

  it('GeckoTerminal agreement keeps VERIFIED; disagreement beyond tolerance gives DEGRADED but changes no number', async () => {
    const db = await synced();
    const m = computeMetrics(db);
    const vol = m.volume[0]!.usdGross ?? '1'; // the fixture may have no USD volume; then volume is not compared
    geckoSnapshot(db, m.price.quotePerToken, vol);
    const ok = buildDailyReport(db, { at: fresh, thresholds: THRESHOLDS });
    expect(ok.crossCheck).toMatchObject({ compared: true, priceDifferencePercent: '0.00', volume24hDifferencePercent: m.volume[0]!.usdGross === null ? null : '0.00' });
    expect(ok.status).toBe('VERIFIED');

    const off = (BigInt(m.price.quotePerToken.replace('.', '')) * 104n) / 100n; // 4% higher
    geckoSnapshot(db, `0.${off.toString().padStart(18, '0')}`, vol);
    const bad = buildDailyReport(db, { at: fresh, thresholds: THRESHOLDS });
    expect(bad.status).toBe('DEGRADED');
    expect(bad.reasons[0]).toMatch(/^GeckoTerminal's price differs by 4\.00% \(tolerance 3%\)$/);
    expect(bad.price).toEqual(ok.price);
  });

  it('D-023: GeckoTerminal is compared at the same minute and the same 24 full hours, not with its live snapshot', async () => {
    const db = await synced();
    const history = (closeQuote: string, volumeQuote: string) =>
      setMeta(
        db,
        'crosscheck_geckoterminal_history',
        JSON.stringify({ source: 'geckoterminal-ohlcv', fetchedAt: new Date((TARGET_TS + 1200) * 1000).toISOString(), blockTimestamp: TARGET_TS, ok: true, minute: { start: TARGET_TS - 120, closeQuote }, hours: { from: Math.floor(TARGET_TS / 3600) * 3600 - DAY, to: Math.floor(TARGET_TS / 3600) * 3600, volumeQuote, candles: 3 } }),
      );
    // a live snapshot 26% off, fetched 20 minutes after the block (the false caution of 2026-12-22)
    const m0 = computeMetrics(db);
    const live = (BigInt(m0.price.quotePerToken.replace('.', '')) * 126n) / 100n;
    setMeta(db, 'crosscheck_geckoterminal', JSON.stringify({ source: 'geckoterminal', url: 'x', fetchedAt: new Date((TARGET_TS + 1200) * 1000).toISOString(), ok: true, pool: { priceUsd: '1', priceQuote: `0.${live.toString().padStart(18, '0')}`, quoteUsd: '1', reserveUsd: '1', volumeUsd24h: '1', buys24h: 1, sells24h: 1, uniqueTraders24h: null } }));

    // only the live snapshot: not comparable (more than 300 s after the block), so no caution
    const onlyLive = buildDailyReport(db, { at: fresh, thresholds: THRESHOLDS });
    expect(onlyLive.crossCheck).toMatchObject({ compared: false });
    expect(onlyLive.status).toBe('VERIFIED');

    history('1', '1');
    const rows = computeMetrics(db).crossCheck!.rows;
    const mineP = rows.find((r) => r.item === SAME_MINUTE_PRICE_ROW)!.mavren!;
    const mineV = rows.find((r) => r.item === SAME_HOURS_VOLUME_ROW)!.mavren!;
    history(mineP, mineV);
    const same = buildDailyReport(db, { at: fresh, thresholds: THRESHOLDS });
    expect(same.crossCheck).toMatchObject({ compared: true, priceDifferencePercent: '0.00', volume24hDifferencePercent: Number(mineV) === 0 ? null : '0.00' });
    expect(same.status).toBe('VERIFIED');

    const off = (BigInt(mineP.replace('.', '')) * 104n) / 100n;
    history(`0.${off.toString().padStart(18, '0')}`, mineV);
    const bad = buildDailyReport(db, { at: fresh, thresholds: THRESHOLDS });
    expect(bad.status).toBe('DEGRADED');
    expect(bad.reasons[0]).toBe("GeckoTerminal's price differs by 4.00% (tolerance 3%)");
    expect(bad.price).toEqual(same.price);
  });

  it('a GeckoTerminal failure is noted but does not degrade', async () => {
    const db = await synced();
    setMeta(db, 'crosscheck_geckoterminal', JSON.stringify({ source: 'geckoterminal', url: 'x', fetchedAt: new Date((TARGET_TS + 30) * 1000).toISOString(), ok: false, error: 'HTTP 429' }));
    const r = buildDailyReport(db, { at: fresh, thresholds: THRESHOLDS });
    expect(r.crossCheck).toMatchObject({ compared: false, note: 'GeckoTerminal unavailable (HTTP 429)' });
    expect(r.status).toBe('VERIFIED');
  });

  it('computes 24h changes and notable items against the last block at or before the report time minus 24h', async () => {
    const db = await synced();
    // compare with a block shortly after launch; allow old data for this test
    const mid = Object.entries(fixture.blocks)
      .map(([n, b]) => ({ n: Number(n), ts: Number(b.timestamp) }))
      .sort((x, y) => x.n - y.n)
      .find((b) => b.ts > TARGET_TS - 300 && b.ts < TARGET_TS - 60)!;
    const loose: ReportThresholds = { ...THRESHOLDS, status: { ...THRESHOLDS.status, maxDataAgeSeconds: 10 * DAY }, notable: { priceMove24hPercent: 0.0001, depthDrop24hPercent: 0.0001, holderChangePercentOfSupply: 0.5 } };
    const r = buildDailyReport(db, { at: new Date((mid.ts + DAY) * 1000), thresholds: loose });
    expect(r.comparedWith!.number).toBe(String(mid.n));
    const before = computeMetrics(db, { toBlock: BigInt(mid.n) });
    const now = computeMetrics(db);
    const p0 = BigInt(before.price.quotePerToken.replace('.', ''));
    const p1 = BigInt(now.price.quotePerToken.replace('.', ''));
    expect(r.price.change24hPercent).not.toBeNull();
    // same sign and magnitude as the raw prices (4 decimals)
    expect(Math.abs(Number(r.price.change24hPercent) - (Number(p1 - p0) / Number(p0)) * 100)).toBeLessThan(0.0001);
    expect(r.holders.change24h).toBe(now.holders.counts.holders - before.holders.counts.holders);
    if (p1 !== p0) expect(r.notable.some((n) => n.id === 'price-move')).toBe(true);
    for (const n of r.notable.filter((x) => x.id === 'holder-change')) {
      expect(Math.abs(Number(n.facts.changePercentOfSupply))).toBeGreaterThanOrEqual(0.5);
    }
  });

  it('rejects an invalid thresholds file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mavren-'));
    const p = join(dir, 't.json');
    writeFileSync(p, JSON.stringify({ version: 'report-thresholds/2', status: {}, notable: {} }));
    await expect(loadThresholds(p)).rejects.toThrow(/not a valid report-thresholds\/2/);
    writeFileSync(p, JSON.stringify({ ...THRESHOLDS, version: 'report-thresholds/1' }));
    await expect(loadThresholds(p)).rejects.toThrow(/not a valid report-thresholds\/2/);
  });
});
