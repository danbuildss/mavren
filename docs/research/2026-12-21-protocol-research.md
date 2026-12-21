# Protocol research: Clanker V5, Uniswap V4, Bankr

- **Date:** 2026-12-21
- **Author:** Claude (engineering)
- **Status:** Documentation and source code reviewed. A read-only onchain spot-check of KELD's configuration was run at Base block 73300293 (`docs/evidence/2026-12-21-keld-config-spotcheck.md`). Items in §3 are marked accordingly.

## Sources read

| Source | Version / commit | Reachable from this session |
|---|---|---|
| `github.com/clanker-devco/DOCS` (official Clanker docs) | commit `6ce7191d`, 2026-12-19 | Yes |
| `github.com/clanker-devco/clanker-sdk` (official SDK, MIT) | v5.1.1, commit dated 2026-12-08 | Yes |
| `github.com/Uniswap/v4-core` | commit dated 2026-10-23 | Yes |
| `github.com/Uniswap/v4-periphery` (StateView) | default branch, 2026-12-21 | Yes |
| `github.com/BankrBot/skills` → `bankr/` (Bankr's official skill docs) | commit dated 2026-12-20 | Yes |
| docs.bankr.bot, clanker.world, docs.uniswap.org, Alchemy docs | — | **No** (blocked by the session's network) |
| Base RPC (mainnet.base.org, Alchemy) | — | **No** |

## 1. Clanker V5: verified from official docs and SDK

Two independent official sources agree on the following: the DOCS repo and the SDK's `src/v5/addresses.ts`.

### Base (8453) contract addresses

| Contract | Address |
|---|---|
| Factory | `0x572e88D3cD7f23E4241EB6ceDD96667271bF09A0` |
| Hook | `0x5E320eA6278107968C119942E57d876c5F922AcC` |
| FeeEscrow | `0x5dd237d1f716C65426CCd2FAe82B95109825FA61` |
| Token Deployer | `0xc25FfE6374EdcCb5bFCcA3b9684046a426AbCE6A` |
| Dividend Claim Helper | `0xe896454E417400a9d7766497764e4dEBf91534BD` |
| Uniswap V4 PoolManager | `0x498581fF718922c3f8e6A244956aF099B2652b2b` |
| Uniswap V4 StateView | `0xA3c0c9b65baD0b08107Aa264b0f3dB444b867A71` |
| Uniswap V4 Quoter | `0x0d5e0F971ED27FBfF6c2837bf31316121532048D` |
| WETH / USDC | `0x4200…0006` / `0x8335…2913` |

### How a V5 token works

- **Tax, not an LP fee.** Each trade pays a buy tax or a sell tax of 1–10%. Clanker takes the larger of 10% of the tax or 0.5% of the trade, capped at 1% of the trade. The rest is the creator share, which can be split between reward recipients, holder dividends, a burn and an integrator.
  - Consequence for a 1% tax, which is what KELD reportedly has: Clanker takes 0.5% of the trade, and 0.5% goes to the creator side.
- **Liquidity is permanently locked.** "The hook places the launch liquidity itself and blocks every liquidity add and removal, so the liquidity can never be removed."
  - **Nobody, including Mavren, can add liquidity to KELD's launch pool.** See §4.
- **Pool layout.** The whole 1B supply sits in one single-sided band "from the starting price up", with tick spacing 200. Pricing and depth are fully determined by tick math. There are no third-party LPs in this pool.
- **Frozen terms.** Each pool keeps the tax, split and policy it launched with. The contracts are not upgradeable.
- **Token.** ERC-20, 18 decimals, fixed supply. No owner, minter or pauser. V5 token addresses end in `cccc`. KELD's address `0xc9aC…CccC` matches this pattern, which is consistent with V5 but does not prove it.

### Read functions Mavren needs (all `view`)

- Factory: `isLaunchToken(token)`, `creatorRights(token)` (returns the **pool ID**), `dividendOf(token)`.
- Hook: `poolConfig(poolId)` (token, quote, creator, recipients, launch time, frozen tax), `poolFeeSlots(poolId)`, `effectiveFeeRates(poolId, isBuy)`, `feeEscrow()`.
- FeeEscrow: `owed(recipient, currency)`.
- StateView: `getSlot0`, `getLiquidity`, `getTickInfo`, `getTickBitmap`.

### Events Mavren needs

- Hook `Trade(poolId, executor, referrer, quoteCurrency, quoteFeeAmount, comment)`, emitted on every swap.
- Hook `CreatorTaxCredited(poolId, recipient, currency, amount)`, plus `ProtocolFeeCredited`, `DividendTaxCredited`, `BurnTaxCredited` and `IntegratorTaxCredited`.
- FeeEscrow `Credited(recipient, currency, amount)` and `Claimed(recipient, currency, destination, amount)`.
- PoolManager `Swap(PoolId indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)`. Confirmed in v4-core `IPoolManager.sol`.
- Factory `Launched`, `LaunchTaxConfigured`, `CreatorFeeRecipientUpdated` and the creator-rights events.

The SDK ships ABIs for all of these (`src/abi/v5/`, MIT licensed), so we can reuse them.

## 2. Corrections to earlier assumptions

| Earlier claim (source) | Finding |
|---|---|
| "Escrow aggregates by recipient, so we must separately attribute KELD earnings" (Bankr / Jackie) | **Half right.** The escrow balance and claims are aggregated. But the hook emits `CreatorTaxCredited` with the **poolId** on every trade, so per-token *accruals* can be attributed exactly from events. Only *claims* need an attribution rule, because one claim pays the whole multi-token balance. |
| "Mavren can manage liquidity for KELD" (overall vision) | **Not in the KELD launch pool.** Liquidity changes are blocked by the hook. See §4. |
| "Liquidity $1.41K" (aggregator snapshot) | This number is not meaningful for a single-sided locked band. Mavren should report **depth**: how much it costs to move the price ±2/5/10%, computed from tick math. |
| PoolManager balance ≠ pool state (Jackie) | **Correct.** V4 uses a singleton PoolManager. Pool state must be read by poolId through StateView. |
| Bankr spend limits do not cover token movements in calldata (Jackie) | **Consistent with Bankr's docs.** Raw transactions are priced on their native `value` only. Raw ERC-20 `transfer` calldata is blocked outright. Router calls that move tokens are not priced by token amount. Irrelevant while Mavren is read-only. |

## 3. Things still UNVERIFIED (must be checked onchain in M1)

1. ~~That `isLaunchToken(KELD)` is true.~~ **VERIFIED** at block 73300293: true.
2. ~~PoolId, quote currency, tax, split, dividends, fee slots and recipients.~~ **VERIFIED** at block 73300293: poolId `0x4698741c…baac97`, native ETH pair, 1%/1% tax, 100% of the creator share to one reward slot, no dividend contract.
3. ~~Launch block.~~ **VERIFIED:** block 67823431, tx `0x6dfe0e48…1220a43`; PoolKey hash matches the pool ID (`2026-12-21-bankr-research-review.md`).
4. ~~Whether `Swap` amounts include the tax.~~ **VERIFIED on two transactions:** buys exclude the tax, sells include it. Volume must join `Swap` with the hook's `Trade` event (`2026-12-21-bankr-research-review.md`).
5. Holder count, price and every market figure in earlier messages. All of them came from snapshots.

## 4. The structural finding: where can Mavren make markets?

Because the launch pool is locked, "market making for KELD" can only mean one of these:

Verified for KELD: 1% tax each way, so 0.5% of every trade goes to Clanker and 0.5% to KELD's single reward recipient.

| Option | What it is | Problems |
|---|---|---|
| A. Separate pool | Mavren provides liquidity in a second KELD pool (Uniswap V4 without a hook, V3 or Aerodrome) | Needs a new pool, which the founder has said not to deploy yet. It fragments liquidity. Arbitrage between the pools pays the 1% tax each time. Volume that moves to an untaxed pool **reduces the creator's tax income**. Needs real capital. |
| B. Inventory trading | Mavren buys and sells through the taxed pool to smooth the price | Each trade pays 1% tax. Because Dan is the creator, part of the tax Mavren pays flows back to Dan's own recipients. That looks economically like **wash trading** and inflates volume, which the principles forbid. Bankr may also refuse to sell a token whose creator fees you earn. |
| C. Intelligence only for KELD; real market making elsewhere | Mavren monitors KELD, and its liquidity engine is built for venues where LP is possible | Honest and safe. Delays "Mavren manages KELD liquidity". |

**Recommendation:** C for now. Use the simulator (M7) to test whether A is ever worth it. Treat B as out of scope unless legal review says otherwise. This is recorded as OPEN decision D-008.

## 5. Bankr: verified from Bankr's official skill docs (not docs.bankr.bot directly)

- REST base `https://api.bankr.bot`, header `X-API-Key: bk_…`.
- **Read-only keys exist.** `--read-only` returns 403 on every write. `GET /wallet/me` and `GET /wallet/portfolio` work with read-only keys. Optional IP allowlist.
- New wallets start with a $500/day and $500/transaction spend limit, set by the user and not changeable by an API key.
- LLM gateway at `https://llm.bankr.bot` is OpenAI- and Anthropic-compatible. It needs a separate capability flag and **prepaid credits, which start at $0**, so using it spends money.
- The Agent API (`/agent/prompt`) needs a subscription or Max Mode, so it is not needed by Mavren.
- On Base, Bankr may refuse to sell a token you earn creator fees on (Glidepath only).

**What this means for Mavren:** everything Mavren needs about Dan's wallet (KELD balance, escrow `owed`) can be read **directly onchain without Bankr**. A Bankr adapter adds convenience (portfolio and PnL) but is not needed for v0.1. Proposed in D-009.

## 6. Not yet researched (blocked or deferred)

- Alchemy: free-tier `eth_getLogs` block-range limits, compute-unit costs and archive access. Its docs are blocked here; check before M2.
- Telegram Bot API limits. Deferred to M6.
- Aerodrome and Uniswap V3 integration. Deferred.
- Legal and compliance review of any execution. Required before any execution scope.
