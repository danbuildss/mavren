# TESTING

## Requirements for every capability

- Unit tests for pure logic (metrics, accounting, decoding, tick math).
- Fixture tests using **recorded onchain responses**, stamped with chain, block number and tx hashes.
- Failure tests: RPC errors, timeouts, rate limits, malformed responses, missing data and stale data.
- Restart and idempotency tests for anything stateful (indexer).
- Reorg test: a block hash changes inside the reorg buffer.
- Independent verification: each financial calculation is checked against a hand-worked example or an independent source.
- Live tests (`tests/live/`) are opt-in, need an RPC URL, and never run in default CI.

## Rules

- Never claim a test passed unless it was executed. Paste the command and its summary.
- Record skipped tests and the reason.
- A passing mock does not prove a live integration works.

## Results log

| Date | Milestone | Command | Result | Notes |
|---|---|---|---|---|
| 2026-12-21 | M0 | — | No tests: no code exists | Documentation only |
| 2026-12-21 | M1 | `npm run typecheck` | Pass, 0 errors | TypeScript 7.1.2 |
| 2026-12-21 | M1 | `npm test` | **53/53 passed** (8 files) | Offline: pool ID, hook flags, exact price maths, config validation, read-only guard, record/replay, passport on recorded KELD data, 8 failure cases (tampered data, wrong chain, RPC error, missing code), CLI |
| 2026-12-21 | M1 | `npm run test:live` | **1/1 passed** (24 s) | Live against mainnet.base.org at block 73300293 and latest |
| 2026-12-21 | M1 | `npm audit` | 0 vulnerabilities | — |

| 2026-12-21 | M2 | `npm run typecheck` | Pass, 0 errors | — |
| 2026-12-21 | M2 | `npm test` | **77/77 passed** (9 files) | Adds 21 indexer tests: synthetic market (tax-aware joins, multi-swap transactions), idempotent re-sync, interrupted-and-resumed sync with different chunk sizes (identical digest), provider range limit (automatic halving), extending to a later block, refusing to go backwards, simulated reorganisation, one database per market; fail-closed on logs outside the range, logs not matching the filter, and conflicting block hashes; checks catching a missing Trade event, tax not matching credits, liquidity added after launch, a missing transfer, a wrong supply and a wrong swap direction; real KELD data (405 logs) reproducing the two hand-checked trades and the 1% tax. Plus 3 CLI tests |
| 2026-12-21 | M2 | `npm run test:live` | **2/2 passed** (25 s) | Adds: a live download of blocks 67823431–67825500 from publicnode equals the recorded fixture (same digest) |
| 2026-12-21 | M2 | Live restart test | Pass | Sync killed with SIGKILL mid-run (2,687 logs saved), resumed with `--chunk 20000`: digest `2144fb33…` equals the uninterrupted run |
| 2026-12-21 | M2 | Live cross-provider test | Pass | Blocks 67823431–67835430 via dRPC (100-block chunks) and publicnode (50,000): identical digest `d846349b…` (1,005 swaps, 1,388 transfers) |
| 2026-12-21 | M2 | `npm audit` | 0 vulnerabilities | No new dependencies (SQLite is built into Node) |

| 2026-12-21 | M3a | `npm run typecheck` | Pass, 0 errors | — |
| 2026-12-21 | M3a | `npm test` | **109/109 passed** (11 files) | Adds 13 tests with Uniswap v4-core's own expected values (TickMath, SqrtPriceMath, SwapMath, TickBitmap, including revert cases) and 19 metrics tests: exact square root, decimals and parsing; tax and gross-for-net; a hand-checkable pool (depth = L(√1.04 − 1), constant-product buy, tick crossing, sell ceiling, no round-trip profit); real KELD data (64 swaps replayed exactly, model state equals StateView onchain, all checks pass, a tampered swap fails the replay check, out-of-range blocks refused); USD lookup ordering, staleness by heartbeat and DEGRADED status. The recorded fixture now carries real block timestamps and pool state |
| 2026-12-21 | M3a | `npm run test:live` | **3/3 passed** | Adds: the live plan equals the offline test constants, live metrics VERIFIED, and the Chainlink feed resolves to the expected aggregator with a fresh answer |
| 2026-12-21 | M3a | Live sync + `mavren metrics` | VERIFIED, 8/8 checks | Block 73508227; see `BACKEND_PROOF.md` |
| 2026-12-21 | M3a | `npm audit` | 0 vulnerabilities | No new dependencies |

| 2026-12-21 | M3b | `npm run typecheck` | Pass, 0 errors | — |
| 2026-12-21 | M3b | `npm test` | **122/122 passed** (12 files) | Adds 13 tests: account code kinds (EIP-7702), fail-closed sender block check, USD lookup, volume windows with per-trade USD, log price, carried-forward closes, a hand-worked volatility (alternating ×2/÷2 ⇒ ln 2·√(48/47)), hand-worked markouts for buys and sells including horizon cut-off, the GeckoTerminal adapter (success, HTTP error, wrong shape, wrong pool, unknown chain, network error), and on real KELD data: all checks pass, senders, protocol separation, concentration, launch-window fact, cross-check never changing a metric |
| 2026-12-21 | M3b | `npm run test:live` | **3/3 passed** | The live run now also fetches senders and holder code |
| 2026-12-21 | M3b | Full sync from an empty database | VERIFIED in 8 min 12 s | GeckoTerminal answered 429 on that run; recorded, sync continued |
| 2026-12-21 | M3b | `mavren metrics` | VERIFIED, 11/11 | Block 73519834 |
| 2026-12-21 | M3b | `npm audit` | 0 vulnerabilities | No new dependencies |
| 2026-12-21 | M4 | `npm run typecheck` | Pass, 0 errors | — |
| 2026-12-21 | M4 | `npm test` | **130/130 passed** (13 files) | Adds 8 tests: on real KELD history, earned equals the escrow credits and the onchain balance; a 1-wei balance mismatch fails; a missing escrow credit fails; historical reports skip the onchain comparison; on synthetic claims, the pro-rata split (D-012) with another token, a 100% split, a claim above the balance failing, and other currencies kept apart |
| 2026-12-21 | M4 | `npm run test:live` | **4/4 passed** | New: escrow `owed` equals the ledger at the fixture end, one block before the real claim (0.392064961492953879 ETH) and at the claim block (0) |
| 2026-12-21 | M4 | `mavren fees` | VERIFIED, 5/5 | Block 73523703 |
| 2026-12-21 | M4 | `npm audit` | 0 vulnerabilities | No new dependencies |
| 2026-12-22 | M5 | `npm run typecheck` | Pass, 0 errors | — |
| 2026-12-22 | M5 | `npm test` | **140/140 passed** (14 files) | Adds 10 tests: display rounding; on real KELD history, VERIFIED with every figure equal to metrics and fees; byte-identical repeat reports; DEGRADED at 3601 s and VERIFIED at exactly 3600 s; FAILED naming the failed check; a report time before the block refused; GeckoTerminal agreement vs a 4% disagreement (DEGRADED, no number changed); a GeckoTerminal failure noted without degrading; 24h changes and notable items against the right block; an invalid thresholds file rejected |
| 2026-12-22 | M5 | `npm run test:live` | **4/4 passed** | Unchanged |
| 2026-12-22 | M5 | `mavren report` | VERIFIED, 24/24 | Block 73533191; repeated with the same `--at`: byte-identical; 2 hours later: DEGRADED |
| 2026-12-22 | M5 | `npm audit` | 0 vulnerabilities | No new dependencies |
| 2026-12-22 | M6 | `npm run typecheck` | Pass, 0 errors | — |
| 2026-12-22 | M6 | `npm test` | **152/152 passed** (15 files) | Adds 12 tests with a fake Telegram: HTML escaping; the bot key never in an error (network error and Telegram error); key and chat ID validated before any call; long messages clipped to 4096; connect step lists distinct private chats; daily report from 08:00 UTC once per day, and late runs; alerts once with a 24h repeat; daily report suppressing duplicate alerts; status every 6h and recovery once; partial send failure retried next run; stable alert keys; state file round trip and corrupt-file refusal |
| 2026-12-22 | M6 | `mavren notify --dry-run` | Live data: 3 alerts at 00:20 UTC; the daily report at 08:07 UTC | Missing secrets give a clear error |
| 2026-12-22 | M6 | Workflow YAML | Parses | Before merge |
| 2026-12-22 | M6 | Live: `connect-telegram` on GitHub Actions | 1st run: failed as designed ("nobody has messaged the bot"); 2nd run, after the founder messaged the bot: success | The log shows only "Found one chat"; no chat ID |
| 2026-12-22 | M6 | Live: `run` on GitHub Actions (run 50937626630) | **Success**, 9 min. Empty cache, so a full sync to block 73544797 (12,743 logs). Status VERIFIED. "Sent 3 of 3 message(s): alert, alert, alert". Cache saved | First real Telegram delivery |
| 2026-12-22 | M6 | Live: `test-failure` on GitHub Actions | Run failed on purpose; the failure step sent "Mavren run FAILED": Telegram answered **HTTP 200** | Founder confirms Telegram messages arrive |
| 2026-12-22 | M6 | `npm audit` | 0 vulnerabilities | No new dependencies |
| 2026-12-22 | D-021 | `npm run typecheck` | Pass, 0 errors | — |
| 2026-12-22 | D-021 | `npm test` | **161/161 passed** (16 files) | Adds 9 tests: local time; the brief's sections, check count and no full addresses; grouped alerts (sellers named short, buyers summarised, claims); plain reasons in system notices; HTML escaping; the Chainlink allowance with the real rounds of 2026-12-22 (latest accepted; previous accepted within 120 s; rejected after; unknown answer rejected). Notify tests updated for grouped alerts; found and fixed: a status notice re-sent after a partial send failure |
| 2026-12-22 | D-021 | Live: `mavren metrics` at block 73663758 | **VERIFIED**; `usd-feed-consistent` PASS | The block whose run gave the false FAILED; before the fix it failed |
| 2026-12-22 | D-021 | Live: proxy delay measurement | Round 26179 (event block 73663740) first shown by `latestRoundData` 155 blocks (31 s) later | Basis for the 120 s allowance |
| 2026-12-22 | D-021 | `mavren notify --dry-run` on live data | One alert (price +151%, 1 seller, 9 buyers grouped) instead of 10 messages; the brief renders | Text reviewed |
| 2026-12-22 | D-021 | Live: cron-job.org test run | GitHub answered **204**; run 51029584971 (`workflow_dispatch`) succeeded: VERIFIED sync to block 73711706, daily report sent | Old message format (before merge) |
| 2026-12-22 | D-021 | Workflow YAML | Parses | — |
| 2026-12-22 | D-022 | `npm test` | **166/166 passed** (16 files) | Adds 5 tests: a buyer who sold out (cost, proceeds, 2.50×, sold out, money back, first seen); a wallet that only received tokens (no cost, source named); the story at an earlier block (3.00×, not sold out); the read on real KELD history ("too early"); phase wording and watch list |
| 2026-12-22 | D-022 | Live: report on the database at block 73755913 | Brief and alert rendered; 0x7DeE…0a83: bought 0.065611 ETH, sold 0.186092 ETH, 2.84×, sold out (matches a manual check of its 3 transfers and 3 trades); phase momentum, 92% of buying from new wallets; report in about 2 s | Text reviewed |
| 2026-12-22 | D-022 | `npm run typecheck` | Pass, 0 errors | — |
| 2026-12-22 | D-023 | `npm test` | **171/171 passed** (17 files) | Adds 5 tests: GeckoTerminal history from real candles (URLs, the closed minute candle, the 24 full hours, older candles left out); a still-open candle not used; errors recorded; float conversion; in the report, a live snapshot 26% off and 20 minutes late gives no caution, the same-minute agreement stays VERIFIED, and 4% off gives DEGRADED with no number changed. Thresholds file: v1 now refused |
| 2026-12-22 | D-023 | Live: `mavren sync` and report at block 73800184 | Both GeckoTerminal requests saved; price −1.79%, volume −0.79%; **VERIFIED** | The live snapshot at the same block: −15.08% |
| 2026-12-22 | D-023 | Live: GeckoTerminal vs Mavren by hand at block 73782717 | Minute 13:40 close 3.0361e-8 vs Mavren 3.0507e-8 (0.5%); 12:00–13:00 volume 0.2021 vs 0.2038 ETH (0.8%) | The run that sent the false caution (26%) |
| 2026-12-22 | D-023 | `npm run typecheck` | Pass, 0 errors | — |
| 2026-12-22 | D-024 | `npm test` | **172/172 passed** (17 files) | Adds 1 test: a network error retried once after 3 s and then sent; a 429 that asks for 7 s waits 7 s, then a 502 waits 3 s, then sent; a 429 asking for 120 s not retried; a 400 not retried; a network error that persists, tried 3 times. The partial-failure test now fails through every retry |
| 2026-12-22 | D-024 | `npm run typecheck` | Pass, 0 errors | — |
| 2026-12-22 | M7 | `npm test` | **187/187 passed** (18 files) | Adds 15 tests: the swap maths reports each step's fee (0.3% of 1e18 plus at most 2 wei; none at 0%); fees split between two positions exactly as Uniswap's formula; a position out of range earns nothing; add then remove returns the deposit less at most 1 unit; a 5% price move; arbitrage: none inside the 1.3% cost band, a 10% gap closed to inside it, with profit and tax equal to a hand re-run, none when profit < gas; on real KELD history, "do nothing" equals every trade, the tax and the end price; byte-identical output; "hold" pays 0.005 ETH tax and one gas; overspending refused; a second-pool position earns fees from arbitrage; config refused when wrong; the command runs the references and the gas ×10 run |
| 2026-12-22 | M7 | Live: `mavren simulate` at block 73825032 | "do nothing": **1,852/1,852** trades equal to history; tax 1.178575 ETH both ways; end price equal to the wei. Two `--json` runs byte-identical (`cmp`). Each run takes about 0.1 s; with a second pool and arbitrage, about 12 s | — |
| 2026-12-22 | M7 | `npm run typecheck`; `npm audit --omit=dev` | Pass, 0 errors; 0 vulnerabilities | — |
| 2026-12-29 | D-026 | `npm test` | **189/189 passed** (18 files) | Adds 2 CLI tests: `notify --archive` saves the report only on the run that sends the brief (none at 07:30, both files at 08:05, none again at 09:05 the same day); `--archive` is refused on other commands |
| 2026-12-29 | D-026 | `npm test` (after the 2% change) | **192/192 passed** (18 files) | Adds 3 notify tests: the shipped settings alert from 2%; a 1.5% change is in the brief but sends no alert, ±2.5% do; `notify/1` refused |
| 2026-12-29 | D-026 | Week review (GitHub API + 185 job logs) | 160/160 hourly runs, 0 failures, median 94 s, brief at 08:00 UTC 7/7 | `docs/evidence/2026-12-29-m6-week-review.md` |
| 2026-12-29 | D-026 | Alert replay, 160 hours | 61 alert messages vs 62 real alert runs; holder 2% → 32 | Same file |
| 2026-12-29 | M8 | `npm run typecheck` | Pass, 0 errors | — |
| 2026-12-29 | M8 | `npm test` | **207/207 passed** (19 files) | Adds 12 benchmark tests: arbitrage shortcut gives the same result at 15 price gaps; `bestSplit` against a 401-point brute force; no split with an empty pool and never past a pool's capacity (a case that used to throw); empty pools take the market price; routing 0 = no routing, byte for byte; 21 strategy ids; re-centring (both kinds) at most hourly; determinism; config validation; grid shape and vs-hold arithmetic; units merged in any order give the same bytes. Adds 3 CLI tests (`--strategy list`, option checks, unsynced database) |
| 2026-12-29 | M8 | M7 regression, live database to block 73800184 | Identical to M7: do-nothing 1,800/1,800; hold 6.894714; full-range LP 4.132902, 846 arbitrage trades | Final code |
| 2026-12-29 | M8 | `mavren benchmark --jobs 4 --to 76708904` | 843 runs in 393 s; "do nothing" equals history at all 3 starts (3,270, 1,842 and 1,129 trades) | `docs/evidence/2026-12-29-m8-benchmark.md` |
| 2026-12-29 | M8 | Determinism | Small grid: 1 and 4 threads byte-identical; full grid run twice, identical apart from the column added between runs | — |
| 2026-12-29 | M9 | `npm run typecheck` | Pass, 0 errors | — |
| 2026-12-29 | M9 | `npm test` | **224/224 passed** (20 files) | Adds 16 weekly tests: week boundaries; totals against the database on real KELD trades spread over two weeks; byte-identical for any time in the week; refused weeks (too little history, before launch, before the first trade); a week without trades; calm condition met / not met; routing condition met, not met, liquidity around one trade, census behind; census against a fake chain (classification, tracking, resume, range halving, strict decoding); `mavren weekly` writes what the library builds; `notify` sends on Monday once and archives. Notify: `notify/1` and `notify/2` refused; an older state file still reads |
| 2026-12-29 | M9 | `mavren census`, live (publicnode) | Blocks 67,800,000–76,708,904 in 147 s; 40 second pools for 19 tokens, as in the D-008 research; KELD launch-pool swaps equal Mavren's own history (1,085, 67.152376 ETH) | `docs/evidence/2026-12-29-m9-weekly-review.md` |
| 2026-12-29 | M9 | `mavren weekly --at 2026-12-29T08:30:00Z`, live database to block 76708904 | VERIFIED; volume, buys and sells equal a direct SQL sum; repeat runs and a run later in the week byte-identical | Same |
| 2026-12-31 | D-029 | `npm test` | **229/229 passed** (21 files) | Adds 5 backup tests: due every 7 days; round trip with the same history digest and notify state; refused for a damaged file, another market, a wrong block, a wrong digest, a bad file name, a missing manifest and an existing database, leaving nothing behind; no backup of a history that fails its checks; CLI backup / not due / restore. Notify writes a report's reasons to the run log |
| 2026-12-31 | D-029 | Live: backup → restore → sync to 77,180,000, against the original synced to the same block | Identical digest `512ba8a7…e4d4`, 3,365 trades, both VERIFIED | `docs/evidence/2026-12-31-d029-backup.md` |
| 2026-12-31 | D-029 | Artifact lookup command (`gh api …/artifacts?name=…`) against the real repository | Returns the latest daily-report download; none yet for mavren-backup. The download itself is blocked in this session (GitHub's storage host), so it is checked by `restore-drill` after the merge | — |

M1 note: GitHub Actions CI passed on PR #3.
