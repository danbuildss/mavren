# Methodology: daily market-health report (`daily-report/1`)

- **Command:** `mavren report` (offline, from the database `mavren sync` builds).
- **Code:** `src/report/daily.ts`.
- **Thresholds:** `config/report-thresholds.json` (`report-thresholds/2`).
- **Status rules:** D-019 (APPROVED).

## What it is

One page per day that brings together `stats` (M2), `metrics` (M3) and `fees` (M4) at one block. It adds 24-hour changes, "notable" items and a single status with its reasons.

It is saved as `data/reports/<market>/<date>.json` (the full fixed-format record) and `<date>.md` (the readable page). The report calculates nothing new except the 24-hour comparison. Every other figure is the exact value from the existing commands, and a test checks that they are equal.

## Inputs

- **The database at the report block:** default the last synced block; `--to` for an earlier one.
- **The report time `at`:** default now; `--at` to fix it. It is used only for the data age, the report date (UTC) and the 24-hour windows.
- **The thresholds file.**

The output depends on nothing else: no clock is read inside the report, there is no network and no AI. So the same database, block and time always give a byte-identical report (tested). The report records `historyDigest`, the `stats` digest of every stored log, so two reports can be checked to come from the same data.

## 24-hour changes

- **Compared block:** the last stored block whose timestamp is at or before `at − 24h`. The stored blocks are every block with a swap, transfer, liquidity or escrow event. Between them the market state does not change, so this block's state is the market as it was 24 hours earlier.
- **What is compared:** price, ETH needed to move the price 5% down and 5% up, and the holder count. Each change is (now − then) ÷ then.
- **Less than a day of history:** the changes are "n/a".

## Notable items (facts, fixed thresholds)

| Item | Shown when (default) |
|---|---|
| Price move | the 24h price change is at least ±20% |
| Depth drop | the ETH needed to move the price 5% (either way) fell by at least 30% in 24h |
| Holder change | a non-protocol address's balance changed by at least 1% of total supply in 24h |
| Claim | creator fees were claimed in the last 24h |

These are observations with full addresses, not advice or accusations. The daily brief shows them all. Hourly alerts send them too, except holder changes below 2% of supply (D-026, `config/notify.json`). The thresholds are a first guess, to be tuned after a week of reports.

## Status (D-019)

- **FAILED:** any check in `stats`, `metrics` or `fees` fails. The report is still written, with a warning at the top and the failed checks named.
- **DEGRADED:** any of:
  - the data is more than 1 hour older than the report time (`maxDataAgeSeconds` 3600)
  - the ETH/USD price is stale or missing
  - GeckoTerminal disagrees beyond tolerance: its ETH price more than 3% from Mavren's mid price, or its 24h USD volume more than 10% from Mavren's

  GeckoTerminal is compared **at the same moment** (D-023, `report-thresholds/2`):
  - **price:** its last one-minute candle that closed before the block, against Mavren's mid price at the end of that minute
  - **volume:** its hourly candles for the 24 full hours before the block's hour, against Mavren's gross ETH volume for the same hours

  Mavren reads only finalized blocks, which are about 20 minutes old on Base, so GeckoTerminal's live snapshot describes a later moment. On 2026-12-22 that gap produced a 26% false caution. The live snapshot now counts only if it was fetched within 300 s of the block, which in practice means it is not used. If it was unavailable (for example HTTP 429), that is noted and does not degrade the report. It never supplies a number (D-018).
- **VERIFIED:** none of the above.

## Readable page

- Values are rounded for display (half away from zero); the JSON keeps the exact values.
- "Traders" are wallets whose tokens moved (see `market-metrics`, Part B).
- "Market cap" is fully diluted: total supply × price.
- **Data age:** `sync` stops at the latest *finalized* block, which on Base is usually 15–20 minutes behind the newest block. So a report straight after a sync shows a data age of about that much.

## Worked example: KELD, report time 2026-12-22 00:07:21 UTC

From [`docs/evidence/report-keld-base-2026-12-22.md`](../evidence/report-keld-base-2026-12-22.md):
- **Report block:** 73,533,191 (23:50:13 UTC), so the data was 1,028 s old: fresh.
- **Compared block:** 73,101,824 (2026-12-20 23:52:20 UTC), the last event block at or before 2026-12-21 00:07:21.
- **Price:** up 42.7% from 0.000000005484 to 0.000000007827 ETH per token.
  - Confirmed with StateView `getSlot0` read onchain at both blocks.
  - The ETH needed to move the price 5% rose 19.5% on both sides. That is expected for a single fixed liquidity range: the ETH needed scales with the square root of the price, and √1.427 ≈ 1.195.
- **Notable holder changes:** `0x40b8…f9F` (now the largest holder, 96,325,446 tokens) and `0x7DeE…0a83` (11,144,280 tokens) held nothing 24 hours earlier, confirmed with `balanceOf` onchain at both blocks.
- **Cross-check:** GeckoTerminal's price was +0.97% and its 24h volume −1.60%, both within tolerance.
- **Result:** VERIFIED, 24/24 checks.
