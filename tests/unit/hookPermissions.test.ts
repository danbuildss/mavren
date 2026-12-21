import { describe, expect, it } from 'vitest';
import { decodeHookPermissions, HOOK_FLAGS, samePermissions } from '../../src/protocols/uniswap-v4/hookPermissions.js';

describe('decodeHookPermissions', () => {
  it('decodes the Clanker V5 hook address (…2AcC = 0b10_1010_1100_1100)', () => {
    const p = decodeHookPermissions('0x5E320eA6278107968C119942E57d876c5F922AcC');
    const on = Object.entries(p).filter(([, v]) => v).map(([k]) => k).sort();
    expect(on).toEqual(
      ['afterSwap', 'afterSwapReturnDelta', 'beforeAddLiquidity', 'beforeInitialize', 'beforeRemoveLiquidity', 'beforeSwap', 'beforeSwapReturnDelta'].sort(),
    );
  });

  it('decodes an address with no flags as all false', () => {
    const p = decodeHookPermissions('0x0000000000000000000000000000000000000000');
    expect(Object.values(p).every((v) => v === false)).toBe(true);
  });

  it('decodes an address with all 14 flags as all true', () => {
    const p = decodeHookPermissions('0x0000000000000000000000000000000000003fff');
    expect(Object.values(p).every((v) => v === true)).toBe(true);
    expect(Object.keys(p)).toHaveLength(14);
  });

  it('uses the bit positions from v4-core Hooks.sol', () => {
    expect(HOOK_FLAGS.beforeInitialize).toBe(13);
    expect(HOOK_FLAGS.beforeAddLiquidity).toBe(11);
    expect(HOOK_FLAGS.beforeRemoveLiquidity).toBe(9);
    expect(HOOK_FLAGS.afterRemoveLiquidityReturnDelta).toBe(0);
  });
});

describe('samePermissions', () => {
  it('detects a single differing flag', () => {
    const p = decodeHookPermissions('0x5E320eA6278107968C119942E57d876c5F922AcC');
    expect(samePermissions(p, { ...p })).toBe(true);
    expect(samePermissions(p, { ...p, beforeAddLiquidity: false })).toBe(false);
  });
});
