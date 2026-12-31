# API

External interfaces Mavren reads from, and (later) the interfaces it exposes. Status labels follow `RESEARCH_POLICY.md`.

## 1. Onchain: Base (8453)

Addresses and functions are **DOCUMENTED** (Clanker DOCS commit `6ce7191d` and clanker-sdk v5.1.1, which agree). They are not yet VERIFIED onchain.

| Contract | Address | Reads used |
|---|---|---|
| Clanker V5 Factory | `0x572e88D3cD7f23E4241EB6ceDD96667271bF09A0` | `isLaunchToken`, `creatorRights`, `dividendOf`; events `Launched`, `LaunchTaxConfigured`, creator-rights events |
| Clanker V5 Hook | `0x5E320eA6278107968C119942E57d876c5F922AcC` | `poolConfig`, `poolFeeSlots`, `effectiveFeeRates`, `feeEscrow`; events `Trade`, `*TaxCredited`, `FeeSlot*` |
| Clanker FeeEscrow | `0x5dd237d1f716C65426CCd2FAe82B95109825FA61` | `owed(recipient, currency)` at every sync (M4, VERIFIED against the ledger); events `Credited`, `Claimed` |
| Uniswap V4 PoolManager | `0x498581fF718922c3f8e6A244956aF099B2652b2b` | event `Swap` (signature VERIFIED in v4-core source) |
| Uniswap V4 StateView | `0xA3c0c9b65baD0b08107Aa264b0f3dB444b867A71` | `getSlot0`, `getLiquidity` (M1; and every sync since M3, to check the pool model), `getTickInfo`, `getTickBitmap` |
| KELD token | `0xc9aC8ABB30A5b390433DF02f285BB771fb2fCccC` | ERC-20 `totalSupply`, `balanceOf`, `decimals`; event `Transfer` |

Used by `mavren verify` since M1 (VERIFIED live at blocks 73300293 and 73493405); see `docs/methodology/market-passport.md`. Earlier spot-check at block 73300293: factory `isLaunchToken`/`creatorRights`/`dividendOf`, hook `poolConfig`/`poolFeeSlots`/`effectiveFeeRates`, StateView `getSlot0`/`getLiquidity`, and the KELD ERC-20 reads all returned valid data with the SDK ABIs.

**Events (M2, VERIFIED live 2026-12-21 through `mavren sync`):** PoolManager `Swap` and `ModifyLiquidity` (filtered by pool ID); hook `Trade`, `ProtocolFeeCredited`, `CreatorTaxCredited`, `DividendTaxCredited`, `BurnTaxCredited` and `IntegratorTaxCredited` (filtered by `poolId`); KELD `Transfer`; FeeEscrow `Credited` and `Claimed` (filtered by recipient). The first five event types and `Transfer`, `Credited` and `Claimed` occurred and decoded; dividend, burn and integrator events have not occurred for KELD, so their decoding is tested only on synthetic data.

## 2. Off-chain providers

| Provider | Endpoint | Auth | Used for | Status |
|---|---|---|---|---|
| Official Base RPC | env `MAVREN_RPC_URL`, default `https://mainnet.base.org` | none (a custom URL may hold a key: secret) | contract reads, finalized block, checkpoint hashes, `balanceOf` checks, escrow `owed` (M4) | VERIFIED (M1, M2). `eth_getLogs` refused (429) |
| History RPC | env `MAVREN_HISTORY_RPC_URL`, default `https://base-rpc.publicnode.com` | none | `eth_getLogs`, block timestamps, trade transaction senders (M3) | VERIFIED 2026-12-21: 50,000 blocks per query; block tags inconsistent across its servers, so not used for them |
| dRPC (cross-check) | `https://base.drpc.org` | none | independent history check | VERIFIED 2026-12-21: 100 blocks per query on the free plan |
| Bankr Wallet API | `https://api.bankr.bot/wallet/me`, `/wallet/portfolio` | `X-API-Key`, **read-only key** | optional portfolio view (D-009) | DOCUMENTED (Bankr skill docs) |
| Bankr LLM Gateway | `https://llm.bankr.bot` | separate key, prepaid credits | optional narrative (D-010) | DOCUMENTED |
| Chainlink ETH/USD on Base | proxy `0x71041dddad3595F9CEd3DcCFBe3D1F4b0a16Bb70`, read onchain through the official RPC; aggregator `0x05c84a58FE042275b37db038bAAcD15F410c7bB0` | none | dollar values (D-017): `aggregator`, `decimals`, `description`, `latestRoundData`; aggregator event `AnswerUpdated` | VERIFIED 2026-12-21: the standard (non-SVR) `eth-usd` proxy in Chainlink's official directory (`reference-data-directory.vercel.app/feeds-ethereum-mainnet-base-1.json`, listed as the `secondaryProxyAddress` of entry `eth-usd-shared-svr-2`); onchain description "ETH / USD", 8 decimals; documented heartbeat 1,200 s |
| GeckoTerminal public API | `https://api.geckoterminal.com/api/v2/networks/base/pools/<pool id>` | none | cross-check only, never an input (D-018); one request per sync, skip with `MAVREN_CROSSCHECK=off` | VERIFIED 2026-12-21 (M3 part B). Returned HTTP 429 once; recorded, not fatal |
| GeckoTerminal OHLCV (D-023) | `…/pools/<pool id>/ohlcv/minute` and `/ohlcv/hour`, with `aggregate=1&currency=token&before_timestamp=<s>&limit=<n>` | none | cross-check only: price at the same minute and ETH volume over the same 24 full hours as Mavren's block; two requests per sync, 2 s apart | VERIFIED 2026-12-22. Candles newest first; `before_timestamp` includes a candle that starts at that second; minutes without trades have no candle; volume in ETH with `currency=token`. The public rate limit answered 429 after a few quick requests |
| Clanker public API | `https://www.clanker.world/api/…` | none | optional cross-check only | DOCUMENTED |
| Telegram Bot API | `https://api.telegram.org/bot<key>/sendMessage`, `/getUpdates` (connect step only) | bot key (secret, in the URL path; never logged) | M6 daily report, alerts, failure messages | DOCUMENTED (core.telegram.org/bots/api). Tested against a fake here, because this workspace cannot reach Telegram; first real call is the founder's connect step |

## 3. Interfaces Mavren will expose

None in v0.1 except the CLI (`mavren verify | sync | stats | metrics | fees | report | notify | simulate | benchmark | census | weekly | backup | restore`) and report files. `weekly` saves a `weekly-review/1` JSON and Markdown file (`docs/methodology/weekly-review.md`); `census` reads public `Initialize` and `Swap` logs of the Uniswap V4 PoolManager through the history provider. `simulate --json` prints the `simulation/2` result; `benchmark` saves a `benchmark/1` JSON and Markdown file (fields in `docs/methodology/simulation.md`). The JSON report schema will be defined and versioned in M5.
