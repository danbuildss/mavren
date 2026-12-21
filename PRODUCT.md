# PRODUCT

> Product definition and requirements. Items marked **(proposed)** are not approved; see `DECISIONS.md`.

## First supported market (APPROVED context, D-004)

| Field | Value | Verified onchain? |
|---|---|---|
| Token | Keldrin ($KELD); onchain name "keldrin", symbol "KELD" | Yes (spot-check) |
| Chain | Base (8453) | — |
| Contract | `0xc9aC8ABB30A5b390433DF02f285BB771fb2fCccC` | Yes (spot-check, block 73300293) |
| Launch protocol | Clanker V5 (`isLaunchToken` = true) | Yes (spot-check) |
| Pool | Uniswap V4, Clanker V5 hook, poolId `0x4698741c069992ea96a34df45c73ad6b9e46741cb3b8d72bbb88575837baac97`, paired with native ETH | Yes (spot-check); PoolKey recomputation in M1 |
| Tax | 1% buy / 1% sell; 0.5% Clanker, 0.5% creator reward slot | Yes (spot-check) |

## Users

1. **Dan (operator).** Wants an accurate daily picture of the KELD market and his creator rewards.
2. **Later: independent operators.** Want to fork Mavren and point it at their own token.

## v0.1 — "Understands and monitors the KELD market accurately"

Read-only. Each requirement must be backed by evidence in `BACKEND_PROOF.md`.

| ID | Requirement |
|---|---|
| R1 | **Discovery and verification.** *(Built in M1: `mavren verify`.)* From a token address, find and verify the pool ID, currencies, hook, tax configuration, fee recipients and locked-liquidity status. Every field is read onchain and stamped with a block number. |
| R2 | **Swap indexer.** *(Built in M2: `mavren sync`, `mavren stats`.)* Index every KELD trade from the launch block. Sync incrementally, survive restarts and handle reorgs. |
| R3 | **Market metrics.** Price, depth and price impact (±2/5/10%), volume, trade count, unique traders and volatility. Each has a written, versioned method in `docs/methodology/`. |
| R4 | **Holder distribution.** Balances from Transfer events, with protocol contracts (PoolManager, hook, escrow, burn, dividend contract) separated from ordinary holders. |
| R5 | **Creator fee accounting.** Tax credited per pool from hook events, current escrow `owed`, claim history, and a documented rule for attributing claims. |
| R6 | **Daily market-health report.** Deterministic JSON plus a readable Markdown rendering, with freshness and stale-data warnings. |
| R7 | **Telegram notification** of the daily report and threshold alerts (outbound only). |

## v0.2 — Simulation (later)

Historical replay of KELD trades. Hypothetical strategies (e.g. a separate LP pool, see D-008) benchmarked against passive holding, net of tax, gas and impermanent loss.

## Out of scope until separately approved

Any transaction signing or execution. A funded Mavren wallet. Deploying pools or tokens. A marketing website or dashboard. Paid services. LLM-generated numbers.

## Proposed, awaiting approval

- Bankr read-only wallet adapter: defer to after v0.1 (D-009).
- LLM narrative in reports: off by default, Bankr LLM gateway behind an adapter (D-010).
