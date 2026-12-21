import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Address, Hex } from 'viem';
import { createReadOnlyChain } from '../../src/chain/readOnlyChain.js';
import { loadMarketConfig } from '../../src/config/market.js';
import { buildPassport } from '../../src/discovery/passport.js';
import { planFromPassport } from '../../src/indexer/plan.js';
import { computeStats } from '../../src/indexer/stats.js';
import { sync } from '../../src/indexer/sync.js';
import { clankerV5HookAbi } from '../../src/protocols/clanker-v5/abis.js';
import { openDb } from '../../src/store/db.js';
import { blockHash, fakeHistory, fakeOfficial, type RawLog } from '../unit/helpers/fakeChain.js';

// Opt-in: npm run test:live. Downloads KELD's launch period live and checks it against the recorded fixture.
describe('live: KELD trade history', () => {
  it('a live download of blocks 67823431–67825500 matches the recorded fixture exactly', { timeout: 300_000 }, async () => {
    const fixture = JSON.parse(readFileSync('tests/fixtures/keld-history-67823431-67825500.json', 'utf8')) as {
      target: { number: string; hash: Hex };
      totalSupply: string;
      balanceOf: Record<string, string>;
      logs: RawLog[];
    };
    const target = BigInt(fixture.target.number);
    const market = await loadMarketConfig('config/markets/keld-base.json');
    const official = createReadOnlyChain(process.env.MAVREN_RPC_URL || 'https://mainnet.base.org');
    const history = createReadOnlyChain(process.env.MAVREN_HISTORY_RPC_URL || 'https://base-rpc.publicnode.com', { minIntervalMs: 100 });

    const block = await official.getBlock({ blockNumber: target });
    expect(block.hash).toBe(fixture.target.hash);
    const passport = await buildPassport(official, market, { blockNumber: target });
    const feeEscrow = (await official.readContract({ address: market.contracts.clankerHook, abi: clankerV5HookAbi, functionName: 'feeEscrow', blockNumber: target })) as Address;
    const plan = planFromPassport(passport, { poolManager: market.contracts.uniswapPoolManager, hook: market.contracts.clankerHook, feeEscrow });

    const live = openDb(':memory:');
    await sync({ db: live, history, official, plan, target: { number: target, hash: block.hash }, totalSupply: passport.token.totalSupply });
    const liveStats = computeStats(live);
    expect(liveStats.status).toBe('VERIFIED');

    const recorded = openDb(':memory:');
    await sync({
      db: recorded,
      history: fakeHistory(fixture.logs),
      official: fakeOfficial({ hash: (n) => (n === target ? fixture.target.hash : blockHash(n)), balances: Object.fromEntries(Object.entries(fixture.balanceOf).map(([k, v]) => [k, BigInt(v)])) }),
      plan,
      target: { number: target, hash: fixture.target.hash },
      totalSupply: BigInt(fixture.totalSupply),
    });
    expect(liveStats.digest).toBe(computeStats(recorded).digest);
  });
});
