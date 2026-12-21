import { describe, expect, it } from 'vitest';
import { createReadOnlyChain } from '../../src/chain/readOnlyChain.js';
import { loadMarketConfig } from '../../src/config/market.js';
import { buildPassport } from '../../src/discovery/passport.js';

// Opt-in: npm run test:live (needs network; uses MAVREN_RPC_URL or the public Base RPC).
describe('live: KELD market passport', () => {
  it('verifies at a pinned historical block and at the latest block', { timeout: 180_000 }, async () => {
    const market = await loadMarketConfig('config/markets/keld-base.json');
    const chain = createReadOnlyChain(process.env.MAVREN_RPC_URL || 'https://mainnet.base.org');
    const pinned = await buildPassport(chain, market, { blockNumber: 73300293n });
    expect(pinned.status).toBe('VERIFIED');
    expect(pinned.pool.poolId).toBe('0x4698741c069992ea96a34df45c73ad6b9e46741cb3b8d72bbb88575837baac97');
    const latest = await buildPassport(chain, market);
    expect(latest.status).toBe('VERIFIED');
    expect(latest.block.number > pinned.block.number).toBe(true);
  });
});
