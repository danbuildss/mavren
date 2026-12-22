import { describe, expect, it } from 'vitest';
import { usdAnswerConsistent, USD_PROXY_DELAY_ALLOWANCE_SECONDS } from '../../src/indexer/onlineChecks.js';
import { localTime, plainReasons, renderAlert, renderBrief, renderStatusNotice } from '../../src/notify/messages.js';
import { buildDailyReport, loadThresholds, type DailyReport } from '../../src/report/daily.js';
import { openDb, type Db } from '../../src/store/db.js';
import { fixture, syncFixture } from './helpers/keldFixture.js';

const TZ = { offsetMinutes: 60, label: 'UTC+1' };
const THRESHOLDS = await loadThresholds('config/report-thresholds.json');
const TARGET_TS = Number(fixture.blocks[fixture.target.number]!.timestamp);

async function report(): Promise<DailyReport> {
  const db = openDb(':memory:');
  await syncFixture(db);
  return buildDailyReport(db, { at: new Date((TARGET_TS + 60) * 1000), thresholds: THRESHOLDS });
}

describe('founder-level messages (D-021)', () => {
  it('shows times in the founder\'s time zone', () => {
    expect(localTime('2026-12-22T07:30:00.000Z', TZ)).toEqual({ date: 'Tue 22 Dec', time: '08:30' });
    expect(localTime('2026-12-31T23:30:00.000Z', TZ)).toEqual({ date: 'Fri 1 Jan', time: '00:30' });
  });

  it('the daily brief is plain language with the key figures, a summary and the check result', async () => {
    const r = await report();
    const t = renderBrief(r, TZ);
    expect(t).toMatch(/^<b>KELD · Daily brief<\/b> · /);
    for (const s of ['<b>In short:</b>', '<b>Price</b>', '<b>Trading</b>', '<b>Liquidity</b>', '<b>Holders</b>', '<b>Creator fees</b>', 'Information, not advice.']) expect(t).toContain(s);
    expect(t).toContain(`all ${r.checks.length} checks passed`);
    expect(t).toContain('(UTC+1)');
    // never a full 42-character address in a founder message
    expect(t).not.toMatch(/0x[0-9a-fA-F]{40}/);
    // less than a day of history in the fixture
    expect(t).toContain('Not enough history yet for a 24-hour comparison.');
  });

  it('grouped alerts summarise buyers and name sellers with short addresses', async () => {
    const r = await report();
    const due = [
      { id: 'holder-change' as const, text: '', facts: { address: '0x1111111111111111111111111111111111111111', changePercentOfSupply: '1.5000' } },
      { id: 'holder-change' as const, text: '', facts: { address: '0x2222222222222222222222222222222222222222', changePercentOfSupply: '3.2500' } },
      { id: 'holder-change' as const, text: '', facts: { address: '0x3333333333333333333333333333333333333333', changePercentOfSupply: '-2.0000' } },
      { id: 'claim' as const, text: '', facts: { amount: '0.392064961492953879' } },
    ];
    const t = renderAlert(r, due, TZ);
    expect(t).toContain('A large holder sold more than 1% of all tokens: 0x3333…3333 (2.0%).');
    expect(t).toContain('2 wallets each picked up more than 1% of all tokens (largest: 3.3%).');
    expect(t).toContain('Creator fees were claimed: 0.3921 ETH.');
    expect(t.split('\n')[0]).toMatch(/^<b>KELD · Alert<\/b> · \d\d:\d\d \(UTC\+1\)$/);
  });

  it('system notices are separate from market news and explain reasons in plain words', async () => {
    const r = await report();
    r.status = 'FAILED';
    r.reasons = ['check failed: metrics usd-feed-consistent (answer 1, aggregator 0x05)', 'data is 4000 s old (limit 3600 s); run mavren sync', "GeckoTerminal's price differs by 4.00% (tolerance 3%)"];
    expect(plainReasons(r)).toEqual(['a safety check failed (metrics usd-feed-consistent)', 'the latest data is 67 minutes old', "GeckoTerminal's price differs from ours by 4.0%"]);
    const t = renderStatusNotice(r, TZ);
    expect(t).toContain('<b>Mavren · System notice</b> (not market news)');
    expect(t).toContain("I couldn&#39;t".replace('&#39;', "'"));
    expect(t).toContain('No action needed.');
  });

  it('escapes HTML from data', async () => {
    const r = await report();
    r.reasons = ['<script>'];
    r.status = 'DEGRADED';
    expect(renderStatusNotice(r, TZ)).toContain('&lt;script&gt;');
  });
});

describe('Chainlink proxy delay allowance', () => {
  function withRounds(rounds: { answer: bigint; updatedAt: bigint; block: number }[]): Db {
    const db = openDb(':memory:');
    const ins = db.prepare('INSERT INTO logs (block_number, log_index, block_hash, tx_hash, tx_index, address, stream, event, topics, data, args) VALUES (?, 0, ?, ?, 0, ?, ?, ?, ?, ?, ?)');
    for (const r of rounds) ins.run(r.block, '0x', `0x${r.block}`, '0xfeed', 'usd:AnswerUpdated', 'AnswerUpdated', '[]', '0x', JSON.stringify({ current: r.answer.toString(), updatedAt: r.updatedAt.toString(), roundId: '1' }));
    return db;
  }
  // the real case of 2026-12-22: round 26179 published 3.6 s before the checked block; the proxy still showed 26178
  const db = withRounds([
    { answer: 144995417613n, updatedAt: 1797922913n, block: 73662688 },
    { answer: 144704860000n, updatedAt: 1797923123n, block: 73663740 },
  ]);

  it('accepts the latest round', () => {
    expect(usdAnswerConsistent(db, 73663758, 1797923127n, { answer: 144704860000n, updatedAt: 1797923123n })).toEqual({ matches: true, pendingRounds: 0 });
  });
  it('accepts the previous round while the newest is younger than the allowance (the false FAILED of 2026-12-22)', () => {
    expect(usdAnswerConsistent(db, 73663758, 1797923127n, { answer: 144995417613n, updatedAt: 1797922913n })).toEqual({ matches: true, pendingRounds: 1 });
  });
  it('rejects the previous round once the newest is older than the allowance', () => {
    expect(usdAnswerConsistent(db, 73663758, 1797923123n + USD_PROXY_DELAY_ALLOWANCE_SECONDS, { answer: 144995417613n, updatedAt: 1797922913n }).matches).toBe(false);
  });
  it('rejects an answer that is not in the stored history', () => {
    expect(usdAnswerConsistent(db, 73663758, 1797923127n, { answer: 1n, updatedAt: 1797923123n }).matches).toBe(false);
  });
});
