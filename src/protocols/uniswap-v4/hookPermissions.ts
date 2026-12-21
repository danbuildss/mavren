import type { Address } from 'viem';

/**
 * Uniswap V4 encodes a hook's permissions in the lowest 14 bits of its address
 * (v4-core `src/libraries/Hooks.sol`, BEFORE_INITIALIZE_FLAG = 1 << 13 … AFTER_REMOVE_LIQUIDITY_RETURNS_DELTA_FLAG = 1 << 0).
 * The PoolManager only calls the hook functions whose bit is set.
 */
export const HOOK_FLAGS = {
  beforeInitialize: 13,
  afterInitialize: 12,
  beforeAddLiquidity: 11,
  afterAddLiquidity: 10,
  beforeRemoveLiquidity: 9,
  afterRemoveLiquidity: 8,
  beforeSwap: 7,
  afterSwap: 6,
  beforeDonate: 5,
  afterDonate: 4,
  beforeSwapReturnDelta: 3,
  afterSwapReturnDelta: 2,
  afterAddLiquidityReturnDelta: 1,
  afterRemoveLiquidityReturnDelta: 0,
} as const;

export type HookPermissionName = keyof typeof HOOK_FLAGS;
export type HookPermissions = Record<HookPermissionName, boolean>;

export function decodeHookPermissions(hook: Address): HookPermissions {
  const bits = BigInt(hook);
  const result = {} as HookPermissions;
  for (const [name, bit] of Object.entries(HOOK_FLAGS) as [HookPermissionName, number][]) {
    result[name] = ((bits >> BigInt(bit)) & 1n) === 1n;
  }
  return result;
}

export function samePermissions(a: HookPermissions, b: Partial<Record<string, unknown>>): boolean {
  return (Object.keys(HOOK_FLAGS) as HookPermissionName[]).every((name) => a[name] === b[name]);
}
