# TASKS

> Only tasks inside an approved milestone may be worked on.

## Now — M0 Operating system and research (in progress)

- [x] Inspect repository: empty, no commits, public, default branch `main` (2026-12-21)
- [x] Research Clanker V5, Uniswap V4 and Bankr from official sources → `docs/research/2026-12-21-protocol-research.md`
- [x] Review Bankr's and Jackie's recommendations → `docs/research/2026-12-21-input-review.md`
- [x] Create the Markdown operating system
- [x] Onchain spot-check of KELD's V5 configuration → `docs/evidence/2026-12-21-keld-config-spotcheck.md`
- [x] Write end-to-end roadmap, Versions 1–4 → `PLAN.md` (PROPOSED, 2026-12-21)
- [x] Draft research request for Bankr → `docs/research/prompts/2026-12-21-bankr-research-request.md`
- [x] **Founder:** send the research request to Bankr and share the reply
- [x] **Claude:** compare Bankr's reply with `PLAN.md` and research notes → `docs/research/2026-12-21-bankr-research-review.md`; plan updated
- [ ] **Founder:** review the documents
- [x] **Founder:** decide D-007: keep public (2026-12-21)
- [x] **Founder:** approve the push of this branch (2026-12-21)
- [ ] **Founder:** approve or amend PROPOSED decisions D-009 and D-010 (D-011 approved 2026-12-29 with D-008) (D-005, D-013, D-014 approved with M1; D-006 with M2; D-012 and D-015 with M4)
- [x] **Founder:** approve M1 (2026-12-21)
- [x] **Founder:** choose the open-source license → Apache-2.0 (D-016, 2026-12-21)

## Done — M1 Market passport (merged 2026-12-21, PR #3)

- [x] Allow a Base RPC host in the build environment (personal `mavren` environment, 2026-12-21)
- [x] Scaffold TypeScript project (only what M1 needs)
- [x] Vendor V5 ABIs (factory, hook) from clanker-sdk 5.1.1, with notice (`THIRD_PARTY_NOTICES.md`). The escrow ABI is deferred to M4, where it's used
- [x] Implement `mavren verify` and the market passport
- [x] Record fixtures and unit tests; live runs → `BACKEND_PROOF.md`
- [x] Methodology → `docs/methodology/market-passport.md`
- [x] CI workflow (typecheck, tests, build)
- [x] **Founder:** review and merge the M1 pull request

## Done — M2 Trade and holder history (merged 2026-12-21, PR #4)

- [x] **Founder:** approve M2 and D-006 (2026-12-21)
- [x] Allow three free Base RPC hosts in the `mavren` environment: publicnode, dRPC, LlamaRPC (2026-12-21)
- [x] Step 1: test the free providers → `docs/research/2026-12-21-history-provider-test.md`
- [x] Choose primary and backup provider: publicnode (primary), dRPC (cross-check); LlamaRPC unusable
- [x] Step 2: SQLite store, resumable sync with reorg guard, `mavren sync` and `mavren stats`
- [x] Tax-aware trade records (gross and net); tax credits, escrow credits and claims, transfers, liquidity changes
- [x] Verify: Bankr's 1,403 swaps reproduced; dRPC and publicnode identical over the launch period; restart test; identical re-runs
- [x] Tests, methodology (`docs/methodology/trade-history.md`), evidence (`docs/evidence/2026-12-21-m2-history.md`), docs
- [x] **Founder:** review and merge the M2 pull request

## Done — M3 Market metrics (merged 2026-12-21, PRs #5 and #6)

- [x] **Founder:** approve M3, dollar values via Chainlink (D-017) and GeckoTerminal cross-checks (D-018) (2026-12-21)
- [x] Allow `docs.chain.link`, `reference-data-directory.vercel.app` and `api.geckoterminal.com` in the `mavren` environment (2026-12-21)
- [x] Part A: Uniswap V4 swap math (tested against Uniswap's own test values), replay of every real KELD swap, price, depth, price impact, sell ceiling, ETH/USD from Chainlink; pull request
- [x] **Founder:** review and merge the M3 part A pull request (PR #5)
- [x] Part B: volume windows, unique traders, volatility, holder classification and concentration, toxic flow, holder anomalies, GeckoTerminal cross-check; pull request
- [x] **Founder:** review and merge the M3 part B pull request (PR #6)

## Done — M4 Creator fee accounting (merged 2026-12-21, PR #7)

- [x] **Founder:** approve M4, D-012 (proportional claim attribution) and D-015 (no automatic claims) (2026-12-21)
- [x] Escrow balance read at every sync; claim block timestamps
- [x] `mavren fees`: earned (exact, windows, USD), claims, unclaimed, recipients, Clanker share; attribution per D-012
- [x] Checks: creator credits in escrow, claims within balance, attribution sums, escrow balance equals onchain
- [x] Tests, methodology (`docs/methodology/fee-accounting.md`), evidence, docs; pull request
- [x] **Founder:** review and merge the M4 pull request (PR #7)
- [ ] **Founder (optional):** confirm whether the creator reward address `0x0AC6…9726` is yours

## Done — M5 Daily market-health report (merged 2026-12-22, PR #8)

- [x] **Founder:** approve M5 and the status rules (D-019) (2026-12-22)
- [x] `mavren report`: one daily JSON + Markdown from stats, metrics and fees; 24h changes; notable items; status with reasons
- [x] Thresholds in `config/report-thresholds.json` (versioned)
- [x] Tests: byte-identical repeat runs, stale data gives DEGRADED, failed check gives FAILED, numbers equal metrics/fees
- [x] Methodology (`docs/methodology/daily-report.md`), evidence, docs; pull request
- [x] **Founder:** review and merge the M5 pull request (PR #8)

## Now — M6 Telegram and automatic running (APPROVED 2026-12-22, in progress)

- [x] **Founder:** approve M6, GitHub Actions, hourly alerts, daily report at 08:00 UTC (D-020) (2026-12-22)
- [x] **Founder:** create the Telegram bot (2026-12-22)
- [x] Telegram sender (send-only, key never logged); `mavren telegram-connect`
- [x] `mavren notify`: daily report once a day, new notable items and status problems once each, state remembered
- [x] GitHub Actions workflow: hourly, cached database, failure message, manual connect and test-failure buttons
- [x] Tests with a fake Telegram; setup guide; docs; pull request
- [x] **Founder:** review and merge the M6 pull request (PR #9)
- [x] **Founder:** after merge, save `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` as GitHub secrets (guided) (2026-12-22)
- [x] A deliberate failure produces a message (2026-12-22)
- [ ] One week of reports on time (2026-12-22 to 2026-12-29), then tune thresholds; consider a daily report archive

### M6 follow-up — founder-level messages and a reliable trigger (D-021, APPROVED 2026-12-22)

- [x] **Founder:** approve cron-job.org as the hourly trigger, the message redesign and the fixes (2026-12-22)
- [x] Fix the false FAILED from the Chainlink proxy delay (measured 31 s; allowance 120 s)
- [x] Plain-language daily brief, one grouped alert per run, system notices apart from market news, times in UTC+1
- [x] Calmer failure notice without a link preview
- [x] **Founder:** create a GitHub key limited to mavren + Actions, and the cron-job.org job; test run answered 204 and started run 51029584971 (success) (2026-12-22)
- [ ] **Founder:** review and merge the pull request
- [ ] Watch the first runs after merge: one run per hour, the new brief at 09:00 UTC+1
- [x] **Founder:** approve wallet stories, Basescan links and a market read (D-022) (2026-12-22)
- [x] `market-read/1`: wallet stories, phase, busiest hour, what to watch; tests; methodology
- [ ] **Founder:** review and merge the D-022 pull request
- [x] **Founder:** approve comparing GeckoTerminal at the same moment (D-023) (2026-12-22)
- [x] Same-minute price and same-24-hours volume from GeckoTerminal's candles; `report-thresholds/2`; tests
- [x] **Founder:** review and merge the D-023 pull request (PR #12)
- [x] **Founder:** approve retries for passing Telegram errors (D-024) (2026-12-22)
- [x] Retry a network error or 5xx twice (3 s apart), and a 429 as long as Telegram asks (≤ 30 s); tests
- [x] **Founder:** review and merge the D-024 pull request (PR #13)
- [ ] Before 2027-12-21: renew the GitHub key (it expires then); before 2028-03-10: move off GitHub API version 2022-11-28 (GitHub marks it deprecated)

## Done — M7 Simulation engine (merged 2026-12-22, PR #14)

- [x] **Founder:** approve M7 and its three assumptions (2026-12-22)
- [x] Swap maths reports fees per step (existing results unchanged)
- [x] Hypothetical pool: positions, fees, add/remove liquidity
- [x] Engine: counterfactual replay of real trades, arbitrage between pools, ledger, daily snapshots
- [x] Strategies: do nothing, hold
- [x] `mavren simulate`; methodology; gas assumption from real receipts
- [x] Tests: do nothing = history to the wei; byte-identical; hand-checked arbitrage and fees
- [x] **Founder:** review and merge the M7 pull request (PR #14)

## Done — M6 close-out (merged 2026-12-29, PR #15)

- [x] One-week review of the hourly running (2026-12-29)
- [x] Daily-report archive (`notify --archive`, 90-day run download)
- [x] Alert replay by kind and a threshold proposal
- [x] **Founder** approved: holder alerts from 2% of supply; the brief keeps 1% (2026-12-29)
- [x] **Founder:** review and merge the close-out pull request (PR #15)

## Done — M8 Strategy library and benchmarks (merged 2026-12-29, PR #16)

- [x] **Founder:** approve M8 and its three assumptions (2026-12-29)
- [x] Routing evidence: 40 second pools (fee ≤ 1%) of 19 Clanker tokens got 0.44% of trading, but none held real liquidity → no usable evidence; benchmark shows 0/50/100% (`docs/research/2026-12-29-second-pool-routing.md`)
- [x] Engine (simulation/2): best-price routing of real trades between pools; hourly depth and swing measures; exact arbitrage shortcut; trades capped at a pool's liquidity
- [x] Strategies: fixed full/wide/narrow ranges at 0.05%, 0.3% and 1%; re-centring at most hourly, by swapping or beside the price (21 in all)
- [x] Benchmark grid (3 starts × 4 amounts × 21 strategies × 3 routing shares, plus gas ×10) and its results (`docs/evidence/2026-12-29-m8-benchmark.md`)
- [x] Tests; methodology; evidence
- [x] **Founder:** review and merge the M8 pull request (PR #16)

## Done — D-008 decided (2026-12-29)

- [x] **Founder:** chose option C (intelligence only for KELD) with three conditions to revisit a second pool; D-011 approved
- [x] **Founder:** review and merge the decision pull request (PR #17)

## Now — M9 Weekly market review (APPROVED 2026-12-29, D-028)

- [x] **Founder:** approve the weekly review; defer Bankr and LLM add-ons; Version 3 on hold
- [x] Second-pool census of Clanker tokens (`mavren census`), kept up to date by the hourly run
- [x] `mavren weekly`: the review, deterministic, from the database
- [x] Telegram: Monday 08:00 UTC, archived with the daily report
- [x] Tests; methodology; evidence (last week rebuilt and compared with the 2026-12-29 hand review)
- [ ] **Founder:** review and merge the M9 pull request
- [ ] After merge: check the census on the first hourly run, and the first weekly review on Monday 4 January 2027 at 08:00 UTC

## Now — D-029 History backup (APPROVED 2026-12-31)

- [x] **Founder:** approve the weekly backup ("Approve backup")
- [x] `mavren backup` / `mavren restore`, checked by fingerprints, block, digest and the history checks
- [x] Workflow: weekly backup download (90 days), automatic restore when the cache is empty, `restore-drill` task, reasons in the run log
- [x] Tests (229/229) and a live round trip on the real database
- [ ] **Founder:** review and merge the pull request
- [ ] After merge: the first backup appears on the first run; then run **restore-drill** once (Actions → Mavren → Run workflow → restore-drill)

## Later

See `PLAN.md` (M2–M18, Versions 1–4).

- ~~**Before about April 2027:** plan a fallback for the free provider's 310-day log window.~~ Addressed by D-029 (weekly backup), once its drill passes on GitHub. A sync from an empty database with no backup would still fail after about April 2027.
- Renew the cron-job.org GitHub key before 2027-12-21.

## Open questions for the founder

1. Do you have access to the Keldrin codebase? It may contain reusable indexer or provenance code. I won't change it, only read it.
2. Onchain, KELD has one reward recipient (`0x0AC6…9726`) and a different creator/admin address (`0x783f…2b2e`). Is that what you expect?
