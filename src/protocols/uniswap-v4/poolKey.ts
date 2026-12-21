import { encodeAbiParameters, getAddress, keccak256, type Address, type Hex } from 'viem';

/** Uniswap V4 PoolKey (v4-core `src/types/PoolKey.sol`). */
export interface PoolKey {
  currency0: Address;
  currency1: Address;
  fee: number;
  tickSpacing: number;
  hooks: Address;
}

/** PoolId = keccak256(abi.encode(poolKey)), as in v4-core `PoolIdLibrary.toId`. */
export function computePoolId(key: PoolKey): Hex {
  return keccak256(
    encodeAbiParameters(
      [
        { type: 'address' },
        { type: 'address' },
        { type: 'uint24' },
        { type: 'int24' },
        { type: 'address' },
      ],
      [getAddress(key.currency0), getAddress(key.currency1), key.fee, key.tickSpacing, getAddress(key.hooks)],
    ),
  );
}

/** V4 requires currency0 < currency1 (native ETH is address zero, so it is always currency0). */
export function isSortedPoolKey(key: PoolKey): boolean {
  return BigInt(key.currency0) < BigInt(key.currency1);
}
