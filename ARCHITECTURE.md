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
│   │   ├── uniswap-v4/        PoolKey/poolId, StateView reads, exact swap math (M3)
│   │   └── chainlink/         price-feed ABIs (M3)
│   ├── discovery/             token → pool verification ("market passport")
│   ├── indexer/               streams, resumable chunked sync, reorg guard, tax-aware trades, stats and checks (M2)
│   ├── store/                 SQLite (node:sqlite) schema and helpers (M2)
│   ├── metrics/               pool model, depth, impact, sell ceiling, USD (M3)
│   ├── accounting/            pure functions
│   ├── simulation/            (v0.2)
│   ├── reports/
│   ├── notify/                (M6)
│   ├── adapters/              wallet/, llm/ interfaces + implementations (later)
│   └── cli/                   `mavren verify | sync | stats | metrics`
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
| Telegram alerts | Bot API `sendMessage` | DOCUMENTED; built in M6 against a fake | **No** | Bot key as a GitHub secret; M6 |
| Liquidity provision in KELD pool | — | **Impossible by design** | — | D-008 |

## M2 as built: history indexer

- **Two providers, two jobs.** The official RPC (`MAVREN_RPC_URL`) decides the target block (latest *finalized*), supplies checkpoint hashes and answers `balanceOf` spot checks. The history RPC (`MAVREN_HISTORY_RPC_URL`, publicnode by default) serves only `eth_getLogs`. The history provider's block tags are never trusted (`docs/research/2026-12-21-history-provider-test.md`).
- **Fail closed at every step.** The sync runs only on a VERIFIED passport. Every log is validated: block range, contract, filter, strict decoding. Logs in one block must share one hash. Any surprise stops the sync.
- **Atomic progress.** Each chunk's logs and its stream cursor are written in one SQLite transaction, so a crash resumes cleanly. Derived tables (`trades`) are rebuilt from logs on every sync, so they are deterministic.
- **Schema** (`src/store/db.ts`, version 1): `meta`, `cursors`, `checkpoints`, `logs` (raw log plus decoded args, bigints as decimal text) and `trades`.
- Method and checks: `docs/methodology/trade-history.md`.

## M3 part A as built: pool model and metrics

- **Exact math, proven by replay.** `src/protocols/uniswap-v4/math.ts` ports Uniswap's MIT math libraries to TypeScript bigint, including rounding and overflow behaviour. `swap.ts` is Mavren's own swap loop (Pool.sol is BUSL-1.1 and was not copied). The model is trusted only because it reproduces every real swap to the wei (`pool-replay-exact`).
- **Offline metrics, online checks.** `mavren metrics` reads only the database. Everything that needs the chain happens in `sync` and is stored in `meta.online_checks`:
  - the pool state vs StateView
  - the USD feed vs `latestRoundData`
  - the synced block's timestamp
- **Dollar values (D-017).** The sync resolves the configured Chainlink proxy to its aggregator (description must match, fail closed) and indexes the aggregator's `AnswerUpdated` events as stream `usd:AnswerUpdated`. The price at a block is the last update at or before it. Staleness beyond the heartbeat gives DEGRADED, never a silent number.
- **Timestamps are read, not computed.** New table `blocks` (block, hash, timestamp) for every block with a swap, transfer or liquidity change. Base's block interval is not constant. The table is additive (`CREATE TABLE IF NOT EXISTS`), so the schema stays version 1. Existing databases fill it on their next sync. A database whose stored plan predates M3 asks for a re-sync.
- **Plan.** `IndexPlan` now also carries the tick spacing, launch price and tick, decimals, exact tax rates, the StateView address and the resolved USD feed. All of these come from the verified passport and the chain.

## M3 part B as built: activity, traders, holders

- **New read method:** `getTransaction` joins the read-only allowlist (`src/chain/readOnlyChain.ts`). It is a read; nothing can sign or send.
- **New tables:** `txs` (sender of every trade transaction, block hash checked) and `accounts` (code kind of every holder at the synced block). Both are additive, so the schema stays version 1.
- **`src/metrics/flow.ts`:** volume windows, traders (senders and wallets by token flow), volatility, markouts, holders and holder facts, as pure functions over the database.
- **`src/crosscheck/geckoterminal.ts`:** a validated, fail-soft adapter. The CLI stores one snapshot after each sync. Metrics show it side by side; it never changes a number or the status (D-018).
- **Concurrency:** batched reads (timestamps, senders, code) run concurrently while the adapter keeps them spaced. A full sync from empty takes about 8 minutes.

## M4 as built: creator fee accounting

- **`src/fees/accounting.ts`:** a pure ledger over stored events. It covers earned (hook credits), escrow credits matched by transaction, claims split per D-012, and the unclaimed balance. Used by `mavren fees`.
- **Escrow read:** at every sync, `owed(recipient, currency)` is read from the official RPC at the target block and stored in meta `escrow_owed`; the report must equal it to the wei. Its ABI fragment comes from clanker-sdk 5.1.1.
- **Timestamps:** `sync` now also stores block timestamps for escrow events, so claims have dates and dollar values.
- **Read-only:** no claim path exists in the code (D-015). Claiming stays a manual action for the recipient.

## M5 as built: daily market-health report

- **`src/report/daily.ts`:** builds the report from `computeStats`, `computeMetrics` and `computeFees` at one block, plus `computeMetrics` at the block 24 hours earlier. Rendering uses fixed templates; there is no LLM (D-010).
- **Deterministic:** the report time is a parameter. The module reads no clock and makes no network call.
- **Status:** per D-019, with thresholds in `config/report-thresholds.json`, validated by zod.
- **Output:** `data/reports/<market>/<date>.json` and `.md` (not committed: `data/` is ignored). M6 will send these.

## M6 as built: automatic running and Telegram

- **`src/notify/telegram.ts`:** a send-only Bot API client with validated responses. The key never appears in an error.
- **`src/notify/run.ts`:** decides what is due (`planMessages`: daily brief, one grouped alert, status notice, recovery) and sends it in order, recording each success in a small state file. A failed send leaves the rest for the next run.
- **`src/report/wallets.ts`** (D-022, `market-read/1`): wallet stories (cost, proceeds, multiple, sold out, sources of transferred tokens) and the 24h market read (phase, new-buyer share, profit-takers, busiest hour). It is part of the report JSON (`read`, `wallets`).
- **`src/notify/messages.ts`** (D-021): turns a report into plain-language Telegram HTML from fixed rules; every number is taken from the report, never computed by an LLM. Times use `timeZone` from `config/notify.json`.
- **CLI:** `mavren notify` (with `--dry-run`) and `mavren telegram-connect`, the one-time setup that never prints the chat ID.
- **`.github/workflows/mavren.yml`:**
  - hourly at :07 UTC
  - read-only permissions, actions pinned to commits
  - the `data/` directory (database and notify state) is carried between runs with `actions/cache`
  - manual tasks: `connect-telegram` and `test-failure`
  - a failure step sends "Mavren run FAILED"
- **Setup and running:** see `docs/operations/automatic-running.md`.

## M7 as built: simulation engine
- `src/sim/pool.ts` — `SimPool`: a simulated V4 pool on the exact swap maths (`src/protocols/uniswap-v4/`), with positions, Uniswap-style fee attribution per swap step, add/remove liquidity and the amount needed to move the price.
- `src/sim/engine.ts` — `simulate()`: rebuilds the launch pool at `--from`, lets a strategy act, re-runs every real swap with the same amount in, runs arbitrage against a hypothetical second pool after every step, and keeps the ledger and daily snapshots. It is offline and reads only the database.
- `src/sim/strategies.ts` — the references `do-nothing` and `hold`. Strategies use a narrow context (buy, sell, provide, open pool, add, remove) and cannot overspend.
- `src/sim/run.ts` — config (`config/simulation.json`, `simulation-config/1`), the chosen strategy plus the references, the gas ×10 re-run, and the text summary.
- The swap maths now also returns `steps` (fee, liquidity, tick per step); existing results are unchanged.

## M8 as built: strategy library and benchmark (simulation/2, D-027)
- `src/sim/engine.ts` — optional best-price routing of a share of each real trade (`bestSplit`, `splitOutput`); an exact arbitrage shortcut (`roundTripCanPay`); trades capped at a pool's liquidity; hourly market measures (`market`) and routing totals (`routing`).
- `src/sim/pool.ts` — `capacityIn`, `hasLiquidity`, `setPriceIfEmpty`.
- `src/protocols/uniswap-v4/math.ts` — `getSqrtPriceAtTick` results are cached (bounded); same values, about 6× faster runs.
- `src/sim/strategies.ts` — `rangeStrategy` (fixed, re-centred by swapping, re-centred beside the price), `rangeSpecs` (21), `strategyById`.
- `src/sim/benchmark.ts` — the grid (`config/benchmark.json`, `benchmark-config/1`), split into independent units (start × capital) merged in a fixed order; `runBenchmarkParallel` runs units on worker threads (`benchmark-worker.ts`), each with its own read-only use of the database. Output `benchmark/1`.
- CLI: `mavren benchmark [--jobs n] [--out dir] [--bench-config f]`; `simulate --strategy list`.

## M9 as built: weekly market review and second-pool census (weekly-review/1, census/1, D-028)
- `src/census/census.ts` — read-only, incremental scan of the PoolManager's `Initialize` (ETH as currency0) and `Swap` logs: Clanker launch pools (this market's hook), later pools for those tokens, and swaps of second pools with a fee of at most 1% and of their launch pools. Logs are decoded by Mavren itself and checked; each chunk is committed with its cursor. Tables `census_pools`, `census_swaps` (added with `CREATE TABLE IF NOT EXISTS`; schema version unchanged).
- `src/report/weekly.ts` — the weekly review from the database only (`buildWeeklyReview`, `renderWeekly`, `saveWeekly`); depends on the review time only through its week. Settings `config/weekly.json` (`weekly-config/1`).
- `src/notify/messages.ts` (`renderWeeklyBrief`) and `src/notify/run.ts` (`weeklyDue`; `notify/3`, state field `lastWeekly`) — the Monday message, sent once per week with a 24-hour catch-up, archived with `--archive`.
- Workflow: a `census` step after `sync` (`continue-on-error`, 10 minutes). The review says when the census is behind.
- CLI: `mavren weekly [--at] [--out] [--weekly-config]`; `mavren census [--chunk] [--weekly-config]`.

## D-029 as built: history backup
- `src/store/backup.ts` — `makeBackup` (weekly, `VACUUM INTO` a consistent copy, plus the notify state and a `backup/1` manifest of SHA-256 fingerprints, the synced block and the history digest; refuses a history whose checks fail) and `restoreBackup` (never overwrites; checks fingerprints, market, block, digest and the offline checks on a working copy before putting it in place).
- CLI: `mavren backup [--out] [--force]`, `mavren restore --backup <dir>`; `notify` writes a report's reasons to the run log.
- Workflow: restore the latest `mavren-backup` download only when the cache had no database (`continue-on-error`); weekly backup after the daily work, uploaded for 90 days; a `restore-drill` task that restores into a spare copy and compares digests. Permission `actions: read` added.
