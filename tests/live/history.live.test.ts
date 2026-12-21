import { describe, expect, it } from 'vitest';
import type { Address } from 'viem';
import { createReadOnlyChain } from '../../src/chain/readOnlyChain.js';
import { loadMarketConfig } from '../../src/config/market.js';
import { buildPassport } from '../../src/discovery/passport.js';
import { planFromPassport } from '../../src/indexer/plan.js';
import { computeStats } from '../../src/indexer/stats.js';
import { resolveUsdFeed } from '../../src/indexer/onlineChecks.js';
import { sync } from '../../src/indexer/sync.js';
import { feedProxyAbi } from '../../src/protocols/chainlink/abis.js';
import { clankerV5HookAbi } from '../../src/protocols/clanker-v5/abis.js';
import { openDb } from '../../src/store/db.js';
import { computeMetrics } from '../../src/metrics/market.js';
import { fixture, KELD_PLAN, syncFixture } from '../unit/helpers/keldFixture.js';

// Opt-in: npm run test:live. Downloads KELD's launch period live and checks it against the recorded fixture.
describe('live: KELD trade history', () => {
  it('a live download of blocks 67823431–67825500 matches the recorded fixture exactly', { timeout: 300_000 }, async () => {
    const target = BigInt(fixture.target.number);
    const market = await loadMarketConfig('config/markets/keld-base.json');
    const official = createReadOnlyChain(process.env.MAVREN_RPC_URL || 'https://mainnet.base.org');
    const history = createReadOnlyChain(process.env.MAVREN_HISTORY_RPC_URL || 'https://base-rpc.publicnode.com', { minIntervalMs: 100 });

    const block = await official.getBlock({ blockNumber: target });
    expect(block.hash).toBe(fixture.target.hash);
    const passport = await buildPassport(official, market, { blockNumber: target });
    const feeEscrow = (await official.readContract({ address: market.contracts.clankerHook, abi: clankerV5HookAbi, functionName: 'feeEscrow', blockNumber: target })) as Address;
    const plan = planFromPassport(passport, { poolManager: market.contracts.uniswapPoolManager, stateView: market.contracts.uniswapStateView, hook: market.contracts.clankerHook, feeEscrow });

    const live = openDb(':memory:');
    await sync({ db: live, history, official, plan, target: { number: target, hash: block.hash }, totalSupply: passport.token.totalSupply });
    const liveStats = computeStats(live);
    expect(liveStats.status).toBe('VERIFIED');

    // The plan built live from the chain equals the constants the offline tests use.
    expect(plan).toEqual(KELD_PLAN);
    // The live pool model replays every swap and its state equals StateView onchain.
    const metrics = computeMetrics(live);
    expect(metrics.checks.filter((c) => c.status === 'fail')).toEqual([]);
    expect(metrics.status).toBe('VERIFIED');

    const recorded = openDb(':memory:');
    await syncFixture(recorded);
    expect(liveStats.digest).toBe(computeStats(recorded).digest);
  });

  it('the Chainlink ETH/USD feed resolves to the expected aggregator, and its latest answer is fresh', { timeout: 60_000 }, async () => {
    const market = await loadMarketConfig('config/markets/keld-base.json');
    const official = createReadOnlyChain(process.env.MAVREN_RPC_URL || 'https://mainnet.base.org');
    const latest = await official.getBlock({ blockTag: 'finalized' });
    const feed = await resolveUsdFeed(official, market.usdFeed!, latest.number);
    expect(feed).toMatchObject({ aggregator: '0x05c84a58FE042275b37db038bAAcD15F410c7bB0', decimals: 8, description: 'ETH / USD' });
    const [, answer, , updatedAt] = (await official.readContract({ address: feed.proxy, abi: feedProxyAbi, functionName: 'latestRoundData', blockNumber: latest.number })) as readonly [bigint, bigint, bigint, bigint, bigint];
    expect(answer).toBeGreaterThan(0n);
    expect(latest.timestamp - updatedAt).toBeLessThanOrEqual(BigInt(feed.heartbeatSeconds));
  });
});
