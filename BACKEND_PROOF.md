# BACKEND_PROOF

Evidence that the backend actually works. It holds only **executed** results: commands that anyone can re-run, with their output, block numbers and verifiable references. Raw outputs go in `docs/evidence/`.

A dashboard or a plan is not proof.

## Entry format

```
### <capability> — <date>
Command:      exact command
Environment:  commit, Node version, RPC provider (no secrets)
Block range:  …
Output:       summary + link to docs/evidence/<file>
Independent check: how and against what it was verified
Result:       PASS / FAIL / PARTIAL, with notes
```

## Evidence

### Market passport (M1) — 2026-12-21
- **Command:** `npm ci && npm run build && node dist/cli/index.js verify --block 73300293`, and again without `--block` (latest)
- **Environment:** Node 22.23.5, viem 2.58.14, RPC `https://mainnet.base.org` (public)
- **Blocks:** 73300293 (pinned) and 73493405 (latest at run time)
- **Output:** `Status: VERIFIED (12/12 checks passed)` at both blocks. Pool ID `0x4698741c…baac97`, PoolKey (ETH, KELD, fee 0, tickSpacing 200, hook `0x5E32…2AcC`), launch block 67823431 / tx `0x6dfe0e48…1220a43`, tax 1%/1% (Clanker 0.5%, creator 0.5%). See [`docs/evidence/2026-12-21-m1-passport-latest.md`](docs/evidence/2026-12-21-m1-passport-latest.md) and the raw JSON next to it.
- **Independent checks:**
  - Launch tx, PoolKey and pool-ID hash match the earlier one-off script and Bankr's independent research (`docs/research/2026-12-21-bankr-research-review.md`).
  - KELD price matches a Python `fractions.Fraction` computation to all 16 digits shown.
  - Hook permission bits decoded with the bit positions in Uniswap v4-core `Hooks.sol`.
- **Reproducible offline:** `npm test` replays the recorded chain responses in `tests/fixtures/keld-base-73300293.json` and checks every value above.
- **Result:** PASS. Limitation: the passport proves the hook is *called* on every liquidity change. M2 closes this gap from event history: no liquidity change since launch.

### Trade history (M2) — 2026-12-21
- **Command:** `node dist/cli/index.js sync --db data/runA.sqlite --to 73303570`, then `node dist/cli/index.js sync` (extends to the latest finalized block)
- **Environment:** Node 22.23.5, viem 2.58.14. Official RPC `mainnet.base.org`; history RPC `base-rpc.publicnode.com`.
- **Blocks:** 67823431 (launch) to 73303570, then to 73500518 (finalized at run time)
- **Output:** `Status: VERIFIED`, 9/9 checks at both blocks.
  - To 73303570: 1,403 swaps (784 buys, 619 sells); volume 86.958726701417602375 ETH gross and 86.089139434403426847 ETH net; tax 0.869587267014175528 ETH. 2,083 transfers. One liquidity change, in the launch block. Digest `2144fb33…`.
  - To 73500518: 1,428 swaps, 2,127 transfers. The update took 22 seconds.
  - See [`docs/evidence/2026-12-21-m2-history.md`](docs/evidence/2026-12-21-m2-history.md) and the two JSON files next to it.
- **Independent checks:**
  - The swap count equals Bankr's independent figure (1,403 to block 73303570).
  - Bankr's "about 86.52 ETH" volume is reproduced as the raw Swap-amount sum (86.5158 ETH).
  - The same 12,000-block launch period, downloaded through dRPC, is identical to publicnode's.
  - The top 10 balances equal `balanceOf` on the official RPC.
  - Balances add up to `totalSupply`.
  - The two hand-checked trades from the Bankr review are reproduced to the wei.
- **Restart and determinism:** killing a sync mid-run and resuming it with another chunk size gives the same digest.
- **Result:** PASS. Limitations: holder count includes contracts (M3); escrow totals are per recipient across all their tokens (M4).

### Market metrics, part A (M3) — 2026-12-21
- **Command:** `node dist/cli/index.js sync`, then `node dist/cli/index.js metrics` (and `--json`)
- **Environment:** Node 22.23.5, viem 2.58.14. Official RPC `mainnet.base.org`; history RPC `base-rpc.publicnode.com`. ETH/USD: Chainlink proxy `0x71041ddd…Bb70` on Base.
- **Block:** 73508227 (latest finalized at run time)
- **Output:** `Status: VERIFIED`, 8/8 checks.
  - Price 0.000000007826583838 ETH per KELD; ETH/USD $1,483.68 (55 s old), so $0.000011612161.
  - Depth ±2%: about 0.047 ETH; ±10%: 0.230 ETH (buy) and 0.240 ETH (sell).
  - Impact: 1.22% for 0.01 ETH and 22.4% for 1 ETH (buys, tax included).
  - Sell ceiling 1.883728 ETH before tax.
  - See [`docs/evidence/2026-12-21-m3-metrics.md`](docs/evidence/2026-12-21-m3-metrics.md) and the JSON next to it.
- **Independent checks:**
  - All 1,428 real swaps are replayed to the wei.
  - The ported math passes Uniswap's own test values.
  - The model state equals StateView onchain.
  - The sell ceiling equals the net ETH paid in, less 310 wei of rounding.
  - GeckoTerminal's price is 0.17% away.
  - A hand-checked depth example matches within 2 wei.
- **Result:** PASS. Limitations: no support for pools whose liquidity changes; depth and impact are for one trade against the current state.

### Market metrics, part B (M3) — 2026-12-21
- **Command:** `node dist/cli/index.js sync --db data/fresh.sqlite` (from empty, 8 min 12 s), then `sync` and `metrics` on the main database
- **Block:** 73519834
- **Output:** `Status: VERIFIED`, 11/11 checks.
  - 24h: 49 trades, 2.3372 ETH, $3,488.69. All time: 1,428 trades, 88.5077 ETH, $127,846.51.
  - Volatility 17.73% per day.
  - 68 holders; top 10 hold 76.50% of circulating supply.
  - See [`docs/evidence/2026-12-21-m3b-activity-holders.md`](docs/evidence/2026-12-21-m3b-activity-holders.md) and the JSON next to it.
- **Independent checks:**
  - GeckoTerminal: 24h trades, buys and sells identical; 24h USD volume 0.63% apart; unique traders equal to Mavren's sender count.
  - Transaction senders' block hashes match their swap logs.
  - Formulas are unit-tested on hand-worked examples.
- **Result:** PASS. Limitations as listed in the evidence file.

### Creator fee accounting (M4) — 2026-12-21
- **Command:** `node dist/cli/index.js sync`, then `node dist/cli/index.js fees`
- **Block:** 73523703
- **Output:** `Status: VERIFIED`, 5/5 checks. Earned 0.442538684100473702 ETH; claimed 0.392064961492953879 ETH (one claim, block 68223414); unclaimed 0.050473722607519823 ETH. See [`docs/evidence/2026-12-21-m4-fees.md`](docs/evidence/2026-12-21-m4-fees.md) and the JSON next to it.
- **Independent check:** the escrow's own `owed` balance, read onchain, equals Mavren's ledger now, one block before the claim, and at the claim block.
- **Result:** PASS.

### Daily market-health report (M5) — 2026-12-22
- **Command:** `node dist/cli/index.js sync`, then `node dist/cli/index.js report`
- **Block:** 73533191 (compared with 73101824, 24 hours earlier)
- **Output:** `status VERIFIED`, 24/24 checks. Price +42.7% in 24h; two new wallets at 9.63% and 1.11% of supply. See [`docs/evidence/2026-12-22-m5-daily-report.md`](docs/evidence/2026-12-22-m5-daily-report.md).
- **Independent check:** the price change and both holder changes confirmed with StateView and `balanceOf` read onchain at both blocks. Same inputs gave byte-identical output; old data gave DEGRADED.
- **Result:** PASS.

### Automatic running and Telegram (M6) — 2026-12-22
- **Where:** GitHub Actions, workflow `Mavren` (`.github/workflows/mavren.yml`), on `main`.
- **Runs:**
  - `connect-telegram`: success.
  - `run` 50937626630: success in 9 min. Full sync to block 73544797, status VERIFIED, 3 alerts sent.
  - `test-failure`: failed on purpose, and the failure message was delivered (Telegram HTTP 200).
- **Privacy check:** the public logs show neither the bot key (masked) nor the chat ID.
- **Result:** PASS for setup and delivery. The one-week on-time check is still running (to 2026-12-29).

### Founder-level messages and hourly trigger (D-021) — 2026-12-22
- **Chainlink fix:** the ETH/USD proxy showed round 26179 31 s after its `AnswerUpdated` event (block 73663740 → 73663895). The morning run's check at block 73663758 read the previous round and failed. With a 120 s allowance, `mavren metrics` at that block is VERIFIED.
- **Trigger:** cron-job.org test request → HTTP 204 → run 51029584971 started at 10:05:17 UTC and succeeded (VERIFIED, block 73711706).
- **Messages:** the new brief and grouped alert rendered from the live database of 2026-12-22; delivery in the new format follows the merge.
- **Result:** PASS for the fix and the trigger; hourly reliability and the new format on Telegram not yet observed.

### Wallet stories and market read (D-022) — 2026-12-22
- **Check by hand:** wallet 0x7DeEE50560a986aF8719756A88f06b63bC500a83 has 3 Transfers in the database:
  - a buy at block 73163868 (0.065611 ETH gross)
  - sells at 73617745 and 73737491 (0.186092 ETH net in total)

  `walletStory` gives a multiple of 2.84, sold out. This matches the hand calculation.
- **A transfer, not a buy:** 0xb62A…dbac's 3.8% came by transfer from 0x40b8…8f9F (38,143,306 tokens out of one, the same into the other). The story names the source.
- **Result:** PASS on live data. Delivery on Telegram follows the merge.

### GeckoTerminal cross-check at the same moment (D-023) — 2026-12-22
- **Cause of the false caution at 14:00 UTC:** `sync` reads the finalized block (73782717, 13:41:59 UTC). GeckoTerminal's snapshot was fetched 1672 s later, and in that time the price moved about 26%.
- **Same moment, by hand:** GeckoTerminal's 13:40 minute close was 3.0361e-8 ETH and Mavren's mid was 3.0507e-8 (0.5%). For the 12:00–13:00 hour, GeckoTerminal had 0.2021 ETH and Mavren 0.2038 ETH gross (0.8%).
- **Live with the fix:** at block 73800184, price −1.79% and volume −0.79%, so VERIFIED. The live snapshot at the same block was −15.08%.
- **Result:** PASS.

### Simulation engine (M7, D-025) — 2026-12-22
- **Claim:** `mavren simulate` re-runs KELD's real trades exactly, and measures a strategy against "do nothing" and "hold".
- **Evidence (live, local database at block 73825032):** with "do nothing", all 1,852 real swaps re-ran to the same pool state as their Swap events; the tax on real trades was 1.178575 ETH as recorded and as re-run; the end price equalled history to the wei. Two `--json` runs were byte-identical.
- **"Hold" (1 ETH, half bought at launch):** paid 0.005000 ETH tax and 0.00001 ETH gas; its buy moved the price, so 0 of 1,852 later trades are unchanged, as expected. End value 5.07 ETH at the counterfactual end price.
- **Gas assumption:** receipts of 12 recent KELD swaps on Base (2026-12-22) cost a median of 0.0000042 ETH all-in (L2 + L1), and at most 0.0000258 ETH. The setting is 0.00001 ETH, with a ×10 re-run every time.
- **Engine check with a second pool (not a recommendation; strategies are compared in M8):** a full-range 0.3% position funded with about 1 ETH at launch earned 0.061 ETH in fees from 846 arbitrage trades, against a price-move effect of −2.44 ETH, because KELD's price rose about 15× after launch.
- **Result:** PASS.

### M6 one-week review and close-out (D-026) — 2026-12-29
- **Claim:** the hourly running is reliable, and the alert volume is driven by holder changes.
- **Evidence:** 160 of 160 hourly runs and 0 of 185 failures; the daily brief at 08:00 UTC on 7 of 7 days. A replay of 160 hours gives 61 alert messages, against 62 real alert runs; 100 of 115 alerted items were holder changes. See `docs/evidence/2026-12-29-m6-week-review.md`.
- **Archive:** `notify --archive` writes the brief's full report once per day; the workflow keeps it for 90 days. Verified by a CLI test. The first live archive will be the 08:00 UTC run after the merge.
- **Alert level:** holder alerts from 2% of supply; the brief keeps 1%. Tested.
- **Result:** PASS (archive live check pending).

### Strategy library and benchmark (M8, D-027) — 2026-12-29
- **Claim:** `mavren benchmark` compares 21 second-pool strategies across 3 starts, 4 amounts and 3 routing shares against holding, with exact maths and byte-identical output.
- **Routing evidence:** 40 second pools (fee ≤ 1%) of 19 Clanker tokens on Base took 3.85 of 871.22 ETH traded (0.44%), but the largest holds 0.0012 ETH of liquidity now, so there is no evidence for a funded pool; the benchmark shows 0/50/100%. See `docs/research/2026-12-29-second-pool-routing.md`.
- **Evidence (live database to block 76708904):** 843 runs; "do nothing" equals history at every start; 156 of 756 grid cases beat holding, 55 of them with an end price within 1% of the hold run's. Fixed 1% ranges did best; narrow re-centring lost in 213 of 216 cases. See `docs/evidence/2026-12-29-m8-benchmark.md`.
- **simulation/1 unchanged:** the M7 checks give identical figures on the final code.
- **Result:** PASS.

### Weekly market review and second-pool census (M9, D-028) — 2026-12-29
- **Claim:** `mavren weekly` reviews the last full week from the database, byte-identical for any time in the following week; `mavren census` keeps a read-only scan of Clanker tokens' second pools; `notify` sends the review on Mondays and archives it.
- **Census, live:** blocks 67,800,000–76,708,904 in 2 min 27 s. It finds the same 40 second pools for 19 tokens as the D-008 research, and second-pool ETH of 3.83 vs the research's 3.85, which ran to a later block. For KELD's launch pool it gives 1,085 swaps and 67.152376 ETH, exactly the same as Mavren's own history.
- **Review, live:** the week of 21–27 Dec was VERIFIED. Volume, buys and sells equal a direct SQL sum. The 29 Dec hand review reproduces exactly on its own window and wallet definition; the review counts wallets by token flow, as the daily report does, because of smart-account relayers. Repeat runs are identical. See `docs/evidence/2026-12-29-m9-weekly-review.md`.
- **Tests:** 224/224.
- **Result:** PASS.

### History backup (D-029) — 2026-12-31
- **Claim:** a weekly backup lets Mavren carry on if GitHub's cache is lost, even after the free history provider no longer has KELD's first blocks.
- **Evidence, live:** the real database (block 76,708,904) was backed up in 0.6 s (7.3 MB zipped), restored into an empty place with every check passing, and filled in from Base to block 77,180,000 in 88 s. Its history digest (`512ba8a7…e4d4`, 3,365 trades) is identical to the original database synced to the same block. See `docs/evidence/2026-12-31-d029-backup.md`.
- **Tests:** 229/229, including refused damaged, mislabelled and out-of-date backups.
- **Not yet shown:** the download of a backup inside GitHub Actions (this session cannot reach GitHub's download storage); the `restore-drill` task checks it on GitHub after the merge.
- **Result:** PASS for what was run; the GitHub drill is pending.
