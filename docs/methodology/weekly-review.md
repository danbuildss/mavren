# Methodology: weekly market review (`weekly-review/1`) and second-pool census (`census/1`)

- **Commands:** `mavren weekly` (offline, from the database) and `mavren census` (read-only scan of public Base logs).
- **Code:** `src/report/weekly.ts`, `src/census/census.ts`, `src/notify/messages.ts` (`renderWeeklyBrief`), `src/notify/run.ts` (`weeklyDue`).
- **Settings:** `config/weekly.json` (`weekly-config/1`), `config/notify.json` (`notify/3`).
- **Decision:** D-028 (APPROVED). The watch reports the conditions of D-008; it decides nothing.

## What it is

One review per week of the KELD market, sent on Telegram on Monday from 08:00 UTC (09:00 UTC+1) and saved as `weekly-<last day>.json` (the full record) and `.md` (the readable page), next to the daily report in the run's 90-day archive.

It covers six things:

1. **Week at a glance:** price and market cap at the start and end; the week's highest and lowest trade price, with the market cap at that price.
2. **Why it moved:** the biggest one-hour moves, and the wallets that pushed each one. In a rise these are the biggest net buyers; in a fall, the biggest net sellers.
3. **Who traded:** volume, buys and sells, wallets, wallets that both bought and sold, and the top net buyers and sellers.
4. **Market health:** ETH needed to move the price 5% at the start and end; the typical hourly price swing.
5. **Holders and creator tax:** holder count and top-10 share at the start and end; creator tax earned in the week and any claims.
6. **Second-pool watch:** the two D-008 conditions that can be measured, each marked met, not met or unknown.

## The week

- The week ends at 00:00 UTC on the configured day (`weekEndsOnUtcWeekday`, 1 = Monday) that falls at or before the review time. It starts 7 days earlier. Trades count if their block time `t` satisfies `start < t ≤ end`.
- The state at a boundary is the state after the **last stored block at or before it**. A stored block is a block with a KELD event, so no KELD trade, transfer or tax happened between that block and the boundary.
- The review depends on the review time **only through the week it falls in**: the same database gives the same bytes for any time in the following week (tested on real data).
- **Refused:** a week the history does not reach (run `sync`), a week that starts before launch, and a week that starts before the first trade.

## Figures

| Figure | How |
|---|---|
| Price | Exact ETH per token from the pool's `sqrtPriceX96` after the last trade at or before the boundary; the launch price if none. |
| Market cap | From `computeMetrics` at the boundary block (price × total supply), in ETH and, when the Chainlink price is known, USD. |
| High / low | The highest and lowest price among the week's trades, exact; market cap = price × total supply. |
| Hourly moves | The price at each whole hour from the week's start, carried forward through hours without trades. A move is from one hour to the next. Moves are ranked by the size of the log change; ties go to the earlier hour. The top `biggestMoves` are shown in time order. |
| Wallet | The wallet behind a trade, by token flow (`tradeWallets`, as in the daily report): the address whose KELD balance changed most in the transaction, excluding the pool manager, hook, token and routers. Many KELD traders use smart-account wallets with relayers (EIP-7702), so the transaction sender is often not the trader. |
| Net ETH | Per wallet: gross ETH paid on buys minus gross ETH received on sells. |
| Volume, buys, sells | Sum of gross ETH (`quote_gross`); USD uses the Chainlink price in force at each trade's block. If any trade has no USD price, USD is shown as unknown. |
| Depth | `computeMetrics` depth to move the price 5% down and up, at the start and end blocks. |
| Hourly swing | Standard deviation of the hourly log returns over the week, × 100 (float64, 4 decimals). |
| Holders | `computeMetrics` holder count and top-10 share of circulating supply at the start and end blocks. |
| Creator tax | Sum of the hook's `CreatorTaxCredited` events in the week; claims from `computeFees` in the week, with the part attributed to KELD (D-012). |

Status: **VERIFIED**, or **DEGRADED** with reasons when a `computeMetrics` check fails at either block (a stale USD price is not counted) or the census does not reach the end of the week.

## Second-pool watch

D-008 lists three conditions for looking at a second pool again. The third (the aim and a separate execution scope) is a founder decision, so the review measures only the first two.

1. **Calmer price.** Met when the hourly swing is below `calmHourlySwingPercent` (5%) in each of the last `calmWeeksNeeded` (4) full weeks. Only weeks that start after launch count, so a young market cannot meet it. The 5% is about half of the 9–13% that KELD showed when D-008 was decided.
2. **Real trading in a second pool.** Met when any Clanker token's second pool with a fee of at most 1% took at least `routedSharePercent` (10%) of its token's ETH trading in the week, **and** held at least `minSecondPoolLiquidityEth` (1 ETH) of active liquidity at every one of its swaps that week.
   - **Share:** ETH moved in the second pool ÷ (that + ETH moved in the token's launch pool), both from the later of the week's start and the second pool's creation.
   - **Liquidity:** ETH at the price, `L / √P`, from the `liquidity` and `sqrtPriceX96` of each `Swap` event. The **lowest** value seen is used, so liquidity that is added and removed around a single trade does not count. On 2026-12-29 one pool showed 11.1 ETH at one swap and none at the next; the lowest value, 0.0011 ETH, agrees with the 0.0012 ETH that the D-008 research read from StateView.
   - Pools whose swaps move no ETH through the PoolManager (some hooks settle amounts themselves) count as 0 ETH. What those hooks do is unknown.
   - **Unknown** when the census does not reach the end of the week.

When both are met for several weeks, Mavren says so in the review. It changes nothing by itself; any change needs a new founder decision.

## Census (`census/1`)

- **What it stores:** from the market's PoolManager, every `Initialize` with native ETH as currency0. A pool whose hook is this market's Clanker hook is a **launch pool**. Any later pool for one of those tokens is a **second pool**. `Swap` events are stored for second pools with a static fee of at most 1% and for their tokens' launch pools.
- **Range:** the first run starts at `census.fromBlock` (67,800,000, where the 2026-12-29 research started). Later runs continue to the market's synced block, never past it.
  - The free history provider keeps only about the last 310 days of logs; blocks before about 63.5 million were refused on 2026-12-29. So the hook's deployment (block 53,331,368) is out of reach.
  - A pool created before `fromBlock` is not covered, and the review says from which block the census covers.
- **Safety:** each log is decoded by Mavren itself (strict) and checked: not removed, not pending, inside the requested range, from the PoolManager, and a swap only for a requested pool. Any failure stops the run. Ranges are halved on provider errors down to one block, as `sync` does. Each chunk is stored with its cursor in one transaction, so an interrupted scan resumes where it stopped.
- **Tables:** `census_pools` and `census_swaps`, added with `CREATE TABLE IF NOT EXISTS` (schema version unchanged; an existing database gains them when opened).
- **In the hourly run:** after `sync`, with `continue-on-error` and a 10-minute limit. A failure never stops the daily work; the review then says the census is behind.

## Sending

- `notify/3` adds `weeklyReviewHourUtc` (8) and `weeklyCatchUpHours` (24). The review is due on the week-end day from that hour, once per week (state `lastWeekly`). A missed run is caught up for 24 hours; after that the review waits for the next week.
- If the review cannot be built, notify says why in the run log and still does the daily work.
- With `--archive`, the review is saved on the run that sends it.
- The message lists the week's dates in UTC (Monday to Sunday) and times in the configured time zone.

## Limits

- A small market: one wallet can change weekly figures a lot, and the review says so.
- The census covers Clanker tokens' pools created from block 67,800,000 only.
- Hourly moves use whole UTC hours; a move that spans two hours is split between them.
