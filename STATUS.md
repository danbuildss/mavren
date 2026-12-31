# STATUS

> The current, **verified** state of the product. Plans belong in `PLAN.md`; this file only says what is true.

- **Last updated:** 2026-12-29
- **Phase:** D-029 (weekly history backup) built on the branch, waiting for the founder's review. M9 (weekly market review, D-028) merged in PR #18; its census ran on GitHub on 2026-12-29 (full scan in about 3 minutes). D-008 was decided on 2026-12-29: option C, intelligence only for KELD (D-011 approved with it; decision PR #17 merged). M1–M8 and D-021–D-027 are merged (PRs #3–#17). The one-week review on 2026-12-29 found 160 of 160 hourly runs and 0 failures (`docs/evidence/2026-12-29-m6-week-review.md`).
- **Version:** 0.0.1 (unreleased)

## What works

- **`mavren verify`** (M1): builds a market passport for KELD from chain data at a pinned or latest block. 12 checks, all passing on 2026-12-21. Offline tests replay recorded chain data. See `BACKEND_PROOF.md`.
- **`mavren sync` / `mavren stats`** (M2): download KELD's full history since launch into a local SQLite database, update it incrementally, and check it. The history includes swaps (tax-aware), hook tax credits, liquidity changes, transfers and fee-escrow credits and claims. 9 checks, all passing at block 73500518 on 2026-12-21. A full backfill takes about 3 minutes; an update takes about 20 seconds. See `BACKEND_PROOF.md`.
- **`mavren metrics`** (M3 part A): price, ETH/USD, FDV, depth (±2/5/10%), price impact for 0.01–1 ETH buys and sells (with and without the 1% tax) and the sell ceiling, all from Uniswap's exact integer math, offline from the database. 8 checks, all passing at block 73508227 on 2026-12-21. Every one of KELD's 1,428 swaps is reproduced to the wei. `sync` now also stores Chainlink ETH/USD updates and block timestamps, and checks the pool state and the feed against the chain. See `BACKEND_PROOF.md` and `docs/methodology/market-metrics.md`.
- **`mavren metrics`, part B** (M3): volume and trade counts (24h, 7d, 30d, all; ETH and USD at each trade's ETH price), unique traders two ways (transaction senders and wallets by token flow), hourly and daily volatility, markouts at 5 minutes, 1 hour and 24 hours, holders with protocol addresses separated, top-10 concentration, holder facts, and a GeckoTerminal cross-check. 11 checks, all passing at block 73519834. A full sync from empty takes about 8 minutes. See `docs/evidence/2026-12-21-m3b-activity-holders.md`.
- **`mavren fees`** (M4): creator tax earned (exact, per trade; 24h, 7d, 30d, all; ETH and USD), claim history with the D-012 split between tokens, the unclaimed balance, recipients, and Clanker's share for context. `sync` now reads the escrow's `owed` balance at every sync, and the report reconciles against it to the wei. 5 checks, all passing at block 73523703. See `docs/evidence/2026-12-21-m4-fees.md`.
- **`mavren report`** (M5): the daily market-health report. One page and one JSON file per day from `stats`, `metrics` and `fees` at one block, plus 24-hour changes, notable items and one status with reasons (D-019). The same data, block and time give a byte-identical report. VERIFIED with 24/24 checks for 2026-12-22. See `docs/evidence/2026-12-22-m5-daily-report.md`.
- **`mavren notify` / `mavren telegram-connect` and the GitHub Actions workflow** (M6, **live**): hourly sync and alerts, the daily report at 08:00 UTC, failure messages, all to Telegram. On 2026-12-22, from GitHub Actions:
  - the connect step reached the founder's chat without logging its ID
  - the first full run (9 min, from an empty cache) was VERIFIED and sent 3 alerts
  - a deliberate failure sent "Mavren run FAILED" (Telegram answered HTTP 200)
- **Founder-level messages and cron-job.org trigger** (D-021, merged in PR #10):
  - plain-language daily brief, one grouped alert per run, system notices kept apart from market news, times in UTC+1
  - the Chainlink check no longer fails on a round published seconds before the check
  - cron-job.org presses the workflow's "Run workflow" button every hour; its test on 2026-12-22 started run 51029584971, which succeeded (VERIFIED sync to block 73711706, daily report sent)
- **Wallet stories and market read** (D-022, merged in PR #11): every large-holder alert tells the wallet's story from chain data, with a Basescan link. Example: 0x7DeE…0a83 bought 1.1% of supply on 21 Dec for 0.066 ETH and sold out in two steps for 0.186 ETH, 2.84×. The daily brief adds a rule-based phase, the busiest hour and what to watch. Rendered on live data on 2026-12-22; not yet delivered on Telegram.
- **GeckoTerminal cross-check at the same moment** (D-023, merged in PR #12; live on the 16:00 UTC run, VERIFIED): live at block 73800184 the price agreed within 1.79% and the volume within 0.79%, and the report was VERIFIED. The old live comparison gave 15% at the same block, and 26% (a false caution) at 14:00 UTC.
- **Telegram retries** (D-024, merged in PR #13): a passing network error or a server error is retried twice, 3 s apart, within the run.
- **`mavren simulate`** (M7, D-025, merged in PR #14): replays every real KELD trade with a strategy, against "do nothing" and "hold", with an optional hypothetical second pool and arbitrage. It uses exact integer maths, gives byte-identical output, and repeats with gas ×10. On 2026-12-22 at block 73825032, "do nothing" reproduced **1,852 of 1,852** real trades and the creator tax (1.178575 ETH) to the wei. See `docs/methodology/simulation.md`.
- **M6 close-out** (D-026, merged in PR #15): the daily brief's full report is saved as a 90-day download from the run; hourly holder alerts start at 2% of supply, the brief keeps 1%. The 11:00 and 12:00 UTC runs after the merge were VERIFIED.
- **`mavren benchmark` and 21 second-pool strategies** (M8, D-027, merged in PR #16): fixed and re-centred ranges at 0.05%, 0.3% and 1%, optional best-price routing of real trades (simulation/2), across 3 starts × 4 amounts × 3 routing shares, against holding. At block 76708904: 843 runs, "do nothing" equal to history at every start; holding beat almost everything from launch (KELD ×6.8); fixed 1% ranges beat holding by 4–6% at 0.5–1 ETH from 25 December; narrow re-centring lost in 213 of 216 cases. Other Clanker tokens' second pools took 0.44% of trading but held no real liquidity. See `docs/evidence/2026-12-29-m8-benchmark.md`.
- **History backup** (D-029, on the branch): a weekly checked backup of the database as a 90-day download, restored automatically when GitHub's cache is empty. Live round trip on the real database: restored and filled in to block 77,180,000, it gives the same history digest as the original. See `docs/evidence/2026-12-31-d029-backup.md`.
- **`mavren weekly` and `mavren census`** (M9, D-028, merged in PR #18): the weekly review of the last full week, with a second-pool watch on the D-008 conditions, sent on Mondays at 08:00 UTC and archived. Rebuilt live for 21–27 Dec at block 76708904: VERIFIED. KELD rose 249%; 117.07 ETH was traded; 353 of 455 wallets both bought and sold; it took 0.097 → 0.182 ETH to move the price 5%; holders went from 66 to 157. Both watch conditions are not met (hourly swing 13.5%; the busiest of 25 cheap second pools took 5.1% with no resting liquidity). The census matches the D-008 research and Mavren's own history. See `docs/evidence/2026-12-29-m9-weekly-review.md`.
- Read-only chain access with request spacing and retries; record/replay of chain responses for reproducible tests.

## What is verified

- The repository `danbuildss/mavren` was empty and **public** on 2026-12-21.
- Clanker V5 contract addresses on Base agree between the official docs and the official SDK (`docs/research/2026-12-21-protocol-research.md`).
- Clanker V5 launch liquidity is locked by design (official docs).
- **KELD onchain configuration (spot-check at Base block 73300293, `docs/evidence/2026-12-21-keld-config-spotcheck.md`):** it is a Clanker V5 launch token with poolId `0x4698741c…baac97`, paired with native ETH, 1% buy and 1% sell tax (0.5% to Clanker, 0.5% to one creator reward slot), no dividends, burn or integrator, 1B supply, launched 2026-12-08 18:37:41 UTC. This was a one-off research script, not tested project code.
- **KELD history (M2, `docs/evidence/2026-12-21-m2-history.md`):**
  - Swaps: 1,403 up to block 73303570, the same as Bankr's count. 1,428 up to 73500518.
  - Volume to 73303570: 86.9587 ETH gross and 86.0891 ETH net of tax. Bankr's "about 86.52 ETH" is explained as raw Swap amounts (86.5158 ETH).
  - Tax: every trade pays 1% of gross, split equally between Clanker and the creator recipient.
  - **Liquidity:** no liquidity has been added or removed since the launch block (proven from full event history).
  - Balances: holder balances rebuilt from all transfers add up exactly to the 1B supply, and the top 10 match `balanceOf`.
  - The launch period was downloaded independently through two providers, and the results are identical.
- **KELD market metrics (M3 part A, block 73508227, `docs/evidence/2026-12-21-m3-metrics.md`):**
  - Price: 0.000000007826583838 ETH ($0.0000116122 at Chainlink ETH/USD $1,483.68). GeckoTerminal showed $0.0000116319 (0.17% apart).
  - Moving the price 2% takes about 0.047 ETH either way, and 10% about 0.23–0.24 ETH.
  - A 1 ETH buy costs 22.4% over the mid price (21.2% of that is the pool, the rest the tax).
  - **Sell ceiling:** 1.8837 ETH (about $2,795) before tax is all that sellers together could take out of the pool. It equals the net ETH paid in, less 310 wei of Uniswap rounding.
  - The pool model reproduces all 1,428 swaps exactly and equals the onchain pool state.
- **KELD activity and holders (M3 part B, block 73519834):**
  - 24h: 49 trades, 2.34 ETH ($3,489); all time 1,428 trades, 88.51 ETH ($127,847).
  - 82% of all volume happened in the first hour, while the price spiked and fell.
  - 68 real holders. The top holder has 23.9% of circulating supply; the top 10 have 76.5%.
  - GeckoTerminal agrees on 24h trade counts (identical) and volume (0.6% apart).
- **KELD creator fees (M4, block 73523703):**
  - Earned 0.4425 ETH ($639) since launch; claimed once, 0.3921 ETH on 2026-12-09.
  - Unclaimed 0.0505 ETH (about $75), equal to the escrow's own balance.
  - The reward address `0x0AC6…9726` earns from KELD only.
- **KELD on 2026-12-22 (M5 report):** the price rose 42.7% in 24 hours. Two new wallets now hold 9.63% and 1.11% of supply. Both facts were confirmed onchain.
- **Base block time** is not a fixed 2 seconds (about 0.2 seconds at KELD's launch, varying), so timestamps are read from the chain, never computed.
- **History provider:** publicnode (free) chosen by test; dRPC as cross-check (`docs/research/2026-12-21-history-provider-test.md`).
- **Also confirmed 2026-12-21 (re-checking Bankr's research):** launch block 67823431; PoolKey (ETH, KELD, fee 0, tickSpacing 200, Clanker hook) hashes to the pool ID; the PoolManager `Swap` event excludes the tax on buys and includes it on sells; the public Base RPC refuses history (`getLogs`) queries.

## What is NOT verified

- **Holder count:** 66 addresses held KELD at block 73303570. That count includes contracts such as the PoolManager. Bankr reported 65 at an unstated block and with an unstated definition; the difference has not been investigated. M3 separates protocol contracts from real holders.
- **Holder count vs Bankr:** Mavren now counts 68 non-protocol holders plus 2 protocol addresses. Bankr's earlier 65 was at an unknown block with an unknown definition, so the two cannot be compared exactly.
- **KELD in the PoolManager beyond this pool's reserve** (about 106,863 KELD): not attributed.
- **Why GeckoTerminal's numbers differ:** inferred from the data; GeckoTerminal does not document its method.
- **Who controls the creator reward address** `0x0AC6…9726`: not shown by the chain; the founder has not confirmed it.
- **Why Clanker's share is 527 wei less than the creator's in total:** consistent with rounding; not confirmed from the contract source.
- **Notable-item thresholds** (20% price, 30% depth, 1% of supply): a first guess, not yet tuned on real days.
- **A full week of on-time daily reports:** observation runs 2026-12-22 to 2026-12-29. On the first night GitHub's own schedule started 1 of about 8 hourly runs; cron-job.org (D-021) is meant to fix that, but its hourly reliability has not been observed yet.
- **The new message format on Telegram:** rendered and tested offline on real data; not yet delivered (needs the merge).
- **The first archived daily report:** due from the 08:00 UTC run on 2026-12-30.
- **How routers would treat a funded second KELD pool:** no evidence exists (no Clanker second pool has held real liquidity); M8 shows 0/50/100% side by side.
- **Benchmark results as a forecast:** they are the past, replayed; they assume the same trades would have happened.
- **Alchemy limits:** not checked; not needed now.
- **The weekly review on Telegram and the census in the hourly run:** tested offline and run live by hand; not yet run by GitHub Actions (needs the merge). The first weekly review is due on Monday 4 January 2027 at 08:00 UTC.
- **How long the free history provider keeps logs:** on 2026-12-29 it refused blocks before about 63.5 million (about 310 days). Whether that window is fixed is not documented.

## Blockers

1. ~~Base RPC blocked.~~ Resolved: a personal `mavren` cloud environment now allows `mainnet.base.org`, `base.blockscout.com` and the Bankr, Uniswap and Clanker docs.
2. ~~D-007~~ Decided: public repo, Notes.MD in git. Branch pushed 2026-12-21.
3. None.
