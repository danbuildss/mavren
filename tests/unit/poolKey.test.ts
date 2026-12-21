import { describe, expect, it } from 'vitest';
import { computePoolId, isSortedPoolKey, type PoolKey } from '../../src/protocols/uniswap-v4/poolKey.js';

// KELD's PoolKey, taken from the PoolManager Initialize event in launch tx
// 0x6dfe0e4869ac24b778359eec829576125a1882ab9eb3c027d2169f16d1220a43 (Base block 67823431).
const keldKey: PoolKey = {
  currency0: '0x0000000000000000000000000000000000000000',
  currency1: '0xc9aC8ABB30A5b390433DF02f285BB771fb2fCccC',
  fee: 0,
  tickSpacing: 200,
  hooks: '0x5E320eA6278107968C119942E57d876c5F922AcC',
};

describe('computePoolId', () => {
  it('reproduces the KELD pool ID stored by the Clanker factory', () => {
    expect(computePoolId(keldKey)).toBe('0x4698741c069992ea96a34df45c73ad6b9e46741cb3b8d72bbb88575837baac97');
  });

  it('is case-insensitive for addresses', () => {
    expect(computePoolId({ ...keldKey, currency1: keldKey.currency1.toLowerCase() as `0x${string}` })).toBe(computePoolId(keldKey));
  });

  it('changes when any field changes', () => {
    const base = computePoolId(keldKey);
    expect(computePoolId({ ...keldKey, fee: 3000 })).not.toBe(base);
    expect(computePoolId({ ...keldKey, tickSpacing: 60 })).not.toBe(base);
    expect(computePoolId({ ...keldKey, hooks: '0x0000000000000000000000000000000000000000' })).not.toBe(base);
  });
});

describe('isSortedPoolKey', () => {
  it('accepts native ETH as currency0', () => expect(isSortedPoolKey(keldKey)).toBe(true));
  it('rejects reversed currencies', () =>
    expect(isSortedPoolKey({ ...keldKey, currency0: keldKey.currency1, currency1: keldKey.currency0 })).toBe(false));
});
