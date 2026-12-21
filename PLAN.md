# PLAN

> Milestones in order. **Each milestone needs founder approval before it starts.** Only M0 is in progress. Everything else is proposed.

Priority order (founder instructions §8): reliable data → correct calculations → repeatable processing → security → strategy simulation → financial accounting → operational reliability → user interfaces.

## v0.1 — Understands and monitors the KELD market accurately

| # | Milestone | Delivers | Proof of done |
|---|---|---|---|
| M0 | Operating system and research | These documents, research notes, decision register | Founder review |
| M1 | **Market discovery and verification** | `mavren verify`: reads factory, hook, PoolManager and StateView for KELD and writes a "market passport" (pool ID, currencies, hook, tax, split, recipients, launch block, current price, locked-liquidity evidence), each field with block number and source | The passport matches BaseScan by hand. Pool ID recomputed from PoolKey. Unit tests on recorded fixtures. One live run recorded in `BACKEND_PROOF.md` |
| M2 | Event indexer | SQLite store; incremental sync of `Trade`, `Swap`, tax-credit, escrow and KELD `Transfer` events from the launch block; reorg buffer; restart-safe | Kill/restart test; row counts reconcile with an independent block explorer for a sample range; idempotent re-sync |
| M3 | Market metrics v1 | Price, depth (±2/5/10%), price impact, volume, trades, unique traders, volatility, holder distribution with protocol contracts labeled | Each metric has a `docs/methodology/` file with a worked example; fixture tests; spot-checks against an independent source |
| M4 | Fee accounting | Accrued per recipient (KELD only), escrow `owed`, claims, attribution (D-012) | Totals reconcile with `owed` onchain at a given block |
| M5 | Daily report | Deterministic JSON + Markdown; stale-data detection | Same inputs → byte-identical report; stale RPC → report marked degraded |
| M6 | Telegram notifications | Daily report and threshold alerts, outbound only | Test bot in a private chat; failure and retry tests |

## v0.2 — Auditable simulations

| M7 | Simulation engine | Replay indexed KELD trades; strategy interface; first strategies: (a) hypothetical separate LP pool (D-008 option A), (b) passive holding benchmark; costs include tax, gas and impermanent loss | Deterministic re-runs; hand-checked small scenarios |
| M8 | Optional adapters | Bankr read-only wallet adapter (D-009); optional LLM narrative with a number lock (D-010) | Adapter contract tests; a narrative with a stray number is rejected |

## v0.3 and v1.0 — later, separately planned

Risk and accounting engine, multi-token configuration, other venues (Uniswap V4/V3, Aerodrome), open-source hardening. Any execution needs its own scope, legal and security review, tested limits and readiness evidence (`SECURITY.md` §4).

## Recommended first engineering task

**M1 — market discovery and verification for KELD.** Everything else depends on knowing the real pool ID, quote currency, tax configuration and launch block. It is also the cheapest way to settle the open protocol questions (`docs/research/2026-12-21-protocol-research.md` §3).

It needs: a Base RPC endpoint (public `mainnet.base.org` is now reachable; no paid service). A research spot-check already confirmed the core reads work (`docs/evidence/2026-12-21-keld-config-spotcheck.md`). M1 turns that into tested, reproducible code.
