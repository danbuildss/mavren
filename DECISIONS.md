# DECISIONS

The project's commitment register. **Only entries marked APPROVED (or VERIFIED) commit the project.** `Notes.MD` is never an approval.

Statuses: **OPEN** (unresolved) · **PROPOSED** (recommendation awaiting approval) · **APPROVED** (explicitly approved by the founder) · **VERIFIED** (approved and backed by evidence) · **SUPERSEDED** (replaced, with a link to the replacement).

IDs are `D-NNN` and are never reused. Template: `templates/DECISION.md`.

## Index

| ID | Title | Status |
|---|---|---|
| D-001 | Project name "Mavren" (working name) | APPROVED |
| D-002 | Phase 1 is strictly read-only | APPROVED |
| D-003 | Repository operating system and workflow | APPROVED |
| D-004 | First research market: KELD on Base | VERIFIED |
| D-005 | Core stack: TypeScript + viem + Vitest | APPROVED |
| D-006 | Storage: SQLite first, Postgres later, no Supabase in v0.1 | APPROVED |
| D-007 | Notes.MD in a public repository | APPROVED |
| D-008 | Where Mavren may ever make markets for KELD: option C, intelligence only, with conditions to revisit | APPROVED |
| D-009 | Bankr wallet integration deferred to after v0.1 | PROPOSED |
| D-010 | LLM narrative off by default; numbers never from the LLM | PROPOSED |
| D-011 | No capital, funded wallet or new pool before simulation evidence | APPROVED |
| D-012 | Creator-fee attribution method | APPROVED |
| D-013 | Vendor V5 ABIs; port tick math with Uniswap test vectors | APPROVED |
| D-014 | RPC behind an adapter; provider chosen by test in M2 | APPROVED |
| D-015 | Mavren tracks fee claims but never claims in v0.x | APPROVED |
| D-016 | Open-source license: Apache-2.0 | APPROVED |
| D-017 | Dollar values from the Chainlink ETH/USD feed on Base | APPROVED |
| D-018 | GeckoTerminal public API as a cross-check only | APPROVED |
| D-019 | Daily report status rules: stale after 1 hour; GeckoTerminal disagreement degrades | APPROVED |
| D-020 | Automatic running on GitHub Actions; Telegram delivery (daily 08:00 UTC, hourly alerts) | APPROVED |
| D-021 | cron-job.org as the hourly trigger; founder-level Telegram messages | APPROVED |
| D-022 | Wallet stories, Basescan links and a rule-based market read in messages | APPROVED |
| D-023 | GeckoTerminal cross-check at the same moment as Mavren's block | APPROVED |
| D-024 | Retry passing Telegram errors within a run | APPROVED |
| D-025 | M7 simulation engine and its three assumptions | APPROVED |
| D-026 | M6 close-out: daily-report archive and an alert-tuning proposal | APPROVED |
| D-027 | M8 strategy library and benchmarks, with three assumptions | APPROVED |
| D-028 | M9 is a weekly market review with a second-pool watch; Bankr and LLM add-ons deferred; Version 3 on hold | APPROVED |
| D-029 | Weekly history backup, restored automatically when the stored copy is missing | APPROVED |

---

### D-001 — Project name "Mavren" (working name)
- **Date:** 2026-12-21 · **Status:** APPROVED
- **Context:** The founder's instructions and repository use the name Mavren.
- **Decision:** Use "Mavren" as the working name.
- **Evidence:** Founder operating instructions, 2026-12-21.
- **Consequences:** Trademark, domain and X handle availability are **not checked**. Revisit before any public launch.

### D-002 — Phase 1 is strictly read-only
- **Date:** 2026-12-21 · **Status:** APPROVED
- **Context:** Founder instructions §11 and the brief's security requirements.
- **Decision:** No signing, submitting, swapping, claiming, transferring, approving or liquidity changes. No private keys. Future execution interfaces are disabled by default and need a separately approved scope.
- **Consequences:** See `SECURITY.md`.

### D-003 — Repository operating system and workflow
- **Date:** 2026-12-21 · **Status:** APPROVED
- **Decision:** Use the Markdown operating system and the READ → … → STOP cycle in the founder's instructions.
- **Consequences:** See `CLAUDE.md` and `WORKFLOW.md`.

### D-004 — First research market: KELD on Base
- **Date:** 2026-12-21 · **Status:** VERIFIED (V5 status confirmed onchain at block 73300293)
- **Decision:** Keldrin ($KELD), `0xc9aC8ABB30A5b390433DF02f285BB771fb2fCccC`, Base 8453, stated to be Clanker V5.
- **Evidence:** `isLaunchToken(KELD)` = true on the Base V5 factory at block 73300293 (`docs/evidence/2026-12-21-keld-config-spotcheck.md`).

### D-005 — Core stack: TypeScript + viem + Vitest
- **Date:** 2026-12-21 · **Status:** APPROVED
- **Options:** TypeScript/viem (brief) · TypeScript/ethers · Python/web3.py.
- **Evidence:** The Clanker SDK is TypeScript with viem as a peer dependency (v5.1.1), and its V5 ABIs can be reused. viem 2.58.x and Vitest 5.1.x are current on npm (checked 2026-12-21).
- **Recommendation:** TypeScript on Node 22 LTS, viem, zod, Vitest. Minimal other dependencies.
- **Approved:** by the founder in chat on 2026-12-21, together with M1 ("Approve M1").

### D-006 — Storage: SQLite first, Postgres later, no Supabase in v0.1
- **Date:** 2026-12-21 · **Status:** APPROVED
- **Context:** The brief says SQLite plus optional Postgres. A later message suggested Supabase.
- **Recommendation:** SQLite for v0.1, so anyone can fork and run it with zero infrastructure. Keep SQL portable so Postgres (which Supabase is) can be added when there is a persistent deployment. Supabase adds an account, a cost path and a hosted dependency without a v0.1 need.
- **Approved:** by the founder in chat on 2026-12-21, together with M2. Implementation: Node's built-in `node:sqlite` (no new dependency).

### D-007 — Notes.MD in a public repository
- **Date:** 2026-12-21 · **Status:** APPROVED (option 2)
- **Context:** `danbuildss/mavren` is **public**. The workflow needs agents to read `Notes.MD` from the repository. The founder's rules also say to keep founder-private notes out of anything published.
- **Options:**
  1. Make the repository private until v1.0. Notes.MD stays in git.
  2. Keep the repository public and Notes.MD in git. Write only things you're happy to publish.
  3. Keep the repository public; add Notes.MD to `.gitignore` and keep it somewhere private. Agents can then only read it when you provide it.
- **Recommendation:** Option 1. It keeps the workflow intact and loses nothing; we can open-source the code when it is ready.
- **Approved decision:** Option 2. The repository stays public and Notes.MD stays in git. Approved by the founder in chat on 2026-12-21 ("Keep public and push"). Claude recommended option 1.
- **Consequences:** Everything in Notes.MD and the other documents is public. Write nothing there that should stay private. Secrets never go in the repository (`SECURITY.md` §3).

### D-008 — Where Mavren may ever make markets for KELD
- **Date:** 2026-12-21; decided 2026-12-29 · **Status:** APPROVED (option C)
- **Context:** Clanker V5's hook blocks every liquidity add and removal on KELD's launch pool (`docs/research/2026-12-21-protocol-research.md` §4).
- **Options:** (A) a separate pool on another venue · (B) inventory trading through the taxed pool · (C) intelligence only for KELD; liquidity engine built for venues where LP is possible.
- **Evidence and risks:** A fragments liquidity, competes with creator tax income and needs capital and a new pool. B pays 1% per trade, partly back to the creator, which resembles wash trading and may be refused by Bankr.
- **Recommendation:** C for v0.x. Use the v0.2 simulator to quantify A. Treat B as out of scope unless a legal review says otherwise.
- **Evidence (M8, `docs/evidence/2026-12-29-m8-benchmark.md`):** from launch (KELD ×6.8) holding beat every second-pool strategy at 0.5–2 ETH (best −9% to −20%); from 25 December the best fixed 1% range beat holding by 4–6% at 0.5–1 ETH (about 0.02–0.06 ETH); narrow re-centring lost in 213 of 216 cases; a 1 ETH wide range made the market 26–49% deeper; routed trades skip the creator's 1% tax; no evidence that routers use a funded second Clanker pool.
- **Decision:** **C.** Mavren stays intelligence-only for KELD: it reads, measures, alerts and simulates, and puts no money into any KELD market. Any liquidity engine is built for venues where providing liquidity is possible. **B** stays out of scope.
- **When to revisit A** (all three, and then only as a new decision):
  1. KELD's hourly price swing has stayed well below today's 9–13% for several weeks (Mavren measures it).
  2. Onchain evidence shows routers sending real trades to a funded second pool of a Clanker token.
  3. The aim is market quality, not profit, with capital the founder can afford to lose; any real transaction also needs its own execution scope (D-002, D-011).
- **Approved:** by the founder in chat on 2026-12-29 ("Approve C"), answering the question "Do you approve option C for D-008, together with D-011 and the three conditions?" 
### D-009 — Bankr wallet integration deferred to after v0.1
- **Date:** 2026-12-21 · **Status:** PROPOSED
- **Evidence:** Read-only Bankr keys can call `/wallet/me` and `/wallet/portfolio` (Bankr skill docs, 2026-12-20). Everything v0.1 needs (balances, escrow `owed`) is readable directly onchain.
- **Recommendation:** Define the wallet-adapter interface in v0.1. Implement the Bankr read-only adapter after v0.1, using a read-only key with an IP allowlist.

### D-010 — LLM narrative off by default; numbers never from the LLM
- **Date:** 2026-12-21 · **Status:** PROPOSED
- **Evidence:** Bankr LLM gateway credits start at $0 and need prepaid top-ups.
- **Recommendation:** v0.1 reports are fully deterministic. A later optional narrative layer receives the locked JSON and may only explain it. A post-check rejects any narrative that contains a number not present in the JSON. Spending on credits needs approval.

### D-011 — No capital, funded wallet or new pool before simulation evidence
- **Date:** 2026-12-21 · **Status:** APPROVED
- **Context:** Bankr suggested committing $300–$500. A later message suggested giving Mavren its own wallet from day one.
- **Recommendation:** No funds, no signing wallet and no new pool until v0.2 simulations show a positive expected result after tax, gas and impermanent loss, and the founder approves an execution scope. A **watch-only** address list in config is fine.
- **Status:** APPROVED on 2026-12-29, together with D-008 option C ("Approve C"). M8 did not show such a result for KELD.

### D-012 — Creator-fee attribution method
- **Date:** 2026-12-21 · **Status:** APPROVED
- **Recommendation:** Per-token accrual = sum of hook `CreatorTaxCredited` events for KELD's poolId per recipient and currency (exact). Claims pay a multi-token balance, so attribute each `Claimed` amount to tokens **pro rata to their unclaimed accruals at the claim block**. Document this as methodology v1, show both the raw and attributed figures, and verify that totals reconcile with the escrow `owed` balance.
- **Approved:** by the founder in chat on 2026-12-21, together with M4.

### D-013 — Vendor V5 ABIs; port tick math with Uniswap test vectors
- **Date:** 2026-12-21 · **Status:** APPROVED
- **Recommendation:** Copy only the needed ABIs from `clanker-sdk` (MIT, with attribution and the source version recorded). Implement tick and sqrt-price math in bigint and test it against vectors from Uniswap's own test suite.
- **Approved:** by the founder in chat on 2026-12-21, together with M1.

### D-014 — RPC behind an adapter; Alchemy preferred, not required
- **Date:** 2026-12-21 · **Status:** APPROVED
- **Context:** The public Base RPC returns HTTP 429 for `eth_getLogs` even on a 10-block range (tested 2026-12-21). Bankr reports Alchemy's free tier allows only 10 blocks per `eth_getLogs` on Base (not re-checked) and that publicnode served 50,000-block ranges (not re-checked). See `docs/research/2026-12-21-bankr-research-review.md`.
- **Recommendation:** Any JSON-RPC URL, set in an environment variable, with adaptive `eth_getLogs` paging. At the start of M2, test free providers (publicnode first) and measure the cost of a paid provider for the backfill and daily sync. Spending needs approval.
- **Approved:** the adapter approach, by the founder in chat on 2026-12-21, together with M1. The provider choice itself is still made in M2.
- **Outcome of the M2 test (2026-12-21):** publicnode confirmed at 50,000 blocks per query and chosen as the default history provider (free, so no spending approval needed). dRPC (100 blocks, free) is the cross-check. The official RPC still decides the finalized block. See `docs/research/2026-12-21-history-provider-test.md`. No paid provider was evaluated, because none is needed at KELD's size.

### D-015 — Mavren tracks fee claims but never claims in v0.x
- **Date:** 2026-12-21 · **Status:** APPROVED
- **Context:** Bankr's roadmap proposed automated fee claims (`FeeEscrow.claimFor`) in its first phase.
- **Recommendation:** v0.x only reads claimable balances and claim history and reports them. A claim is a transaction, which D-002 forbids. Dan claims manually on clanker.world. Automated claims could be considered in the gated execution track.
- **Related:** D-002, D-012.
- **Approved:** by the founder in chat on 2026-12-21, together with M4.

### D-016 — Open-source license: Apache-2.0
- **Date:** 2026-12-21 · **Status:** APPROVED
- **Context:** The founder confirmed Mavren is an open-source product. The repository has no license yet, and without one nobody may legally reuse the code.
- **Options:** MIT (shortest, most permissive) · Apache-2.0 (permissive, plus an explicit patent grant and contribution terms) · GPL-3.0 (forks must stay open source).
- **Evidence:** The ABIs Mavren plans to reuse come from `clanker-sdk`, which is MIT; that is compatible with all three.
- **Recommendation:** Apache-2.0. It is as permissive as MIT for operators who fork Mavren, and its patent grant and clear contribution terms suit financial software that others will build on.
- **Approved decision:** Apache-2.0, approved by the founder in chat on 2026-12-21. `LICENSE` holds the unmodified Apache License 2.0 text (sha256 `c71d239d…0ab4`). Vendored third-party code (e.g. MIT-licensed `clanker-sdk` ABIs) keeps its own license notice next to it.

### D-017 — Dollar values from the Chainlink ETH/USD feed on Base
- **Date:** 2026-12-21 · **Status:** APPROVED
- **Context:** KELD trades against ETH, so every onchain amount is in ETH. Dollar values need an ETH/USD price.
- **Recommendation:** Read Chainlink's ETH/USD price feed on Base onchain (free, no key, onchain evidence), at the same block as the metric. Confirm the feed address from Chainlink's official documentation and check its `description()` and `decimals()` onchain. If the feed is stale beyond its documented heartbeat, report dollar values as DEGRADED instead of guessing. ETH values remain the primary figures.
- **Approved:** by the founder in chat on 2026-12-21, together with M3.

### D-018 — GeckoTerminal public API as a cross-check only
- **Date:** 2026-12-21 · **Status:** APPROVED
- **Context:** M3 needs an independent source to spot-check price and volume.
- **Recommendation:** Use GeckoTerminal's free public API (no account, no key) only to compare against Mavren's own figures, and explain any differences. Mavren never takes a number from it into a metric (onchain evidence first).
- **Approved:** by the founder in chat on 2026-12-21, together with M3.

### D-019 — Daily report status rules
- **Date:** 2026-12-22 · **Status:** APPROVED
- **Context:** M5's daily report must say DEGRADED instead of guessing when its data is old or sources disagree.
- **Decision:**
  - The report is DEGRADED when its data (the report block) is more than **1 hour** older than the report time, or the ETH/USD price is stale.
  - It is also DEGRADED when GeckoTerminal disagrees beyond a tolerance: price more than **3%** apart, or 24h USD volume more than **10%** apart. GeckoTerminal still never supplies a number (D-018); it can only raise a warning.
  - It is FAILED when any check in `stats`, `metrics` or `fees` fails.
  - The thresholds live in a versioned config file, `config/report-thresholds.json`.
- **Approved:** by the founder in chat on 2026-12-22, together with M5 ("Approve M5 as proposed").

### D-020 — Automatic running on GitHub Actions; Telegram delivery
- **Date:** 2026-12-22 · **Status:** APPROVED
- **Context:** M6 needs Mavren to run without anyone pressing a button. The options were GitHub Actions (free and unlimited for standard runners on public repositories) or a rented server (about $5 a month, plus upkeep).
- **Decision:**
  - **Where:** Mavren runs on GitHub Actions from `main`, with read-only repository permissions and actions pinned to exact commits.
  - **When:** every hour it syncs and sends new notable items and status problems as alerts. It sends the daily report at 08:00 UTC, or at the first run after that if GitHub's schedule is late.
  - **Failures:** a failed run sends a failure message.
  - **The bot:** send-only. Its key and the chat ID are GitHub secrets (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`) and are never logged.
- **Known limits:**
  - GitHub may delay scheduled runs, or rarely drop one.
  - Schedules in public repositories are switched off after 60 days without repository activity; GitHub emails first, and turning them back on takes one click.
- **Approved:** by the founder in chat on 2026-12-22, together with M6 ("Approve M6, GitHub Actions, hourly alerts, 08:00 UTC").

### D-021 — cron-job.org as the hourly trigger; founder-level Telegram messages
- **Date:** 2026-12-22 · **Status:** APPROVED · **Amends:** D-020 (the trigger and the message style; everything else stands)
- **Context:**
  - On the first live night, GitHub's own schedule started 1 of about 8 hourly runs (01:07–08:07 UTC), so the daily report did not go out on time.
  - The messages were too technical, and one run sent 9 separate holder alerts.
  - A false FAILED came from the Chainlink ETH/USD check: the proxy still returned the previous round seconds after a new `AnswerUpdated`.
- **Decision:**
  - **Trigger:** cron-job.org (free) presses the workflow's "Run workflow" button (`workflow_dispatch`) every hour. GitHub's schedule stays on as a backup.
  - **The key it uses:** a fine-grained GitHub token limited to the mavren repository and the Actions permission. It can start or stop runs, but cannot change code or read secrets. It is held by the founder at cron-job.org and never enters the repository.
  - **Messages:** rewritten in plain language for a founder, from fixed rules (no LLM, D-010). There are three kinds: a daily brief, one grouped alert message at most per run, and system notices kept separate from market news. Times are shown in the founder's time zone.
  - **The ETH/USD check:** fixed so that a round published seconds before the check is not treated as an error.
- **Rejected for now:** Render or another always-on host. Paid plans start at about $7 a month for a worker, and Mavren does not need to run 24/7 until shadow mode (M13).
- **Approved:** by the founder in chat on 2026-12-22 ("Yes", approving cron-job.org, the message redesign and the fixes).

### D-022 — Wallet stories, Basescan links and a rule-based market read
- **Date:** 2026-12-22 · **Status:** APPROVED · **Builds on:** D-021
- **Context:**
  - An alert like "a large holder sold 1.1%" did not say who the wallet was or whether it mattered.
  - Professional market-maker reports and onchain tools add context: the wallet's history, and a short read with what to watch.
  - AI "analyst" agents tend to slide into trade calls, which Mavren must not make.
- **Decision:**
  - Every large-holder alert tells the wallet's story from chain data: when it bought, what it paid, what it sold, at what multiple, and what it still holds, with a Basescan link.
  - The daily brief gets "Mavren's read" (a phase chosen by fixed rules), a "busiest hour" line and "What to watch" (at most three items).
  - Methodology `market-read/1` (`docs/methodology/market-read.md`).
- **Not included:**
  - no buy or sell calls
  - no "smart money" labels (they would need paid data)
  - no LLM-written text (D-010 is still PROPOSED)
- **Approved:** by the founder in chat on 2026-12-22 ("Approve this build").

### D-023 — GeckoTerminal cross-check at the same moment as Mavren's block
- **Date:** 2026-12-22 · **Status:** APPROVED · **Amends:** D-019 (how the cross-check is timed; the tolerances stand)
- **Context:** Mavren reads only finalized blocks, about 20 minutes old on Base. GeckoTerminal's live snapshot describes the moment it is fetched. On a fast day the two differ for that reason alone: the 14:00 UTC run on 2026-12-22 reported a 26% price difference and a 19% volume difference, and sent a false caution.
- **Decision:**
  - Compare GeckoTerminal's own **one-minute close** before the block with Mavren's mid price at the end of that minute.
  - Compare its **hourly volume** over the 24 full hours before the block's hour with Mavren's volume for the same hours.
  - The live snapshot counts only within 300 s of the block. Thresholds version `report-thresholds/2`.
- **Evidence:** at block 73782717, the same-minute price differed by 0.5% and an hour's volume by 0.8%. Live at 14:58 UTC: −1.79% and −0.79%, where the old comparison gave −15%.
- **Approved:** by the founder in chat on 2026-12-22 ("Approve the fix").

### D-024 — Retry passing Telegram errors within a run
- **Date:** 2026-12-22 · **Status:** APPROVED
- **Context:** the 15:46 UTC run on 2026-12-22 failed on a single network error while sending an alert ("request failed (TypeError)"). The failure notice sent seconds later went through. Nothing was lost (the alert stays due), but the founder got a "did not finish" notice.
- **Decision:**
  - Retry up to 2 more times, 3 s apart, after a network error or an HTTP 5xx.
  - After HTTP 429, wait as long as Telegram asks if that is 30 s or less; otherwise leave the message for the next run.
  - Other refusals (such as 400 or 401) are not retried.
  - Known cost: if Telegram received a message but the answer was lost, the message may rarely arrive twice.
- **Approved:** by the founder in chat on 2026-12-22 ("Approve the retry").

### D-025 — M7 simulation engine and its three assumptions
- **Date:** 2026-12-22 · **Status:** APPROVED · **Serves:** D-008 (evidence for options A and C)
- **Decision:** build M7 as planned. The engine replays KELD's real trades in order and runs a hypothetical second pool beside the launch pool, with arbitrage between the two and a ledger compared against simply holding. It ships with the strategies "do nothing" and "hold"; candidate strategies are compared in M8.
- **Assumptions:**
  1. **Only arbitrageurs use the second pool.** Real traders keep using the launch pool. Routing to the second pool is tested in M8.
  2. **Gas is a fixed setting per transaction,** shown in every result, with a 10× re-run.
  3. **Real trades are re-run with the same amount in** (all 1,800 stored swaps were exact-input), so a counterfactual price change flows through to later trades.
- **Requirements:** with no strategy, the replay equals history to the wei. The same inputs give byte-identical output. Small cases are checked by hand.
- **Out of scope:** real transactions, keys, LLM numbers, and strategies that trade against the taxed pool to create volume.
- **Approved:** by the founder in chat on 2026-12-22 ("Approve M7").

### D-026 — M6 close-out: daily-report archive and an alert-tuning proposal
- **Date:** 2026-12-29 · **Status:** APPROVED · **Follows:** the one-week review of M6
- **Week reviewed (2026-12-22 17:00 to 2026-12-29 08:00 UTC):**
  - cron-job.org started 160 of 160 hourly runs, each within 11 s of the hour; GitHub's schedule added 25 backup runs; 0 failures
  - median run time 94 s; GitHub queued two runs for 11 and 48 minutes before giving them a machine
  - the saved database was restored on every sampled run (12 of 12)
  - the daily brief went out at 08:00 UTC on 7 of 7 days
  - 85 messages in total
- **Decision:**
  1. **Archive:** when `notify` sends the daily brief, it also saves the full report (`--archive`), and the workflow keeps it as a run download for 90 days (`actions/upload-artifact` v4.6.2, pinned).
  2. **Alert tuning:** replay the week's alerts by kind and propose new thresholds with their effect. Thresholds change only after a separate founder approval.
     - **Approved 2026-12-29 ("Approve 2 percent"):** a holder change becomes an hourly alert only from **2% of supply** (`alertHolderChangePercentOfSupply` in `config/notify.json`, `notify/2`). The report and the daily brief keep 1% (`report-thresholds/2`, unchanged), so smaller moves still appear in the brief. The replay of the week gives 61 → 32 alerts. Price, depth and claim alerts are unchanged.
  3. **Link preview on the failure message:** already disabled in D-021; nothing to do.
- **Approved:** by the founder in chat on 2026-12-29 ("Approve close-out").

### D-027 — M8 strategy library and benchmarks, with three assumptions
- **Date:** 2026-12-29 · **Status:** APPROVED · **Serves:** D-008 (evidence); builds on D-025
- **Decision:** build M8 as planned:
  1. A **routing check** from onchain evidence: other Clanker tokens on Base with a second pool, and what share of their trading went there.
  2. **Strategies** in the simulator: pool fees 0.05%, 0.3% and 1%; wide and narrow ranges; a re-centring strategy.
  3. **Grid:** starts at launch, 22 and 25 December; 0.5, 1, 2 and 5 ETH.
  4. **Measures**, against holding: depth (ETH to move the price 5%), hourly price swings, profit or loss after gas, tax and price moves, creator tax diverted, and "what would have to be true".
- **Assumptions:**
  1. **Routing** follows the evidence from other Clanker tokens. If there is none, the results show none, some and most routed, side by side.
  2. **Start dates and amounts** as listed.
  3. **Re-centring** at most once an hour, paying gas each time.
- **Out of scope:** trading against the taxed pool to create volume or to hold the price; any real transaction.
- **Approved:** by the founder in chat on 2026-12-29 ("Approve M8").
- **Result (2026-12-29):** routing evidence found none usable, so the benchmark shows 0/50/100% (assumption 1). A re-centring variant that places assets beside the price without swapping was added next to the swapping one, under the same hourly limit. Results: `docs/evidence/2026-12-29-m8-benchmark.md`. This was the evidence for D-008, decided as option C on 2026-12-29.

### D-028 — M9: weekly market review; Bankr and LLM add-ons deferred; Version 3 on hold
- **Date:** 2026-12-29 · **Status:** APPROVED · **Follows:** D-008 (option C)
- **Context:** with D-008 decided as intelligence only, Version 3 (risk engine, ledger, shadow mode) has no strategy to run for KELD, and the original M9 (Bankr read-only wallet view, LLM explanations) is not needed yet and the LLM part costs money. On 2026-12-29 the founder asked for an explanation of the week and of the market-cap swings; that was answered by hand.
- **Decision:**
  1. **M9 becomes a weekly market review**, sent on Telegram on Mondays at 08:00 UTC (09:00 UTC+1) and archived like the daily report: the week at a glance; the biggest hourly moves and which trades and wallets caused them; who traded; depth and price swings; holders and creator tax; and a **second-pool watch** that checks the D-008 conditions (calmer price for several weeks; a funded second pool of a Clanker token getting real trades). The watch only reports; it changes nothing.
  2. The original M9 items (D-009 Bankr read-only view, D-010 LLM narrative) are **deferred**.
  3. **Version 3 is on hold** for KELD; it returns only if D-008 is revisited.
- **Cost:** $0; uses the existing data plus a weekly scan of public Base logs.
- **Approved:** by the founder in chat on 2026-12-29 ("Approve weekly review").

### D-029 — Weekly history backup, restored automatically when the stored copy is missing
- **Date:** 2026-12-31 · **Status:** APPROVED
- **Context:** the hourly run keeps KELD's history in GitHub's cache, which GitHub deletes after 7 days without use. The free history provider keeps only about 310 days of logs (found 2026-12-29), so from about April 2027 a rebuild from an empty database would fail and Mavren would stop until fixed.
- **Decision:** once a week the hourly run saves a verified backup of the database (and of what was already sent to Telegram) as a run download kept for 90 days. If a run starts without the stored copy, it restores the latest backup, checks it against its own fingerprint and the history checks, and then fills in only the recent blocks. Each run also writes the reasons for a caution or failure to its log.
- **Permissions:** the workflow gains `actions: read` (read-only: list and download the repository's own run downloads). It still cannot change code, settings or anything onchain.
- **Cost:** $0.
- **Approved:** by the founder in chat on 2026-12-31 ("Approve backup"), answering the plan that proposed it.
