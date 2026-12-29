# Evidence: M9 weekly market review (2026-12-29)

What was run, on what data, and what came out. Method: `docs/methodology/weekly-review.md`. Decision: D-028.

## Data

- KELD database synced to block **76,708,904**, the block of the M8 benchmark.
- Census run live (`mavren census`) on 2026-12-29 against the free history provider (publicnode). It scanned blocks **67,800,000 to 76,708,904** in 2 min 27 s (one-time first run).
  - Found 6,300 Clanker launch pools and 260 second pools.
  - Stored 25,884 swaps; 59 pools tracked (40 second pools with a fee of at most 1%, plus their 19 launch pools).

## 1. The census agrees with the D-008 research and with Mavren's own data

| Measure | Census | Source to compare with | Agrees |
|---|---|---|---|
| Second pools with a fee ≤ 1% | 40, for 19 tokens | Research 2026-12-29: 40 for 19 tokens | yes |
| KELD pools besides its launch pool | 14 | Research: 14 | yes |
| ETH moved in the 40 second pools | 3.8275 (to block 76,708,904) | Research: 3.85 (to block 76,792,376) | yes; the research ran ~84,000 blocks longer |
| ETH in their launch pools, each counted once from its token's first second pool | 830.60 | Research: 867.37 (to 76,792,376) | yes, for the same reason |
| Largest share for one second pool | 4.86% | Research: 4.83% | yes |
| Lowest active liquidity of the busiest pool | 0.0011 ETH | Research (StateView): 0.0012 ETH | yes |
| KELD launch-pool swaps from block 74,950,450 | 1,085 swaps, 67.152376 ETH | Mavren's own `pm:Swap` history: 1,085, 67.152376 ETH | exactly |

One pool showed 11.1 ETH of liquidity at a single swap and none at the next. That was liquidity added and removed around one trade. The watch therefore uses the **lowest** liquidity seen in the week (methodology §Second-pool watch). With the last-swap value, the review would have shown a misleading 11.1 ETH.

## 2. Last week, rebuilt: Monday 21 to Sunday 27 December 2026

`mavren weekly --at 2026-12-29T08:30:00Z` → [`weekly-keld-base-2026-12-27.md`](weekly-keld-base-2026-12-27.md), [`.json`](weekly-keld-base-2026-12-27.json), and the Telegram text: [`weekly-keld-base-2026-12-27-telegram.html`](weekly-keld-base-2026-12-27-telegram.html).

Status **VERIFIED**. Blocks 73,101,824 to 76,125,291.

| Item | Result |
|---|---|
| Price | +248.5% in ETH; market cap $8,434 → $30,116 (5.48 → 19.11 ETH) |
| High / low | 49.41 ETH market cap on 25 Dec 06:57 UTC / 5.67 ETH on 21 Dec 09:37 UTC |
| Biggest one-hour moves | +54% 22 Dec 13:00 UTC; +45% 22 Dec 17:00 UTC; +171% 25 Dec 06:00 UTC |
| Trading | 117.07 ETH ($180,038), 1,782 trades: 1,071 buys (60.53 ETH), 711 sells (56.54 ETH) |
| Wallets | 455 traded; 353 both bought and sold; 16 trades not attributed |
| Depth (ETH to move the price 5%) | about 0.097 → 0.182 (deeper) |
| Hourly swing | 13.46% |
| Holders | 66 → 157; top 10 own 78.7% → 50.2% |
| Creator tax | 0.5853 ETH ($900) earned; 5 claims |
| Watch: calmer price | not met (13.5% this week; 3.8% the week before, which was the launch week) |
| Watch: second-pool trading | not met: 25 candidate pools; the busiest took 5.08% of its token's trading, with no resting liquidity |

## 3. Checks against independent calculations

- **Volume, buys and sells:** a direct SQL sum over `trades` joined to `blocks` for 21–27 December gives 1,071 buys / 60.529147 ETH and 711 sells / 56.535922 ETH, the same as the review.
- **The 29 December hand review:** it covered **22 Dec 08:00 UTC to block 76,708,904** (a rolling week) and counted wallets by **transaction sender**. Re-running that script today gives the same figures as on 29 December: buys 57.63 ETH, sells 57.28 ETH, 192 of 390 wallets both bought and sold, and the largest trader `0x6733…a8Ae` bought 8.18 and sold 7.12. Mavren's own functions over the same window give:
  - buys 57.63 and sells 57.28 (the same);
  - 192 of 390 by sender (the same);
  - **349 of 450 by token flow.**
- **Why the review counts by token flow:** among the busiest wallets, two are personal wallets with EIP-7702 smart-account code. One of them traded through 36 different relayer senders in the week. Counting by sender splits one trader into many and misses that they both bought and sold. The daily report already counts this way.
- So the review's figures differ from the hand review only by the window (calendar week vs rolling week) and the wallet definition. Both are explained above.

## 4. Same data, same bytes

- Two runs at the same time: identical JSON and text (`cmp`).
- A run at 2027-01-03T23:00Z (same week): identical JSON.
- SHA-256 (first 16 hex digits): JSON `2617c385876988ca`, text `6308b5b38452b8f3`.

## 5. Tests

`tests/unit/weekly.test.ts`, 16 tests:

- week boundaries;
- totals against the database, on real KELD trades spread over two weeks;
- byte-identical output for any time in the week;
- refused weeks (history too short, before launch, before the first trade);
- a week without trades;
- the calm condition;
- the routing condition (met, not met, liquidity around one trade, census behind);
- the census against a fake chain (pool classification, tracking, resume, range halving, strict decoding);
- the CLI (`weekly` writes what the library builds);
- `notify` sending on Monday once, with the archive.

`tests/unit/notify.test.ts` also refuses `notify/1` and `notify/2` files and reads an older state file. Whole suite: **224/224 passed**.

## 6. Found on the way

- **The free history provider keeps only about 310 days of logs.** On 2026-12-29 it refused `eth_getLogs` below about block 63.5 million ("Archive requests require a personal token").
  - KELD's history starts at block 67,823,431. That block will leave the window around **early April 2027**.
  - After that, a sync **from an empty database** would fail; the hourly run keeps its database in the GitHub cache, so normal runs are not affected.
  - Recorded in HANDOFF as a risk to plan for before then.
- **Base's own public endpoint** answered a past-state `eth_getCode`; publicnode refused it. Nothing in M9 depends on this.
