import { describe, expect, it } from 'vitest';
import { usdAnswerConsistent, USD_PROXY_DELAY_ALLOWANCE_SECONDS } from '../../src/indexer/onlineChecks.js';
import { localTime, plainReasons, readText, renderAlert, renderBrief, renderStatusNotice, watchList } from '../../src/notify/messages.js';
import { walletStory } from '../../src/report/wallets.js';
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

  it('grouped alerts summarise buyers and name sellers with short, linked addresses', async () => {
    const r = await report();
    const due = [
      { id: 'holder-change' as const, text: '', facts: { address: '0x1111111111111111111111111111111111111111', changePercentOfSupply: '1.5000' } },
      { id: 'holder-change' as const, text: '', facts: { address: '0x2222222222222222222222222222222222222222', changePercentOfSupply: '3.2500' } },
      { id: 'holder-change' as const, text: '', facts: { address: '0x3333333333333333333333333333333333333333', changePercentOfSupply: '-2.0000' } },
      { id: 'claim' as const, text: '', facts: { amount: '0.392064961492953879' } },
    ];
    const t = renderAlert(r, due, TZ);
    expect(t).toContain('<b>A large holder sold 2.0% of all tokens.</b>\n<a href="https://basescan.org/address/0x3333333333333333333333333333333333333333">0x3333…3333</a>');
    expect(t).toContain('2 wallets each bought more than 1% of all tokens (largest: <a href="https://basescan.org/address/0x2222222222222222222222222222222222222222">0x2222…2222</a>, 3.3%).');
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

describe('wallet stories and the market read (market-read/1)', () => {
  const PM = '0x498581fF718922c3f8e6A244956aF099B2652b2b';
  const W = '0x1111111111111111111111111111111111111111';
  const F = '0x2222222222222222222222222222222222222222';
  const E18 = 10n ** 18n;
  const plan = { poolManager: PM, hook: '0x5E320eA6278107968C119942E57d876c5F922AcC', feeEscrow: '0x5dd237d1f716C65426CCd2FAe82B95109825FA61', token: '0xc9aC8ABB30A5b390433DF02f285BB771fb2fCccC', tokenDecimals: 18, quoteDecimals: 18, tokenIsCurrency0: false } as never;

  function db(): Db {
    const d = openDb(':memory:');
    const log = d.prepare("INSERT INTO logs (block_number, log_index, block_hash, tx_hash, tx_index, address, stream, event, topics, data, args) VALUES (?, ?, '0x', ?, 0, '0xtoken', 'token:Transfer', 'Transfer', '[]', '0x', ?)");
    const trade = d.prepare("INSERT INTO trades VALUES (?, 1, ?, ?, ?, '0', ?, ?, '79228162514264337593543950336', 0, '0x', '0x', '0x')");
    const block = d.prepare("INSERT INTO blocks VALUES (?, '0x', ?)");
    // W buys 100 tokens for 1 ETH, sells 50 for 1.5 ETH and 50 for 1 ETH; F receives 40 tokens by transfer from W's earlier buy… (separate source)
    const rows: [number, string, string, string, bigint, ['buy' | 'sell', bigint] | null][] = [
      [10, '0xa', PM, W, 100n * E18, ['buy', 1n * E18]],
      [20, '0xb', W, PM, 50n * E18, ['sell', 15n * E18 / 10n]],
      [30, '0xc', W, PM, 50n * E18, ['sell', 1n * E18]],
      [40, '0xd', '0x3333333333333333333333333333333333333333', F, 40n * E18, null],
    ];
    for (const [b, tx, from, to, v, t] of rows) {
      block.run(b, 1_800_000_000 + b * 3600);
      log.run(b, 0, tx, JSON.stringify({ from, to, value: v.toString() }));
      if (t) trade.run(b, tx, t[0], t[1].toString(), t[1].toString(), v.toString());
    }
    return d;
  }

  it('a buyer who sold out: cost, proceeds, multiple, dates', () => {
    const s = walletStory(db(), plan, W, 100, 1000n * E18);
    expect(s.bought).toMatchObject({ tokens: '100', eth: '1.000000', trades: 1, percentOfSupply: '10.00' });
    expect(s.sold).toMatchObject({ tokens: '100', eth: '2.500000', trades: 2 });
    expect(s.multiple).toBe('2.50');
    expect(s.exited).toBe(true);
    expect(s.costRecovered).toBe(true);
    expect(s.firstSeen).toBe(new Date((1_800_000_000 + 10 * 3600) * 1000).toISOString());
  });

  it('a wallet that only received tokens: no cost, the source named', () => {
    const s = walletStory(db(), plan, F, 100, 1000n * E18);
    expect(s.bought.trades).toBe(0);
    expect(s.multiple).toBeNull();
    expect(s.transferredIn).toBe('40');
    expect(s.mainSource).toBe('0x3333333333333333333333333333333333333333');
  });

  it('the story is as of the block asked for', () => {
    const s = walletStory(db(), plan, W, 25, 1000n * E18);
    expect(s.balance).toBe('50');
    expect(s.multiple).toBe('3.00');
    expect(s.exited).toBe(false);
  });

  it('the read on real KELD history: too early without a 24h comparison', async () => {
    const r = await report();
    expect(r.read.methodology).toBe('market-read/1');
    expect(r.read.phase).toBe('too-early');
    expect(readText(r)).toBe('Too early to tell: less than a day of history.');
  });

  it('phase wording and the watch list follow the fixed rules', async () => {
    const r = await report();
    r.read = { ...r.read, phase: 'momentum', newBuyerSharePercent: '92', profitTakers24h: 10, exits24h: 29, top10New48h: 8 };
    r.price.change24hPercent = '261.0';
    r.previous = { priceEth: '0.000000006', priceUsd: '0.00000868', volume24hEth: '1', volume24hUsd: null, trades: 1, holders: 1, top10PercentOfCirculating: '73' };
    r.holders.top10PercentOfCirculating = '51.2';
    expect(readText(r)).toBe('Momentum: new wallets are driving the price (92% of buying came from wallets new in the last 48 hours). Early buyers are starting to take profits: 10 sold at 1.5× their cost or more, and 29 sellers sold everything.');
    expect(watchList(r)).toEqual([
      'Whether the new large holders keep holding: 8 of the top 10 arrived in the last 48 hours.',
      "Whether the price holds above yesterday's level ($0.00000868).",
      'The top 10 own 51%: a sale by any one of them moves the price.',
    ]);
  });
});
