import { parseAbi, parseAbiItem } from 'viem';

/** Written from v4-periphery `src/lens/StateView.sol` (read functions used by Mavren). */
export const stateViewAbi = parseAbi([
  'function getSlot0(bytes32 poolId) view returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)',
  'function getLiquidity(bytes32 poolId) view returns (uint128 liquidity)',
]);

/** Written from v4-core `src/interfaces/IPoolManager.sol`. */
export const initializeEvent = parseAbiItem(
  'event Initialize(bytes32 indexed id, address indexed currency0, address indexed currency1, uint24 fee, int24 tickSpacing, address hooks, uint160 sqrtPriceX96, int24 tick)',
);

export const erc20ReadAbi = parseAbi([
  'function name() view returns (string)',
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function totalSupply() view returns (uint256)',
]);

/** Written from v4-core `src/interfaces/IPoolManager.sol`. Amounts are from the swapper's side: negative = paid in. */
export const swapEvent = parseAbiItem(
  'event Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)',
);

/** Written from v4-core `src/interfaces/IPoolManager.sol`. */
export const modifyLiquidityEvent = parseAbiItem(
  'event ModifyLiquidity(bytes32 indexed id, address indexed sender, int24 tickLower, int24 tickUpper, int256 liquidityDelta, bytes32 salt)',
);

/** ERC-20 (EIP-20). */
export const transferEvent = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');
export const balanceOfAbi = parseAbi(['function balanceOf(address account) view returns (uint256)']);
