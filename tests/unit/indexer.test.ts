import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { getAddress, type Hex } from 'viem';
import { planFromPassport } from '../../src/indexer/plan.js';
import { computeStats } from '../../src/indexer/stats.js';
import { sync, type SyncOptions } from '../../src/indexer/sync.js';
import { openDb, type Db } from '../../src/store/db.js';
import { BALANCES, blockHash, fakeHistory, fakeOfficial, LogBuilder, PLAN, SUPPLY, syntheticMarket, TARGET, ZERO, type RawLog } from './helpers/fakeChain.js';

function run(db: Db, logs: RawLog[], extra: Partial<SyncOptions> = {}) {
  return sync({
    db,
    history: fakeHistory(logs),
    official: fakeOfficial({ hash: (n) => blockHash(n), balances: BALANCES }),
    plan: PLAN,
    target: TARGET,
    totalSupply: SUPPLY,
    chunkSize: 50_000n,
    ...extra,
  });
}

const check = (db: Db, id: string, toBlock?: bigint) => computeStats(db, toBlock === undefined ? {} : { toBlock }).checks.find((c) => c.id === id);

describe('history sync on a synthetic market', () => {
  it('downloads every stream, joins trades with tax, and passes all checks', async () => {
    const db = openDb(':memory:');
    const result = await run(db, syntheticMarket().logs);
    expect(result.syncedTo).toBe(130n);
    expect(result.streams).toBe(11); // 9 base streams + 2 escrow streams for the creator recipient

    const stats = computeStats(db);
    expect(stats.status).toBe('VERIFIED');
    expect(stats.checks.every((c) => c.status === 'pass')).toBe(true);
    expect(stats.swaps).toEqual({ total: 4, buys: 3, sells: 1, transactions: 3 });
    // buys: net 198 + 99 + 297, tax 2 + 1 + 3; sell: gross 100, tax 2
    expect(stats.volume.tax).toBe('0.000000000000000008');
    expect(stats.volume.buyGross).toBe('0.0000000000000006'); // 200 + 100 + 300 wei
    expect(stats.volume.sellGross).toBe('0.0000000000000001');
    expect(stats.volume.net).toBe(`0.000000000000000${198 + 99 + 297 + 98}`);
    expect(stats.holders.withBalance).toBe(3);
    expect(stats.escrow).toEqual([{ recipient: '0x00000000000000000000000000000000000000C0', credited: { count: 3, amount: '0.000000000000000004' }, claimed: { count: 1, amount: '0.000000000000000004' } }]);

    const rows = db.prepare('SELECT side, quote_net, quote_tax, quote_gross, token_amount FROM trades ORDER BY block_number, log_index').all();
    expect(rows.map((r) => ({ ...r }))).toEqual([
      { side: 'buy', quote_net: '198', quote_tax: '2', quote_gross: '200', token_amount: '50' },
      { side: 'sell', quote_net: '98', quote_tax: '2', quote_gross: '100', token_amount: '20' },
      { side: 'buy', quote_net: '99', quote_tax: '1', quote_gross: '100', token_amount: '10' },
      { side: 'buy', quote_net: '297', quote_tax: '3', quote_gross: '300', token_amount: '30' },
    ]);
  });

  it('is idempotent: syncing again to the same block adds nothing and keeps the digest', async () => {
    const db = openDb(':memory:');
    await run(db, syntheticMarket().logs);
    const before = computeStats(db).digest;
    const again = await run(db, syntheticMarket().logs);
    expect(again.newLogs).toBe(0);
    expect(computeStats(db).digest).toBe(before);
  });

  it('resumes after an interruption with an identical result', async () => {
    const straight = openDb(':memory:');
    await run(straight, syntheticMarket().logs, { chunkSize: 4n });

    const interrupted = openDb(':memory:');
    const first = await run(interrupted, syntheticMarket().logs, { chunkSize: 4n, stopAfterChunks: 7 });
    expect(first.interrupted).toBe(true);
    // a different chunk size on resume must not change the data
    await run(interrupted, syntheticMarket().logs, { chunkSize: 9n });
    expect(computeStats(interrupted).digest).toBe(computeStats(straight).digest);
    expect(computeStats(interrupted).status).toBe('VERIFIED');
  });

  it('halves the block range when the provider refuses a large one', async () => {
    const db = openDb(':memory:');
    const calls = { n: 0 };
    await run(db, syntheticMarket().logs, { history: fakeHistory(syntheticMarket().logs, { maxRange: 7n, calls }) });
    expect(computeStats(db).status).toBe('VERIFIED');
    expect(calls.n).toBeGreaterThan(11);
  });

  it('extends an existing database to a later block', async () => {
    const db = openDb(':memory:');
    await run(db, syntheticMarket().logs, { target: { number: 112n, hash: blockHash(112) }, official: fakeOfficial({ hash: (n) => blockHash(n), balances: { [PLAN.poolManager]: 970n, '0x00000000000000000000000000000000000000A1': 30n } }) });
    expect(computeStats(db).swaps.total).toBe(2);
    await run(db, syntheticMarket().logs);
    expect(computeStats(db).swaps.total).toBe(4);
    expect(computeStats(db).status).toBe('VERIFIED');
    // stats can still report the earlier range
    expect(computeStats(db, { toBlock: 112n }).swaps.total).toBe(2);
  });

  it('refuses to go backwards', async () => {
    const db = openDb(':memory:');
    await run(db, syntheticMarket().logs);
    await expect(run(db, syntheticMarket().logs, { target: { number: 120n, hash: blockHash(120) } })).rejects.toMatchObject({ code: 'USAGE' });
  });

  it('re-downloads after a chain reorganisation changes a checkpointed block', async () => {
    const db = openDb(':memory:');
    await run(db, syntheticMarket().logs, { target: { number: 112n, hash: blockHash(112) }, official: fakeOfficial({ hash: (n) => blockHash(n), balances: {} }) });
    const messages: string[] = [];
    // block 112 now has a different hash on the official chain
    const official = fakeOfficial({ hash: (n) => (n === 112n ? blockHash(n, 'reorg') : blockHash(n)), balances: BALANCES });
    const result = await run(db, syntheticMarket().logs, { official, log: (m) => messages.push(m) });
    expect(result.rolledBackTo).toBe(-1n);
    expect(messages.some((m) => m.includes('reorganisation'))).toBe(true);
    expect(computeStats(db).status).toBe('VERIFIED');
    expect(computeStats(db).swaps.total).toBe(4);
  });

  it('keeps one database per market', async () => {
    const db = openDb(':memory:');
    await run(db, syntheticMarket().logs);
    await expect(run(db, syntheticMarket().logs, { plan: { ...PLAN, poolId: ('0x' + '22'.repeat(32)) as Hex } })).rejects.toMatchObject({ code: 'STORE_ERROR' });
  });
});

describe('history sync fails closed on bad provider data', () => {
  it('rejects a log outside the requested block range', async () => {
    const db = openDb(':memory:');
    const history = fakeHistory(syntheticMarket().logs, { tamper: (l) => ({ ...l, blockNumber: '99' }) });
    await expect(run(db, syntheticMarket().logs, { history })).rejects.toMatchObject({ code: 'SYNC_ERROR' });
  });

  it('rejects a log that does not match the filter', async () => {
    const db = openDb(':memory:');
    const other = '0x' + '33'.repeat(32);
    const history = fakeHistory(syntheticMarket().logs, { tamper: (l) => (l.topics.length > 1 && l.address === PLAN.poolManager ? { ...l, topics: [l.topics[0]!, other as Hex, ...l.topics.slice(2)] } : l) });
    await expect(run(db, syntheticMarket().logs, { history })).rejects.toMatchObject({ code: 'SYNC_ERROR' });
  });

  it('rejects logs from one block with different block hashes', async () => {
    const db = openDb(':memory:');
    const history = fakeHistory(syntheticMarket().logs, { tamper: (l) => (l.address === PLAN.token && l.blockNumber === '105' ? { ...l, blockHash: blockHash(105, 'fork') } : l) });
    await expect(run(db, syntheticMarket().logs, { history })).rejects.toMatchObject({ code: 'SYNC_ERROR' });
  });

  it('refuses to index a market whose passport did not verify', () => {
    expect(() => planFromPassport({ status: 'FAILED', market: { id: 'x' }, block: { number: 1n } } as never, { poolManager: PLAN.poolManager, hook: PLAN.hook, feeEscrow: PLAN.feeEscrow })).toThrow(/refusing to index/);
  });
});

describe('history checks catch data problems', () => {
  it('a swap without its Trade event', async () => {
    const db = openDb(':memory:');
    const logs = syntheticMarket().logs.filter((l, i, all) => !(l.address === PLAN.hook && i === all.findIndex((x) => x.address === PLAN.hook)));
    await run(db, logs);
    expect(check(db, 'swaps-match-trade-events')?.status).toBe('fail');
  });

  it('tax that does not match the credits', async () => {
    const db = openDb(':memory:');
    const b = syntheticMarket().swap(126, 'bad-tax', -99n, 1n).trade(126, 'bad-tax', 1n).credits(126, 'bad-tax', 1n, 1n);
    await run(db, b.logs);
    expect(check(db, 'tax-matches-credits')?.status).toBe('fail');
  });

  it('liquidity added after launch', async () => {
    const db = openDb(':memory:');
    await run(db, syntheticMarket().liquidity(127, 'add').logs);
    const c = check(db, 'liquidity-locked-history');
    expect(c?.status).toBe('fail');
    expect(c?.detail).toContain('block 127');
  });

  it('a missing transfer', async () => {
    const db = openDb(':memory:');
    const logs = syntheticMarket().logs.filter((l) => !(l.address === PLAN.token && l.blockNumber === '105'));
    await run(db, logs);
    expect(check(db, 'no-negative-balances')?.status).toBe('fail');
    expect(check(db, 'holders-match-chain')?.status).toBe('fail');
  });

  it('a wrong total supply', async () => {
    const db = openDb(':memory:');
    await run(db, syntheticMarket().logs, { totalSupply: SUPPLY + 1n });
    expect(check(db, 'balances-sum-to-supply')?.status).toBe('fail');
  });

  it('a swap with the wrong direction', async () => {
    const db = openDb(':memory:');
    await run(db, new LogBuilder().transfer(100, 'launch', ZERO, PLAN.poolManager, SUPPLY).swap(105, 'odd', -10n, -10n).trade(105, 'odd', 0n).logs, {
      official: fakeOfficial({ hash: (n) => blockHash(n), balances: { [PLAN.poolManager]: SUPPLY } }),
    });
    expect(check(db, 'swap-direction-consistent')?.status).toBe('fail');
  });
});

describe('history sync on real KELD data (recorded)', () => {
  const fixture = JSON.parse(readFileSync('tests/fixtures/keld-history-67823431-67825500.json', 'utf8')) as {
    target: { number: string; hash: Hex };
    totalSupply: string;
    balanceOf: Record<string, string>;
    logs: RawLog[];
  };
  const KELD_PLAN = {
    marketId: 'keld-base',
    chainId: 8453,
    poolId: '0x4698741c069992ea96a34df45c73ad6b9e46741cb3b8d72bbb88575837baac97' as Hex,
    launchBlock: 67823431n,
    token: getAddress('0xc9aC8ABB30A5b390433DF02f285BB771fb2fCccC'),
    tokenIsCurrency0: false,
    quoteCurrency: getAddress('0x0000000000000000000000000000000000000000'),
    poolManager: getAddress('0x498581fF718922c3f8e6A244956aF099B2652b2b'),
    hook: getAddress('0x5E320eA6278107968C119942E57d876c5F922AcC'),
    feeEscrow: getAddress('0x5dd237d1f716C65426CCd2FAe82B95109825FA61'),
  };

  async function syncFixture(db: Db) {
    return sync({
      db,
      history: fakeHistory(fixture.logs),
      official: fakeOfficial({
        hash: (n) => (n === BigInt(fixture.target.number) ? fixture.target.hash : blockHash(n)),
        balances: Object.fromEntries(Object.entries(fixture.balanceOf).map(([k, v]) => [getAddress(k), BigInt(v)])),
      }),
      plan: KELD_PLAN,
      target: { number: BigInt(fixture.target.number), hash: fixture.target.hash },
      totalSupply: BigInt(fixture.totalSupply),
    });
  }

  it('passes every check, including balanceOf on the chain for the top 10 holders', async () => {
    const db = openDb(':memory:');
    await syncFixture(db);
    const stats = computeStats(db);
    expect(stats.checks.filter((c) => c.status === 'fail')).toEqual([]);
    expect(stats.status).toBe('VERIFIED');
    expect(stats.liquidityChanges).toHaveLength(1);
    expect(stats.liquidityChanges[0]!.block).toBe('67823431');
  });

  it('reproduces the two hand-checked trades: tax excluded on buys, included on sells', async () => {
    const db = openDb(':memory:');
    await syncFixture(db);
    const get = (tx: string) => ({ ...(db.prepare('SELECT side, quote_net, quote_tax, quote_gross FROM trades WHERE tx_hash = ?').get(tx) as object) });
    // Buy 0x250b…e23a: Swap amount0 = −0.013068 ETH, Trade fee 0.000132 ETH = 1% of 0.0132 gross
    expect(get('0x250b1be72e16bc85db8520d0f7f69bbfe40b9317da59fd56028327fa7bf6e23a')).toEqual({
      side: 'buy',
      quote_net: '13068000000000001',
      quote_tax: '132000000000000',
      quote_gross: '13200000000000001',
    });
    // Sell 0xc811…924c: Swap amount0 = 0.068607634768055740 ETH including tax 0.000686076347680557
    expect(get('0xc811baaf25f56810ee3b5edf627e947782b80dce73de39c74a09a6ff89a5924c')).toEqual({
      side: 'sell',
      quote_net: '67921558420375183',
      quote_tax: '686076347680557',
      quote_gross: '68607634768055740',
    });
  });

  it('every trade pays exactly 1% of gross, split equally between Clanker and the creator side', async () => {
    const db = openDb(':memory:');
    await syncFixture(db);
    const trades = db.prepare('SELECT quote_tax, quote_gross FROM trades').all() as { quote_tax: string; quote_gross: string }[];
    expect(trades.length).toBeGreaterThan(20);
    for (const t of trades) {
      const diff = BigInt(t.quote_tax) - BigInt(t.quote_gross) / 100n;
      expect(diff >= -1n && diff <= 1n).toBe(true);
    }
    const s = computeStats(db);
    expect(Math.abs(Number(s.credits.protocol) - Number(s.credits.creator))).toBeLessThan(1e-15);
  });
});
