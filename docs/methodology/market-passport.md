# Methodology: market passport (`market-passport/1`)

**Purpose:** prove, from chain data alone, which pool a token trades in and how that pool is configured, before Mavren measures anything else.

**Implementation:** `src/discovery/passport.ts` · **Command:** `mavren verify` · **Version:** `market-passport/1` (recorded in every passport).

## Inputs

A market config (`config/markets/*.json`) with the chain ID, the token, and four public contract addresses: Clanker V5 factory, Clanker V5 hook, Uniswap V4 PoolManager and StateView. There are no secrets.

## Procedure

1. **Chain check.** `eth_chainId` must equal the config. Otherwise stop with `CHAIN_MISMATCH`.
2. **Pin a block** (latest, or `--block`). Every `eth_call` below is made at that block, so the passport is one consistent snapshot.
3. **Factory reads:** `isLaunchToken(token)`, `creatorRights(token)` (gives the **pool ID**), `dividendOf(token)`, `hook()`, `poolManager()`.
4. **Hook reads:** `poolConfig(poolId)`, `poolFeeSlots(poolId)`, `effectiveFeeRates(poolId, buy|sell)`, `getHookPermissions()`, `poolManager()`.
5. **Token reads:** `name`, `symbol`, `decimals`, `totalSupply`.
6. **Pool state:** StateView `getSlot0(poolId)` and `getLiquidity(poolId)`.
7. **Launch:** binary-search `eth_getCode(token, block)` for the first block where the token has code (about 27 calls; needs historical state). In that block, take the factory transactions, read their receipts, and decode the PoolManager `Initialize` event whose `id` equals the pool ID. This gives the **PoolKey**, the launch transaction and the start price. No `eth_getLogs` is needed, because the public Base RPC refuses it.
8. **Run the checks** below. If any check fails, the status is `FAILED`. It is never silently `VERIFIED`.

## Checks

| ID | Passes when |
|---|---|
| `launch-token` | `isLaunchToken` is true |
| `factory-wiring` | factory `hook()` and `poolManager()`, and hook `poolManager()`, equal the configured addresses |
| `pool-registered` | `poolConfig.initialized` and `poolConfig.token == token` |
| `pool-id-matches-key` | `keccak256(abi.encode(PoolKey))` equals the pool ID from the factory |
| `pool-key-currencies` | the PoolKey's token side, quote side and hook match `poolConfig` and the config, and `currency0 < currency1` |
| `launch-time` | the launch block's timestamp equals `poolConfig.launchTime` |
| `hook-permissions-consistent` | the 14 permission bits in the hook address equal `getHookPermissions()` |
| `liquidity-gated-by-hook` | `beforeAddLiquidity` and `beforeRemoveLiquidity` are set, so every liquidity change goes through the hook |
| `effective-tax-matches-config` | current effective buy and sell tax equal the configured tax, with no surcharge (anti-snipe over) |
| `fee-slot-weights` | reward slot weights sum to 10,000 bps |
| `creator-slot-recipient` | the creator slot and `poolConfig` pay the factory's `creatorFeeRecipient` |
| `dividend-consistent` | factory `dividendOf` equals `poolConfig.dividend` |

## Units and scales

- Clanker tax rates and shares: `1e8 = 100%` (Clanker docs).
- Hook `effectiveFeeRates`: `1e24 = 100%`. **Inferred, not documented.** The check `effective-tax-matches-config` confirms the inference on every run: if the scale were wrong, the check would fail.
- Price: exact rational `sqrtPriceX96² / 2¹⁹²`, adjusted for decimals, printed with 16 significant digits (rounded half up). No floating point.

## What the passport does NOT prove

- That the hook actually **reverts** liquidity changes. We verify that the hook is called on every change (permission bits) and rely on Clanker's documentation for the revert. M2 adds event history (no `ModifyLiquidity` after launch).
- Market activity (volume, holders, depth). That comes in M2 and M3.

## Worked example (KELD, block 73300293)

Pool ID `0x4698…ac97`. PoolKey = (ETH `0x0`, KELD, fee 0, tickSpacing 200, hook `0x5E32…2AcC`). Its keccak equals the pool ID. Launch block 67823431 (2026-12-08 18:37:41 UTC) equals `launchTime` 1796755061. Tax is 1%/1% at `1_000_000 / 1e8`. Effective per trade: Clanker 0.5% and creator 0.5% (`5e21 / 1e24`). Hook address low bits `0x2ACC` set beforeInitialize, beforeAddLiquidity, beforeRemoveLiquidity, beforeSwap, afterSwap, beforeSwapReturnDelta and afterSwapReturnDelta. Price `0.000000005669737784959773` ETH per KELD, which matches an independent Python `Fraction` computation. Recorded in `tests/fixtures/keld-base-73300293.json`.
