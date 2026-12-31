# HANDOFF

Continuity between sessions and agents. Read it after `STATUS.md`. Overwrite this file at the end of every session.

## Last session — 2026-12-21 (Claude)

**Did:** inspected the empty repository, researched Clanker V5, Uniswap V4 and Bankr from official sources, and created the Markdown operating system. No code.

**Key finding:** Clanker V5 blocks all liquidity changes on KELD's launch pool. Mavren cannot LP there. D-008 is OPEN.

**Verified onchain (one-off script, block 73300293):** KELD is a V5 launch token. Its poolId, ETH pair, 1%/1% tax and single reward slot are recorded in `docs/evidence/2026-12-21-keld-config-spotcheck.md`.

**Environment:** this session now runs on a personal `mavren` cloud environment (Base RPC, Blockscout, and the Bankr, Uniswap and Clanker docs allowed). Node's built-in fetch needs `NODE_USE_ENV_PROXY=1` behind the session proxy.

**State of git:** branch `claude/affectionate-davinci-xnnkkd` pushed to GitHub with founder approval (2026-12-21). Not merged into `main`; that needs its own approval. The repository is public (D-007).

**Waiting on the founder:**
1. Review the documents.
2. Approve or amend the PROPOSED decisions, especially D-008.
3. Approve M1.

**Later the same day:** wrote the full end-to-end roadmap (Versions 1–4, M1–M18) into `PLAN.md` as PROPOSED, and a research request for Bankr in `docs/research/prompts/`. The founder plans to start building the week after 2026-12-21 and will share Bankr's research for comparison first.

**Then:** the founder shared Bankr's research. Its key onchain claims were re-checked and mostly confirmed (launch block, PoolKey, the tax quirk in `Swap`). Swap and holder totals were not reproduced (no history-capable RPC here). The plan was updated, and D-015 (no automated fee claims) added. See `docs/research/2026-12-21-bankr-research-review.md`.

**M1 built (2026-12-21, after founder approval):** `mavren verify` builds a market passport. 12 checks pass for KELD. 53 offline tests pass plus 1 live test. Methodology in `docs/methodology/market-passport.md`; evidence in `BACKEND_PROOF.md`. Delivered as a pull request; **stop and wait for review before M2.**

**Practical notes:** run live commands with `NODE_USE_ENV_PROXY=1 NODE_EXTRA_CA_CERTS=/root/.ccr/ca-bundle.crt` in this cloud session (Node's fetch ignores the proxy otherwise). The public RPC allows about 5 requests per second; the chain adapter spaces calls 250 ms apart. Re-record the fixture with `node dist/cli/index.js verify --block 73300293 --record tests/fixtures/keld-base-73300293.json`.

**M1 merged** (PR #3). **M2 built (2026-12-21, after founder approval of M2 and D-006):**
- `mavren sync` downloads KELD's full history into `data/keld-base.sqlite`; `mavren stats` summarises and checks it offline.
- All 9 checks pass at block 73500518. 1,403 swaps up to 73303570, the same as Bankr's count.
- No liquidity changes since launch.
- 77 offline tests and 2 live tests pass.
- Provider test: `docs/research/2026-12-21-history-provider-test.md`. Method: `docs/methodology/trade-history.md`. Evidence: `docs/evidence/2026-12-21-m2-history.md`.
- Delivered as a pull request. **Stop and wait for review before M3.**

**M2 practical notes:** the `mavren` environment now also allows `base-rpc.publicnode.com`, `base.drpc.org` and `base.llamarpc.com` (the last is broken: HTTP 525). Never take the finalized block from publicnode: its servers disagree. The real-data fixture `tests/fixtures/keld-history-67823431-67825500.json` was exported from a live sync; regenerate it only from a verified sync, with balances read from the official RPC.

**M2 merged** (PR #4). **M3 approved (2026-12-21)** with dollar values from Chainlink (D-017) and GeckoTerminal as a cross-check only (D-018). Delivered in two pull requests.

**M3 part A built:**
- `mavren metrics`: price, ETH/USD, FDV, depth, price impact and sell ceiling.
- Uniswap math ported from v4-core's MIT libraries (`src/protocols/uniswap-v4/math.ts`), tested against Uniswap's own test values.
- Mavren's own swap loop (`swap.ts`), which replays all 1,428 KELD swaps to the wei.
- `sync` now also indexes Chainlink ETH/USD updates and block timestamps, and checks the pool state and the feed against the chain.
- 8/8 checks pass at block 73508227. 109 offline and 3 live tests pass.
- Method: `docs/methodology/market-metrics.md`. Evidence: `docs/evidence/2026-12-21-m3-metrics.md`.

**M3 part B built:**
- Volume windows, two trader counts, volatility, markouts, holders and concentration, holder facts, and the GeckoTerminal cross-check.
- 11/11 checks at block 73519834. 122 offline and 3 live tests pass.
- Evidence: `docs/evidence/2026-12-21-m3b-activity-holders.md`.

**M3 merged** (PRs #5 and #6). **M4 approved (2026-12-21)** together with D-012 (proportional claim attribution) and D-015 (no automatic claims).

**M4 built:**
- `mavren fees`: earned, claims with the D-012 split, unclaimed, recipients, and Clanker's share.
- `sync` reads the escrow's `owed` balance every time; the report reconciles to the wei.
- 5/5 checks at block 73523703. 130 offline and 4 live tests pass.
- Method: `docs/methodology/fee-accounting.md`. Evidence: `docs/evidence/2026-12-21-m4-fees.md`.

**M4 merged** (PR #7). **M5 approved (2026-12-22)** together with D-019 (stale after 1 hour; GeckoTerminal disagreement degrades).

**M5 built:**
- `mavren report`: the daily page and JSON, with 24h changes, notable items and status reasons.
- Byte-identical for the same inputs. 24/24 checks on 2026-12-22. 140 offline and 4 live tests pass.
- Method: `docs/methodology/daily-report.md`. Evidence: `docs/evidence/2026-12-22-m5-daily-report.md`.

**M5 merged** (PR #8). **M6 approved (2026-12-22):** GitHub Actions, hourly alerts, daily report at 08:00 UTC (D-020). The founder has created the bot.

**M6 built:**
- The Telegram sender, `mavren notify`, `mavren telegram-connect`, and `.github/workflows/mavren.yml`.
- 152 offline tests pass. Not yet run on GitHub or against real Telegram.
- Guide: `docs/operations/automatic-running.md`.

**M6 merged (PR #9) and live (2026-12-22):**
- The founder saved both secrets.
- connect-telegram succeeded.
- The first `run` (full sync, 9 min) was VERIFIED and sent 3 alerts.
- `test-failure` delivered the failure message.

**Next:**
1. Watch one week (to 2026-12-29): daily reports on time, hourly runs green, cache reused.
2. Then tune the notable thresholds, and propose a daily report archive (reports now exist only in Telegram).
3. Close M6. M7 (simulation engine) needs founder approval.

**Watch out for:**
- Market figures in earlier chats are old snapshots. Do not reuse them.
- The PoolManager `Swap` event excludes the tax on buys and includes it on sells (confirmed). Join with the hook's `Trade` event.
- The public Base RPC refuses `eth_getLogs`. History comes from publicnode (chosen by test in M2, D-014).
- Protocol addresses are separated from holders since M3 part B. `contract` holders include smart-contract wallets.
- tx.from is not the trader for bundled smart-wallet trades or multi-address operators; use the token-flow wallet count for people, and the sender count only to compare with GeckoTerminal.
- **Base blocks are not 2 seconds apart** (about 0.2 s at KELD's launch, and variable). Never compute a time from block numbers; use the `blocks` table.
- The fixture `keld-history-67823431-67825500.json` now also holds real block timestamps and the StateView pool state at its last block. A fixture regenerated from a sync must keep them.
- The test fixture ends before KELD's only claim (block 68223414). Claims are unit-tested on synthetic events, and the real claim is checked by a live test.
- The pool model assumes liquidity never changed after launch; the `liquidity-unchanged` check fails closed if that stops being true.

**2026-12-22, after M6 went live:** the first night showed three problems:
1. GitHub's schedule started 1 of about 8 hourly runs.
2. One run sent 9 separate holder alerts.
3. A false FAILED came from the Chainlink proxy showing a new round 31 s late.

The founder approved D-021, and the fixes are on the branch:
- cron-job.org as the hourly trigger (set up and tested: 204, run 51029584971 succeeded)
- founder-level messages (`src/notify/messages.ts`)
- a 120 s allowance in the Chainlink check
- a calmer failure notice

161 tests pass. **Next:** the founder merges the PR. Then watch for one run per hour and the new brief at 08:00 UTC, and keep the week review on 2026-12-29. The GitHub key expires on 2027-12-21.

**2026-12-22, later:** the founder approved D-022: wallet stories, Basescan links and a rule-based market read (`src/report/wallets.ts`, `docs/methodology/market-read.md`). 166 tests pass. **Next:** the founder merges the PR, then the first brief with the read arrives at 09:00 UTC+1 tomorrow. Thresholds are to be reviewed on 2026-12-29.

**2026-12-22, later still:** the 14:00 UTC run sent a false caution, because GeckoTerminal's live price was 26% from Mavren's finalized block in a fast market. The founder approved D-023: compare GeckoTerminal's own candles at the same minute and the same 24 full hours (`report-thresholds/2`). 171 tests pass, and the change is VERIFIED live. **Next:** the founder merges the PR.

**2026-12-22, evening:** a run failed on a one-off Telegram network error. The founder approved D-024 (retries), and the PR is open. 172 tests pass.

**2026-12-22, night:** the 16:00 UTC run, on PR #12's commit, was VERIFIED with the same-moment GeckoTerminal check, and it delivered the alert that missed at 15:46. The founder approved **M7** and its three assumptions (D-025), and M7 is built:
- `src/sim/` holds the pool, engine, strategies and run code; the command is `mavren simulate`.
- Settings are in `config/simulation.json`; the methodology is in `docs/methodology/simulation.md`.
- 187 tests pass. On live data, "do nothing" reproduces every one of the 1,852 trades.

**Next:**
1. The founder merges the PR.
2. Plan M8 (compare candidate strategies, including routing), but only on request.
3. The week review on 2026-12-29 still stands.

**Practical notes:**
- A run with a second pool takes about 12 s, because arbitrage is searched after every trade.
- `simulate` refuses a window in which the launch pool's liquidity changed.

**2026-12-29 (week review):** 160 of 160 hourly runs succeeded, the brief went out at 08:00 UTC every day, and about 85 messages were sent in the week. KELD's market-cap swings are explained to the founder: the pool is thin (about $280 moves the price 5%), and trading is mostly in-and-out. The founder approved the M6 close-out (D-026):
- daily-report archive (`notify --archive`, kept 90 days)
- an alert replay. The founder then approved raising **hourly alerts** for holder changes to 2% of supply (61 → 32 in the replay). The brief keeps 1% (`config/notify.json`, `notify/2`).

**Next:**
1. Merge, then check the first archived report at 08:00 UTC.
2. Then plan M8, which the founder has asked for after the close-out.

**Note:** the replay script took 10 minutes for 160 hours (about 3.7 s per report).

**2026-12-29 (M8):** the founder merged PR #15 and approved M8 (D-027). Built on the branch:
- routing research: 40 second pools of 19 Clanker tokens took 0.44% of trading but held no real liquidity, so there is no usable evidence (`docs/research/2026-12-29-second-pool-routing.md`, scripts beside it)
- simulation/2: best-price routing, an exact arbitrage shortcut, trades capped at a pool's capacity, empty pools take the market price, hourly depth and swing
- 21 range strategies; `mavren benchmark --jobs 4` (about 7 minutes for the full grid on 4 cores); `simulate --strategy list`
- results at block 76708904 in `docs/evidence/2026-12-29-m8-benchmark.md`; 207 tests pass

**Next:**
1. The founder reviews and merges the M8 PR.
2. The scheduled check at 08:12 UTC on 2026-12-30 looks at the first archived daily report and the holder-alert count.
3. D-008 can now be discussed with the M8 evidence. Do not start M9 or M10 without approval.

**Practical notes:**
- `vs hold` in the benchmark compares with a separate hold run, each valued at its own end price; at 5 ETH the strategy's own liquidity holds the end price up, so check `endPriceVsHoldPercent` before trusting a win.
- `simulate`'s own `vs hold` uses the strategy's starting inventory instead, so the two differ slightly.
- Run the benchmark with the CPUs free; tests with a 5 s limit can time out while it runs.

**2026-12-29, later:** PR #16 (M8) merged; CI passed on b8e6b02. The founder chose **D-008 option C** ("Approve C"): Mavren stays intelligence-only for KELD, with three conditions for revisiting a second pool (calmer price for weeks; onchain proof that routers use a funded Clanker second pool; aim is market quality with affordable capital, plus its own execution scope). D-011 approved with it. Recorded in `DECISIONS.md` and `PLAN.md`; delivered as a docs-only PR.

**Next:** the founder merges the decision PR; the 08:12 UTC check on 2026-12-30 still stands. The next milestone needs a new plan and approval.

**2026-12-29, M9:** the founder merged PR #17, asked to plan the next step and approved the weekly review ("Approve weekly review"), recorded as **D-028**. Bankr and LLM add-ons are deferred, and Version 3 is on hold for KELD. Built on the branch:
- `mavren census`: a read-only scan of Clanker tokens' second pools from block 67,800,000. It matches the D-008 research and Mavren's own KELD history.
- `mavren weekly` (`weekly-review/1`): the last full week, Monday to Sunday UTC, byte-identical for any time in the following week.
- `notify/3`: sends the review on Mondays from 08:00 UTC, once, with a 24-hour catch-up, and archives it beside the daily report.
- Workflow: a census step after sync, which can fail without stopping the daily work.
- Last week rebuilt from real data: `docs/evidence/2026-12-29-m9-weekly-review.md`. 224 tests pass.

**Design choices to tell the founder:**
- Wallets are counted by token flow, not transaction sender, as in the daily report, because many traders use smart-account relayers. On the 29 Dec window that gives 349 of 450 wallets that bought and sold, where the hand review said 192 of 390 by sender.
- Watch thresholds: calm = hourly swing below 5% for 4 weeks in a row; routing = a cheap second pool with ≥ 10% of its token's trading and ≥ 1 ETH of liquidity at every swap. Both can be changed in `config/weekly.json`.
- The census starts at block 67,800,000, not at the hook's deployment, because the free history provider refuses older logs.

**Found:** publicnode keeps only about 310 days of logs. KELD's launch block leaves that window around April 2027. Hourly runs are unaffected; a sync from an empty database would then fail. Added to TASKS (Later).

**Next:**
1. The founder reviews and merges the M9 PR.
2. Check the census on the first hourly run after the merge.
3. The first weekly review arrives on Monday 4 January 2027 at 08:00 UTC.
4. The 08:12 UTC check on 2026-12-30 (the first archived daily report) still stands.

**2026-12-30/31:** PR #18 (M9) merged. The 21:00 UTC run on 29 Dec ran the first census on GitHub (3 min). The 08:00 UTC run on 30 Dec sent the daily brief and archived it. No hourly holder alerts since D-026; two caution notices (17:00 and 22:00 UTC) cleared within an hour, and their reason was not in the log. The founder approved the history backup ("Approve backup"), recorded as **D-029**. Built:
- `mavren backup` / `restore` (`src/store/backup.ts`, `backup/1` manifest)
- workflow: weekly `mavren-backup` download, automatic restore on an empty cache, a `restore-drill` task, and permission `actions: read`
- notify logs the reasons for a caution
- 229 tests pass; live round trip identical (`docs/evidence/2026-12-31-d029-backup.md`)

**Tell the founder:** one read-only permission was added. I had said "no extra permissions"; reading the repository's own downloads needs it.

**Next:**
1. The founder merges.
2. Check that the first `mavren-backup` appears.
3. Ask the founder to run **restore-drill** once. This session cannot download artifacts (GitHub's storage host is not allowed here).
4. Then M15 (a second Clanker token), only on request.
