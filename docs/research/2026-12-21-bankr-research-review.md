# Review of Bankr's research reply (2026-12-21)

- **Date:** 2026-12-21
- **Reviewer:** Claude (engineering)
- **Input:** Bankr's two-part reply to `docs/research/prompts/2026-12-21-bankr-research-request.md`, pasted by the founder. Bankr says its checks ran 11:04Z–11:15Z on 2026-12-21, using official docs, RPC calls (publicnode, mainnet.base.org) and the GitHub API.
- **Method:** each material claim was re-checked independently where this session could reach the source. Scripts: viem 2.58.14 + clanker-sdk 5.1.1 ABIs against `mainnet.base.org`.
- **Status labels:** per `RESEARCH_POLICY.md`. "Confirmed" means re-checked by us. "Not re-checked" means taken from Bankr and not yet verified.

## 1. Claims re-checked by us

| # | Bankr claim | Our result |
|---|---|---|
| 1 | Launch tx `0x6dfe0e48…1220a43` in block **67823431**, sent from `0x783f…2b2e` to the V5 factory | **Confirmed.** Receipt: block 67823431, status success, same from/to. KELD has no code at 67823430 and has code at 67823431. |
| 2 | PoolKey = (ETH `0x0`, KELD, fee 0, tickSpacing 200, hook `0x5E32…AcC`), and it hashes to the pool ID | **Confirmed.** The `Initialize` event in the launch tx has exactly these values, with start tick 197000. `keccak256(abi.encode(...))` equals `0x4698…ac97`. |
| 3 | The PoolManager `Swap` event **excludes** the 1% tax on buys and **includes** it on sells | **Confirmed** on both transactions Bankr cited. Buy `0x250b…e23a`: Swap amount0 = −0.013068 ETH; `Trade.quoteFeeAmount` = 0.000132 ETH = 1% of 0.0132 gross. Sell `0xc811…924c`: Swap amount0 = 0.068607634768055740 ETH; tax 0.000686076347680557 = 1% of it; the seller's WETH output ≈ 0.0679216 ETH. |
| 4 | Tax split 50/50 between Clanker and the creator recipient (0.5% minimum binding) | **Confirmed.** Both trades emit two equal `Credited` amounts on the FeeEscrow. |
| 5 | Event names behind topics `0x94828ef2`, `0xa8e5f107`, `0x05a13eff`, `0x4e45da44` are unknown | **Resolved by us** from the SDK ABIs: `Trade`, `ProtocolFeeCredited`, `CreatorTaxCredited` (hook) and `Credited` (FeeEscrow). FeeEscrow `Claimed` = `0x913c9923`. |
| 6 | mainnet.base.org rate-limits at 5 req/s | **Confirmed, and it is worse than that for history:** `eth_getLogs` returned HTTP 429 "request limit reached" even for a **10-block** range, while `eth_blockNumber` and `eth_call` worked. The public RPC cannot be used for indexing. |
| 7 | PoolManager holds ~70.1% of KELD (700,967,617.8 at ~block 73305412) | **Consistent:** 698,784,334.44 KELD (69.88%) at block 73308014. The difference fits trades in between. |

## 2. Claims not re-checked (still REPORTED)

| Claim | Why not checked | When to check |
|---|---|---|
| 1,403 swaps (784 buys, 619 sells), ~86.52 ETH, 347 tx senders, blocks 67823431–73303570 | No history-capable RPC here (public RPC refuses `getLogs`; Blockscout's API sits behind a Cloudflare challenge) | M2 |
| 65 holders excluding PoolManager/escrow/burn, from 2,083 Transfer logs | Same | M2/M3 |
| The top two holders hold identical balances (35,720,446.569 KELD each) | Same; addresses not given | M3 holder-anomaly check. No speculation until checked |
| Alchemy free tier: `eth_getLogs` capped at **10 blocks per call** on Base; 60 CU per call | alchemy.com not reachable here | Before choosing a provider (D-014) |
| publicnode served 50,000-block `getLogs` ranges | Host not allowed here; published limits unknown | D-014 test |
| Bankr API: write endpoints ~10 req/min per IP; key flags; no endpoint to read a key's own flags | docs.bankr.bot reachable but not yet re-read | M9 |
| Glidepath is for Doppler launches only, so KELD is not eligible | Conflicts in part with Bankr's skill docs ("may refuse to sell a token you earn fees on") | Only matters for a future execution track |
| Bankr webhooks are inbound only | — | M6/M9 |
| Market cap ~$8.5k, liquidity ~$7.7k, 24h volume ~$3.5k, 66 holders | Third-party feed snapshot | **Do not reuse.** Mavren computes its own |

## 3. Where Bankr and our plan agree

- Nobody can add or remove liquidity in KELD's launch pool. The only active option is a second pool you control, which splits liquidity and diverts taxed flow (D-008).
- Deterministic code for numbers; the LLM only labels and explains.
- Risk limits in code, separate from the LLM and the wallet provider.
- A custom indexer for this pool, because generic Uniswap V4 indexers will get the tax asymmetry wrong.
- Replay simulation before anything live.
- Treat strategies that only support price or create volume as off-limits, and get legal advice before any creator-operated liquidity.

## 4. Where we disagree with Bankr's roadmap, and why

| Bankr proposal | Our position |
|---|---|
| Phase 0 includes **automated fee claims** (`claimFor`) to a treasury | **No for v0.x.** A claim is a transaction; it breaks the read-only rule (D-002). Mavren will *track* claimable fees. Dan claims manually on clanker.world. Proposed as D-015. |
| Phase 0 dashboard as a **Bankr App** | **Later.** Backend first. Daily reports and Telegram give the same information without a UI dependency. |
| **Phase 3: go live with $300–$500** in a separate pool | **Gated.** Only after Version 3 shadow results and the readiness review (M14). Same position as D-011. |
| VPS/Fly + Postgres + Alchemy websocket "for real use" | **Not needed for Version 1.** KELD had ~1,400 swaps in ~13 days (reported). A scheduled job plus SQLite handles that. Revisit in Version 3 if shadow mode needs low latency. |
| "$17/day" fee estimate | Still unsupported. It assumes a share of volume a second pool would only get by diverting creator tax. |

## 5. Ideas from Bankr adopted into the plan (proposed)

1. **Tax-aware volume methodology (M2/M3):** gross volume = buys `|amount0| + tax` and sells `amount0`; net volume excludes tax. Both are reported, and every swap is joined to its `Trade` event by tx hash and log order.
2. **Launch facts for M1:** launch block 67823431, PoolKey and start tick are now confirmed, so M1 becomes smaller and faster.
3. **Toxic-flow metric (M3/M8):** the share of trades the price keeps moving against afterwards, used to judge a second pool.
4. **Holder anomaly checks (M3):** identical balances, fresh wallets receiving large amounts, and the like. Report facts only.
5. **Router behaviour (M8):** whether aggregators quote the hook tax correctly, and the `exactOutputRestricted` flag. Test with real quotes before simulating a second pool.
6. **Forked-chain pre-trade simulation (M13):** run every hypothetical shadow transaction against a local Base fork with `eth_call`.
7. **Contract and function-selector allowlist (gated execution track):** checked in Mavren's own code before anything is sent, because a Bankr key with `allowedRecipients` refuses raw contract calls.
8. **Dedicated Bankr account (gated execution track):** a separate account holding only experiment capital.
9. **Startup key check (M9):** Bankr has no endpoint to read a key's flags. A proposed probe is to call `/wallet/swap-quote` and refuse to start if it succeeds; it needs testing.

## 6. New facts that change decisions

- **D-014 (RPC provider) can no longer be "public RPC for development".** The public Base RPC refuses `getLogs`, and Alchemy's free tier reportedly allows only 10 blocks per log call (about 550,000 calls just to backfill KELD's ~5.5M blocks). Options to test in M2: publicnode (free; limits unknown), Alchemy pay-as-you-go (cost to measure), or other providers. Spending needs approval.
- **The creator wallet and the fee-recipient wallet are not Dan's Bankr wallet** (Bankr's statement; addresses confirmed onchain). Dan must confirm which addresses are his before any wallet view is built.

## 7. Founder-facing note on privacy

Bankr's reply mentions a country, inferred from a timezone. That kind of personal detail is not recorded in this public repository.
