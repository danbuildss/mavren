import { decodeEventLog, getAddress, isAddressEqual, zeroAddress, type Address, type Hex } from 'viem';
import type { ReadOnlyChain } from '../chain/readOnlyChain.js';
import type { MarketConfig } from '../config/market.js';
import { clankerV5FactoryAbi, clankerV5HookAbi } from '../protocols/clanker-v5/abis.js';
import { erc20ReadAbi, initializeEvent, stateViewAbi } from '../protocols/uniswap-v4/abis.js';
import { decodeHookPermissions, samePermissions, type HookPermissions } from '../protocols/uniswap-v4/hookPermissions.js';
import { computePoolId, isSortedPoolKey, type PoolKey } from '../protocols/uniswap-v4/poolKey.js';
import { invert, price0In1, rateToPercent, ratioToDecimal } from '../protocols/uniswap-v4/price.js';
import { MavrenError } from '../util/errors.js';

/**
 * Market passport (methodology `docs/methodology/market-passport.md`, version market-passport/1).
 * Every value is read from chain at one pinned block, except the launch transaction, which is
 * located by searching history up to that block. Each section names its source.
 */

export const PASSPORT_METHODOLOGY = 'market-passport/1';

/** Clanker V5 tax rates and shares use 1e8 = 100% (Clanker docs, "Launch policy"). */
const TAX_SCALE = 100_000_000n;
/** Hook `effectiveFeeRates` returns rates on a 1e24 = 100% scale. Not documented: inferred, and checked against TAX_SCALE by check `effective-tax-matches-config`. */
const EFFECTIVE_RATE_SCALE = 10n ** 24n;

export type CheckStatus = 'pass' | 'fail';
export interface Check {
  id: string;
  description: string;
  status: CheckStatus;
  detail: string;
}

export interface MarketPassport {
  schemaVersion: 1;
  methodology: typeof PASSPORT_METHODOLOGY;
  generatedAt: string;
  status: 'VERIFIED' | 'FAILED';
  market: { id: string; name: string; chainId: number };
  block: { number: bigint; hash: Hex; timestamp: string };
  token: { address: Address; name: string; symbol: string; decimals: number; totalSupply: bigint; source: string };
  pool: {
    poolId: Hex;
    poolKey: PoolKey;
    tokenIsCurrency0: boolean;
    quoteCurrency: Address;
    quoteIsNativeEth: boolean;
    launch: { block: bigint; timestamp: string; txHash: Hex; sender: Address; initialTick: number; initialSqrtPriceX96: bigint };
    source: string;
  };
  tax: {
    buyPercent: string;
    sellPercent: string;
    effectiveBuy: EffectiveRates;
    effectiveSell: EffectiveRates;
    split: { creatorPercent: string; burnPercent: string; dividendPercent: string; integratorPercent: string };
    protocolFee: { taxSharePercent: string; minimumPercentOfTrade: string; maximumPercentOfTrade: string; recipient: Address };
    antiSnipe: { enabled: boolean; startTotalFeePercent: string; windowSeconds: number };
    raw: { buyTaxRate: bigint; sellTaxRate: bigint; scale: bigint };
    source: string;
  };
  recipients: {
    originalCreator: Address;
    currentCreator: Address;
    pendingCreator: Address | null;
    creatorFeeRecipient: Address;
    feeSlots: { recipient: Address; admin: Address; weightBps: number; isCreator: boolean }[];
    integratorFeeRecipient: Address | null;
    dividendContract: Address | null;
    source: string;
  };
  liquidity: {
    hookPermissions: HookPermissions;
    liquidityChangesGatedByHook: boolean;
    lockEvidence: string;
    inRangeLiquidity: bigint;
    source: string;
  };
  price: {
    sqrtPriceX96: bigint;
    tick: number;
    lpFee: number;
    quotePerToken: string;
    tokenPerQuote: string;
    source: string;
  };
  checks: Check[];
}

export interface EffectiveRates {
  totalPercent: string;
  protocolPercent: string;
  creatorPercent: string;
  burnPercent: string;
  dividendPercent: string;
  integratorPercent: string;
  surchargePercent: string;
  exactOutputRestricted: boolean;
}

export interface PassportOptions {
  /** Pin all reads to this block. Defaults to the latest block. */
  blockNumber?: bigint;
  /** Clock used for `generatedAt` (injectable so tests are deterministic). */
  now?: () => Date;
}

const iso = (seconds: bigint | number) => new Date(Number(seconds) * 1000).toISOString();
const orNull = (a: Address): Address | null => (isAddressEqual(a, zeroAddress) ? null : getAddress(a));

export async function buildPassport(chain: ReadOnlyChain, market: MarketConfig, options: PassportOptions = {}): Promise<MarketPassport> {
  const { token } = market;
  const { clankerFactory: factory, clankerHook: hook, uniswapPoolManager: poolManager, uniswapStateView: stateView } = market.contracts;

  const chainId = await rpc('eth_chainId', () => chain.getChainId());
  if (chainId !== market.chainId) {
    throw new MavrenError('CHAIN_MISMATCH', `RPC is on chain ${chainId}, market ${market.id} expects ${market.chainId}`);
  }

  const blockNumber = options.blockNumber ?? (await rpc('eth_blockNumber', () => chain.getBlockNumber()));
  const block = await rpc('getBlock', () => chain.getBlock({ blockNumber }));
  if (block.hash === null) throw new MavrenError('RPC_ERROR', `block ${blockNumber} has no hash (pending?)`);
  const at = { blockNumber };

  // --- Factory ---
  const isLaunchToken = await read('factory.isLaunchToken', () =>
    chain.readContract({ address: factory, abi: clankerV5FactoryAbi, functionName: 'isLaunchToken', args: [token], ...at }),
  );
  const rights = await read('factory.creatorRights', () =>
    chain.readContract({ address: factory, abi: clankerV5FactoryAbi, functionName: 'creatorRights', args: [token], ...at }),
  );
  const dividend = await read('factory.dividendOf', () =>
    chain.readContract({ address: factory, abi: clankerV5FactoryAbi, functionName: 'dividendOf', args: [token], ...at }),
  );
  const factoryHook = await read('factory.hook', () =>
    chain.readContract({ address: factory, abi: clankerV5FactoryAbi, functionName: 'hook', ...at }),
  );
  const factoryPoolManager = await read('factory.poolManager', () =>
    chain.readContract({ address: factory, abi: clankerV5FactoryAbi, functionName: 'poolManager', ...at }),
  );
  const poolId = rights.poolId;

  // --- Hook ---
  const [initialized, tokenIsCurrency0, cfgToken, quoteToken, currentCreator, creatorFeeRecipient, protocolFee, antiSnipe, launchTime, antiSnipeEnabled, integratorFeeRecipient, cfgDividend, taxCfg] =
    await read('hook.poolConfig', () =>
      chain.readContract({ address: hook, abi: clankerV5HookAbi, functionName: 'poolConfig', args: [poolId], ...at }),
    );
  const feeSlots = await read('hook.poolFeeSlots', () =>
    chain.readContract({ address: hook, abi: clankerV5HookAbi, functionName: 'poolFeeSlots', args: [poolId], ...at }),
  );
  const [buyRates, buyExactOutRestricted] = await read('hook.effectiveFeeRates(buy)', () =>
    chain.readContract({ address: hook, abi: clankerV5HookAbi, functionName: 'effectiveFeeRates', args: [poolId, true], ...at }),
  );
  const [sellRates, sellExactOutRestricted] = await read('hook.effectiveFeeRates(sell)', () =>
    chain.readContract({ address: hook, abi: clankerV5HookAbi, functionName: 'effectiveFeeRates', args: [poolId, false], ...at }),
  );
  const declaredPermissions = await read('hook.getHookPermissions', () =>
    chain.readContract({ address: hook, abi: clankerV5HookAbi, functionName: 'getHookPermissions', ...at }),
  );
  const hookPoolManager = await read('hook.poolManager', () =>
    chain.readContract({ address: hook, abi: clankerV5HookAbi, functionName: 'poolManager', ...at }),
  );

  // --- Token ---
  const [name, symbol, decimals, totalSupply] = await Promise.all([
    read('token.name', () => chain.readContract({ address: token, abi: erc20ReadAbi, functionName: 'name', ...at })),
    read('token.symbol', () => chain.readContract({ address: token, abi: erc20ReadAbi, functionName: 'symbol', ...at })),
    read('token.decimals', () => chain.readContract({ address: token, abi: erc20ReadAbi, functionName: 'decimals', ...at })),
    read('token.totalSupply', () => chain.readContract({ address: token, abi: erc20ReadAbi, functionName: 'totalSupply', ...at })),
  ]);

  // --- Pool state (StateView) ---
  const [sqrtPriceX96, tick, , lpFee] = await read('stateView.getSlot0', () =>
    chain.readContract({ address: stateView, abi: stateViewAbi, functionName: 'getSlot0', args: [poolId], ...at }),
  );
  const inRangeLiquidity = await read('stateView.getLiquidity', () =>
    chain.readContract({ address: stateView, abi: stateViewAbi, functionName: 'getLiquidity', args: [poolId], ...at }),
  );

  // --- Launch: first block where the token has code, then its Initialize event ---
  const launchBlock = await findDeploymentBlock(chain, token, blockNumber);
  const launch = await findInitialize(chain, launchBlock, factory, poolManager, poolId);

  // --- Derived values ---
  const quoteDecimals = isAddressEqual(quoteToken, zeroAddress)
    ? 18
    : await read('quote.decimals', () => chain.readContract({ address: quoteToken, abi: erc20ReadAbi, functionName: 'decimals', ...at }));
  const p01 = price0In1(sqrtPriceX96, tokenIsCurrency0 ? decimals : quoteDecimals, tokenIsCurrency0 ? quoteDecimals : decimals);
  const quotePerTokenRatio = tokenIsCurrency0 ? p01 : invert(p01);
  const addressPermissions = decodeHookPermissions(hook);
  const pct = (r: bigint) => rateToPercent(r, TAX_SCALE);
  const effPct = (r: bigint) => rateToPercent(r, EFFECTIVE_RATE_SCALE);
  const toEffective = (r: typeof buyRates, restricted: boolean): EffectiveRates => ({
    totalPercent: effPct(r.quoteRate + r.burnRate + r.surchargeRate),
    protocolPercent: effPct(r.protocolRate),
    creatorPercent: effPct(r.creatorRate),
    burnPercent: effPct(r.burnRate),
    dividendPercent: effPct(r.dividendRate),
    integratorPercent: effPct(r.integratorRate),
    surchargePercent: effPct(r.surchargeRate),
    exactOutputRestricted: restricted,
  });

  // --- Checks ---
  const checks: Check[] = [];
  const check = (id: string, description: string, ok: boolean, detail: string) =>
    checks.push({ id, description, status: ok ? 'pass' : 'fail', detail });

  check('launch-token', 'The Clanker V5 factory launched this token', isLaunchToken, `isLaunchToken = ${isLaunchToken}`);
  check(
    'factory-wiring',
    'Factory and hook point at the configured hook and PoolManager',
    isAddressEqual(factoryHook, hook) && isAddressEqual(factoryPoolManager, poolManager) && isAddressEqual(hookPoolManager, poolManager),
    `factory.hook=${factoryHook}, factory.poolManager=${factoryPoolManager}, hook.poolManager=${hookPoolManager}`,
  );
  check(
    'pool-registered',
    'The hook has this pool registered for this token',
    initialized && isAddressEqual(cfgToken, token),
    `initialized=${initialized}, poolConfig.token=${cfgToken}`,
  );
  const recomputedId = computePoolId(launch.poolKey);
  check('pool-id-matches-key', 'keccak256(PoolKey) equals the pool ID', recomputedId === poolId, `recomputed ${recomputedId}`);
  const keyToken = tokenIsCurrency0 ? launch.poolKey.currency0 : launch.poolKey.currency1;
  const keyQuote = tokenIsCurrency0 ? launch.poolKey.currency1 : launch.poolKey.currency0;
  check(
    'pool-key-currencies',
    'PoolKey currencies and hook match the token, its quote currency and the configured hook',
    isAddressEqual(keyToken, token) && isAddressEqual(keyQuote, quoteToken) && isAddressEqual(launch.poolKey.hooks, hook) && isSortedPoolKey(launch.poolKey),
    `currency0=${launch.poolKey.currency0}, currency1=${launch.poolKey.currency1}, hooks=${launch.poolKey.hooks}`,
  );
  check(
    'launch-time',
    'The launch block timestamp equals the launch time stored by the hook',
    launch.timestamp === BigInt(launchTime),
    `block ${launch.block} at ${launch.timestamp}, poolConfig.launchTime=${launchTime}`,
  );
  check(
    'hook-permissions-consistent',
    "The hook's declared permissions match the permission bits in its address",
    samePermissions(addressPermissions, declaredPermissions as unknown as Record<string, unknown>),
    'compared all 14 Uniswap V4 hook flags',
  );
  const gated = addressPermissions.beforeAddLiquidity && addressPermissions.beforeRemoveLiquidity;
  check(
    'liquidity-gated-by-hook',
    'Every liquidity add and removal must pass through the hook',
    gated,
    `beforeAddLiquidity=${addressPermissions.beforeAddLiquidity}, beforeRemoveLiquidity=${addressPermissions.beforeRemoveLiquidity}`,
  );
  const taxMatches = (r: typeof buyRates, cfg: number) =>
    r.quoteRate + r.burnRate === (BigInt(cfg) * EFFECTIVE_RATE_SCALE) / TAX_SCALE && r.surchargeRate === 0n;
  check(
    'effective-tax-matches-config',
    'Current effective tax equals the configured tax (no anti-snipe surcharge active)',
    taxMatches(buyRates, taxCfg.buyTaxRate) && taxMatches(sellRates, taxCfg.sellTaxRate),
    `buy ${effPct(buyRates.quoteRate + buyRates.burnRate)}% vs ${pct(BigInt(taxCfg.buyTaxRate))}%, sell ${effPct(sellRates.quoteRate + sellRates.burnRate)}% vs ${pct(BigInt(taxCfg.sellTaxRate))}%`,
  );
  const weightSum = feeSlots.reduce((s, f) => s + Number(f.weightBps), 0);
  check('fee-slot-weights', 'Reward slot weights add up to 100%', weightSum === 10_000, `sum = ${weightSum} bps`);
  const creatorSlots = feeSlots.filter((f) => f.isCreator);
  check(
    'creator-slot-recipient',
    "The creator's reward slot pays the creator fee recipient on the factory",
    creatorSlots.every((f) => isAddressEqual(f.recipient, rights.creatorFeeRecipient)) &&
      isAddressEqual(creatorFeeRecipient, rights.creatorFeeRecipient),
    `factory recipient ${rights.creatorFeeRecipient}; hook recipient ${creatorFeeRecipient}; creator slots ${creatorSlots.length}`,
  );
  check(
    'dividend-consistent',
    'Factory and hook agree on the dividend contract',
    isAddressEqual(dividend, cfgDividend),
    `factory.dividendOf=${dividend}, poolConfig.dividend=${cfgDividend}`,
  );

  const status = checks.every((c) => c.status === 'pass') ? 'VERIFIED' : 'FAILED';
  const fRef = `ClankerV5Factory ${factory}`;
  const hRef = `ClankerV5Hook ${hook}`;

  return {
    schemaVersion: 1,
    methodology: PASSPORT_METHODOLOGY,
    generatedAt: (options.now ?? (() => new Date()))().toISOString(),
    status,
    market: { id: market.id, name: market.name, chainId },
    block: { number: blockNumber, hash: block.hash, timestamp: iso(block.timestamp) },
    token: { address: token, name, symbol, decimals, totalSupply, source: `ERC-20 ${token}: name, symbol, decimals, totalSupply` },
    pool: {
      poolId,
      poolKey: launch.poolKey,
      tokenIsCurrency0,
      quoteCurrency: getAddress(quoteToken),
      quoteIsNativeEth: isAddressEqual(quoteToken, zeroAddress),
      launch: {
        block: launch.block,
        timestamp: iso(launch.timestamp),
        txHash: launch.txHash,
        sender: launch.sender,
        initialTick: launch.tick,
        initialSqrtPriceX96: launch.sqrtPriceX96,
      },
      source: `${fRef}.creatorRights; ${hRef}.poolConfig; PoolManager ${poolManager} Initialize event in tx ${launch.txHash}`,
    },
    tax: {
      buyPercent: pct(BigInt(taxCfg.buyTaxRate)),
      sellPercent: pct(BigInt(taxCfg.sellTaxRate)),
      effectiveBuy: toEffective(buyRates, buyExactOutRestricted),
      effectiveSell: toEffective(sellRates, sellExactOutRestricted),
      split: {
        creatorPercent: pct(BigInt(taxCfg.creatorAllocationShare)),
        burnPercent: pct(BigInt(taxCfg.burnAllocationShare)),
        dividendPercent: pct(BigInt(taxCfg.dividendAllocationShare)),
        integratorPercent: pct(BigInt(taxCfg.integratorAllocationShare)),
      },
      protocolFee: {
        taxSharePercent: pct(BigInt(protocolFee.protocolTaxShare)),
        minimumPercentOfTrade: pct(BigInt(protocolFee.minimumProtocolFeeRate)),
        maximumPercentOfTrade: pct(BigInt(protocolFee.maximumProtocolFeeRate)),
        recipient: getAddress(protocolFee.protocolFeeRecipient),
      },
      antiSnipe: {
        enabled: antiSnipeEnabled,
        startTotalFeePercent: pct(BigInt(antiSnipe.startTotalFeeRate)),
        windowSeconds: Number(antiSnipe.windowSeconds),
      },
      raw: { buyTaxRate: BigInt(taxCfg.buyTaxRate), sellTaxRate: BigInt(taxCfg.sellTaxRate), scale: TAX_SCALE },
      source: `${hRef}.poolConfig and .effectiveFeeRates(poolId, isBuy)`,
    },
    recipients: {
      originalCreator: getAddress(rights.originalCreator),
      currentCreator: getAddress(currentCreator),
      pendingCreator: orNull(rights.pendingCreator),
      creatorFeeRecipient: getAddress(rights.creatorFeeRecipient),
      feeSlots: feeSlots.map((f) => ({
        recipient: getAddress(f.recipient),
        admin: getAddress(f.admin),
        weightBps: Number(f.weightBps),
        isCreator: f.isCreator,
      })),
      integratorFeeRecipient: orNull(integratorFeeRecipient),
      dividendContract: orNull(dividend),
      source: `${fRef}.creatorRights and .dividendOf; ${hRef}.poolConfig and .poolFeeSlots`,
    },
    liquidity: {
      hookPermissions: addressPermissions,
      liquidityChangesGatedByHook: gated,
      lockEvidence:
        'VERIFIED: the hook address has the beforeAddLiquidity and beforeRemoveLiquidity flags, so the PoolManager calls the hook on every liquidity change. ' +
        'DOCUMENTED (Clanker v5 docs): the hook reverts every add and removal. Not yet verified: absence of ModifyLiquidity events after launch (needs event history, M2).',
      inRangeLiquidity,
      source: `Hook address bits (v4-core Hooks.sol); ${hRef}.getHookPermissions; StateView ${stateView}.getLiquidity`,
    },
    price: {
      sqrtPriceX96,
      tick,
      lpFee,
      quotePerToken: ratioToDecimal(quotePerTokenRatio),
      tokenPerQuote: ratioToDecimal(invert(quotePerTokenRatio)),
      source: `StateView ${stateView}.getSlot0(poolId)`,
    },
    checks,
  };
}

/** Binary search for the first block at which `address` has code. Needs historical state (archive) access. */
export async function findDeploymentBlock(chain: ReadOnlyChain, address: Address, latest: bigint): Promise<bigint> {
  const hasCode = async (blockNumber: bigint) => {
    const code = await rpc('getCode', () => chain.getCode({ address, blockNumber }));
    return typeof code === 'string' && code !== '0x';
  };
  if (!(await hasCode(latest))) throw new MavrenError('NOT_FOUND', `${address} has no code at block ${latest}`);
  let lo = 0n; // no code
  let hi = latest; // has code
  while (hi - lo > 1n) {
    const mid = (lo + hi) / 2n;
    if (await hasCode(mid)) hi = mid;
    else lo = mid;
  }
  return hi;
}

interface LaunchInfo {
  block: bigint;
  timestamp: bigint;
  txHash: Hex;
  sender: Address;
  poolKey: PoolKey;
  sqrtPriceX96: bigint;
  tick: number;
}

/** Finds the PoolManager Initialize event for `poolId` among the factory transactions of the launch block. */
async function findInitialize(chain: ReadOnlyChain, blockNumber: bigint, factory: Address, poolManager: Address, poolId: Hex): Promise<LaunchInfo> {
  const block = await rpc('getBlock(launch)', () => chain.getBlock({ blockNumber, includeTransactions: true }));
  const candidates = block.transactions.filter((tx) => tx.to !== null && isAddressEqual(tx.to, factory));
  for (const tx of candidates) {
    const receipt = await rpc('getTransactionReceipt', () => chain.getTransactionReceipt({ hash: tx.hash }));
    if (receipt.status !== 'success') continue;
    for (const log of receipt.logs) {
      if (!isAddressEqual(log.address, poolManager)) continue;
      try {
        const ev = decodeEventLog({ abi: [initializeEvent], data: log.data, topics: log.topics });
        if (ev.args.id !== poolId) continue;
        return {
          block: blockNumber,
          timestamp: block.timestamp,
          txHash: tx.hash,
          sender: getAddress(tx.from),
          poolKey: {
            currency0: getAddress(ev.args.currency0),
            currency1: getAddress(ev.args.currency1),
            fee: ev.args.fee,
            tickSpacing: ev.args.tickSpacing,
            hooks: getAddress(ev.args.hooks),
          },
          sqrtPriceX96: ev.args.sqrtPriceX96,
          tick: ev.args.tick,
        };
      } catch {
        // Not an Initialize event.
      }
    }
  }
  throw new MavrenError('NOT_FOUND', `no Initialize event for pool ${poolId} from factory ${factory} in block ${blockNumber}`);
}

async function rpc<T>(what: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (cause) {
    if (cause instanceof MavrenError) throw cause;
    const msg = cause instanceof Error ? (cause as { shortMessage?: string }).shortMessage ?? cause.message : String(cause);
    throw new MavrenError('RPC_ERROR', `${what} failed: ${msg}`, { cause });
  }
}

const read = rpc;
