# API

External interfaces Mavren reads from, and (later) the interfaces it exposes. Status labels follow `RESEARCH_POLICY.md`.

## 1. Onchain: Base (8453)

Addresses and functions are **DOCUMENTED** (Clanker DOCS commit `6ce7191d` and clanker-sdk v5.1.1, which agree). They are not yet VERIFIED onchain.

| Contract | Address | Reads used |
|---|---|---|
| Clanker V5 Factory | `0x572e88D3cD7f23E4241EB6ceDD96667271bF09A0` | `isLaunchToken`, `creatorRights`, `dividendOf`; events `Launched`, `LaunchTaxConfigured`, creator-rights events |
| Clanker V5 Hook | `0x5E320eA6278107968C119942E57d876c5F922AcC` | `poolConfig`, `poolFeeSlots`, `effectiveFeeRates`, `feeEscrow`; events `Trade`, `*TaxCredited`, `FeeSlot*` |
| Clanker FeeEscrow | `0x5dd237d1f716C65426CCd2FAe82B95109825FA61` | `owed`; events `Credited`, `Claimed` |
| Uniswap V4 PoolManager | `0x498581fF718922c3f8e6A244956aF099B2652b2b` | event `Swap` (signature VERIFIED in v4-core source) |
| Uniswap V4 StateView | `0xA3c0c9b65baD0b08107Aa264b0f3dB444b867A71` | `getSlot0`, `getLiquidity`, `getTickInfo`, `getTickBitmap` |
| KELD token | `0xc9aC8ABB30A5b390433DF02f285BB771fb2fCccC` | ERC-20 `totalSupply`, `balanceOf`, `decimals`; event `Transfer` |

Used by `mavren verify` since M1 (VERIFIED live at blocks 73300293 and 73493405); see `docs/methodology/market-passport.md`. Earlier spot-check at block 73300293: factory `isLaunchToken`/`creatorRights`/`dividendOf`, hook `poolConfig`/`poolFeeSlots`/`effectiveFeeRates`, StateView `getSlot0`/`getLiquidity`, and the KELD ERC-20 reads all returned valid data with the SDK ABIs. Events not yet tested.

## 2. Off-chain providers

| Provider | Endpoint | Auth | Used for | Status |
|---|---|---|---|---|
| RPC (Alchemy or other) | env `MAVREN_RPC_URL` | key in URL (secret) | all onchain reads | Limits UNKNOWN (D-014) |
| Bankr Wallet API | `https://api.bankr.bot/wallet/me`, `/wallet/portfolio` | `X-API-Key`, **read-only key** | optional portfolio view (D-009) | DOCUMENTED (Bankr skill docs) |
| Bankr LLM Gateway | `https://llm.bankr.bot` | separate key, prepaid credits | optional narrative (D-010) | DOCUMENTED |
| Clanker public API | `https://www.clanker.world/api/…` | none | optional cross-check only | DOCUMENTED |
| Telegram Bot API | `https://api.telegram.org` | bot token (secret) | M6 alerts | Not yet researched |

## 3. Interfaces Mavren will expose

None in v0.1 except the CLI (`mavren verify | sync | report`) and report files. The JSON report schema will be defined and versioned in M5.
