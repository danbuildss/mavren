# M6 one-week review — 2026-12-29 (D-026)

Window: 2026-12-22 17:00 UTC (the first run after M7 merged) to 2026-12-29 08:00 UTC.
Sources: the GitHub Actions API, each run's job log, and the local database synced to block 76708904 (2026-12-29 08:15:56 UTC).

## Reliability

| Check | Result |
|---|---|
| Hourly runs started by cron-job.org | **160 of 160** hours; each created within 11 s of the hour (median 8 s) |
| GitHub schedule (backup) | 25 extra runs |
| Failures | **0 of 185** |
| Run time | median 94 s; min 13 s |
| GitHub queue delays | 01:00 UTC on 29 Dec: the job was created 11 min late. 06:00 UTC: 48 min late. Each then ran in about 80 s |
| Database restored from the previous run | 12 of 12 sampled runs |
| Daily brief | sent at 08:00 UTC on 7 of 7 days (23–29 Dec) |

## What was sent (from the 185 job logs)

| Run outcome | Runs |
|---|---|
| Nothing due | 108 |
| Alert | 53 VERIFIED + 1 DEGRADED |
| Status notice + alert | 5 |
| Status notice | 3 |
| Recovered (+ alert) | 5 (+3) |
| Daily brief | 6 VERIFIED + 1 DEGRADED |

That makes 85 messages, about 12 a day. 10 runs were DEGRADED. The reason for each lives in the GitHub runner's copy of the database (GeckoTerminal history at that hour) and cannot be rebuilt from this workspace's database.

## Alert replay

For every hour, the report was rebuilt at the last stored block at least 20 minutes before the hour, as `sync` does with finalized blocks. The alert rules in `src/notify/run.ts` were then applied: daily at 08:00 UTC covers all items, and the rest are grouped once per run and repeated after 24 h. Status messages are left out, because they depend on GeckoTerminal data from that hour.

**The replay gives 61 alert messages; the real runs sent alerts in 62 runs.** So the replay reflects what happened.

| Thresholds | Alert messages | Items: holder / price / depth / claim | Wallets alerted |
|---|---|---|---|
| **Now:** holder 1% of supply, price 20%, depth 30% | **61** | 100 / 7 / 4 / 4 | 59 |
| Holder 1.5% | 43 | 56 / 7 / 4 / 4 | 34 |
| **Holder 2%** | **32** | 37 / 7 / 4 / 4 | 25 |
| Price 30% | 60 | 100 / 7 / 4 / 4 | 59 |
| Depth 50% | 61 | 100 / 7 / 0 / 4 | 59 |
| Holder 2% + price 30% | 31 | 37 / 7 / 4 / 4 | 25 |

Hour by hour, holder changes ≥ 1% occurred 1,317 times (median 1.57% of supply, highest 5.82%).

## Decision (approved by the founder on 2026-12-29)

Hourly alerts for holder changes now start at **2% of supply** (`alertHolderChangePercentOfSupply: 2` in `config/notify.json`, `notify/2`).

The report threshold stays 1%, so the daily brief still shows every move of 1% or more. The first proposal was to raise the report threshold itself, but that would also have removed those moves from the brief. This halves the alerts (61 → 32 in this week), and every price, depth and creator-fee alert stays. A wallet moving 2% of supply is 20,000,000 KELD, about 0.38 ETH ($580) at the price on 29 Dec. Keep the price (20%) and depth (30%) levels: raising them barely changes the count.
