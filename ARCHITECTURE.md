# ARCHITECTURE

> **Status:** D-005, D-006, D-013 and D-014 are APPROVED. Code exists for `config/`, `chain/`, `protocols/`, `discovery/` and `cli/` (M1), and `indexer/` and `store/` (M2). The rest of this document is still a proposal.

## 1. Design rules

1. **Layers only depend downwards:** sources → indexer/store → metrics/accounting → simulation → reports → notifications. Execution does not exist in v0.x.
2. **Pure calculation core.** Metrics, accounting and simulation are pure functions over stored data. They do no network calls, so they can be reproduced from fixtures.
3. **Every number carries provenance:** chain, block number, block hash, source (contract and method, or event and tx hash), methodology version and timestamp.
4. **Fail closed.** Stale or inconsistent data produces a clearly marked degraded report, never a silently wrong one.
5. **Adapters at every external boundary:** RPC provider, wallet provider (Bankr), LLM provider and notifier.

## 2. Components

```
            ┌──────────────── sources (adapters) ─────────────────┐
            │ RPC (any JSON-RPC: Alchemy / public Base RPC)        │
            │ Wallet (Bankr read-only, optional, later)            │
            │ Cross-check (DexScreener / Clanker API, optional)    │
            └───────────────┬─────────────────────────────────────┘
                            ▼
  protocols/clanker-v5   protocols/uniswap-v4   (ABIs, decoders, pool math)
                            ▼
  discovery ──► indexer (cursor, block-range paging, reorg buffer) ──► store (SQLite)
                            ▼
        metrics (price, depth, volume, volatility, holders)   accounting (tax, escrow, claims)
                            ▼
                 simulation (v0.2: replay + strategies + benchmark)
                            ▼
                 reports (JSON → Markdown; optional LLM narrative, numbers locked)
                            ▼
                 notify (Telegram, outbound only)
```

## 3. Proposed repository structure

```
mavren/
├── *.md                       operating system (this file, CLAUDE.md, …)
├── docs/
│   ├── research/              dated research notes with sources
│   ├── methodology/           versioned calculation methods (one file per metric)
│   ├── integrations/          per-provider notes (Bankr, Alchemy, Telegram)
│   ├── operations/            runbooks
│   └── evidence/              raw outputs referenced by BACKEND_PROOF.md
├── templates/                 DECISION, RESEARCH, SESSION_REPORT
├── config/
│   ├── example.env            no secrets, placeholders only
│   └── markets/keld-base.json token address, chain, labels (no secrets)
├── src/
│   ├── config/                schema validation (zod) and loading
│   ├── chain/                 read-only RPC adapter (adds getLogs in M2), request spacing, record/replay
│   ├── protocols/
│   │   ├── clanker-v5/        ABIs (vendored from clanker-sdk, MIT), reads, decoders
│   │   └── uniswap-v4/        PoolKey/poolId, StateView reads, tick math
│   ├── discovery/             token → pool verification ("market passport")
│   ├── indexer/               streams, resumable chunked sync, reorg guard, tax-aware trades, stats and checks (M2)
│   ├── store/                 SQLite (node:sqlite) schema and helpers (M2)
│   ├── metrics/               pure functions
│   ├── accounting/            pure functions
│   ├── simulation/            (v0.2)
│   ├── reports/
│   ├── notify/                (M6)
│   ├── adapters/              wallet/, llm/ interfaces + implementations (later)
│   └── cli/                   `mavren verify | sync | report`
├── tests/
│   ├── unit/
│   ├── fixtures/              recorded onchain responses with block numbers
│   └── live/                  opt-in tests against a real RPC (never in default CI)
└── .github/workflows/         CI: typecheck, lint, unit tests
```

Directories are created only when the milestone that needs them is approved. There is no `execution/` directory. Future execution needs its own approved scope (`SECURITY.md` §4).

## 4. Proposed stack

| Need | Proposal | Why | Alternative |
|---|---|---|---|
| Language | TypeScript, Node 22 LTS | Founder brief; viem ecosystem | — |
| Chain client | viem 2.x | Typed ABI decoding; peer dependency of the Clanker SDK | ethers |
| V5 ABIs | Vendor the needed ABIs from `clanker-sdk` (MIT, compatible with Mavren's Apache-2.0), keeping its license notice | The full SDK pulls in deploy and CLI dependencies we don't need | Depend on `clanker-sdk` |
| Tick math | Small bigint port of Uniswap TickMath/SqrtPriceMath, tested against Uniswap's own test vectors | Exact integer math, no JSBI, few dependencies | `@uniswap/v4-sdk` |
| Validation | zod | Config and API response validation | — |
| Storage | SQLite via Node's built-in `node:sqlite` (no dependency) | Self-hostable, zero ops, reproducible | Postgres later (D-006) |
| Tests | Vitest | Founder brief | — |
| RPC | Any JSON-RPC behind an adapter; Alchemy preferred | Needs `eth_getLogs` over long ranges | Public Base RPC for development |
| Scheduling | GitHub Actions cron *or* a small always-on host | See `AUTOMATION.md` | — |

## 5. Capability matrix

What each capability needs, and whether that need is confirmed today.

| Capability | Data source | Method confirmed in docs/source | Confirmed onchain for KELD | Blocker |
|---|---|---|---|---|
| Is KELD a V5 token? | Factory `isLaunchToken` | Yes | **No** | RPC access |
| Pool ID | Factory `creatorRights(token)` | Yes | **No** | RPC access |
| Currencies, hook, tax, recipients | Hook `poolConfig`, `poolFeeSlots` | Yes | **No** | RPC access |
| Locked liquidity | Hook design ("blocks every add and removal") + no `ModifyLiquidity` events after seeding | Docs yes | **No** | RPC access |
| Current price and tick | StateView `getSlot0` | Yes (v4-periphery) | **No** | RPC access |
| Depth and price impact | Tick math over the single band | Method yes | **No** | RPC + tick math |
| Trade history and volume | Hook `Trade` + PoolManager `Swap` | Events yes | **No** | Tax-delta semantics unverified (research §3.4) |
| Holder distribution | ERC-20 `Transfer` logs | Standard | **No** | Log range limits (provider) |
| Creator tax accrued for KELD | Hook `CreatorTaxCredited(poolId…)` | Yes | **No** | RPC access |
| Escrow balance | FeeEscrow `owed` | Yes | **No** | Recipient address needed |
| Claim history | FeeEscrow `Claimed` | Yes | **No** | Attribution rule (D-012) |
| Wallet portfolio via Bankr | `GET /wallet/portfolio` (read-only key) | Bankr skill docs | **No** | Read-only key; deferred (D-009) |
| LLM narrative | Bankr LLM gateway | Bankr skill docs | **No** | Paid credits; deferred (D-010) |
| Telegram alerts | Bot API `sendMessage` | Not yet researched | **No** | Bot token; M6 |
| Liquidity provision in KELD pool | — | **Impossible by design** | — | D-008 |

## M2 as built: history indexer

- **Two providers, two jobs.** The official RPC (`MAVREN_RPC_URL`) decides the target block (latest *finalized*), supplies checkpoint hashes and answers `balanceOf` spot checks. The history RPC (`MAVREN_HISTORY_RPC_URL`, publicnode by default) serves only `eth_getLogs`. The history provider's block tags are never trusted (`docs/research/2026-12-21-history-provider-test.md`).
- **Fail closed at every step.** The sync runs only on a VERIFIED passport. Every log is validated: block range, contract, filter, strict decoding. Logs in one block must share one hash. Any surprise stops the sync.
- **Atomic progress.** Each chunk's logs and its stream cursor are written in one SQLite transaction, so a crash resumes cleanly. Derived tables (`trades`) are rebuilt from logs on every sync, so they are deterministic.
- **Schema** (`src/store/db.ts`, version 1): `meta`, `cursors`, `checkpoints`, `logs` (raw log plus decoded args, bigints as decimal text) and `trades`.
- Method and checks: `docs/methodology/trade-history.md`.
