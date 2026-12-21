# Methodology: market metrics (`market-metrics/1`)

**Purpose:** what it costs to trade the market right now, and how much quote currency (ETH) the pool can pay out, calculated from the pool's own state with Uniswap's exact integer math, not estimated.

**Implementation:** `src/protocols/uniswap-v4/math.ts` (ported Uniswap math), `src/protocols/uniswap-v4/swap.ts` (swap simulation), `src/metrics/pool.ts` (pool model, tax, depth, ceiling, replay), `src/metrics/usd.ts` (dollar values), `src/metrics/market.ts` (report and checks).
**Command:** `mavren metrics` (offline, from the database `mavren sync` builds). Options: `--to <block>`, `--sizes 0.01,0.05,...`, `--json`.
**Version:** `market-metrics/1` (in every output). Part A: price, depth, impact, ceiling, dollar values. Part B: volume, traders, volatility, markouts, holders, holder facts, the GeckoTerminal cross-check (see the end of this file). Part B code: `src/metrics/flow.ts`, `src/indexer/enrich.ts`, `src/crosscheck/geckoterminal.ts`.

## Inputs

All from the local database (`trade-history/1`), plus checks made by the last `sync`:

- **Liquidity layout:** every `ModifyLiquidity` event of the pool. Each one adds `liquidityDelta` at its lower tick and removes it at its upper tick.
- **Pool state** (price, tick, liquidity) at the report block: the state after the last stored `Swap` event at or before it, or the launch state from the `Initialize` event if there was no swap yet.
- **Tax rates:** the Clanker hook's buy and sell tax from the verified passport (`tax.raw`, rate over 10^8). M2 showed that every KELD trade paid `floor(gross × rate / 10^8)`, with the tax taken from the ETH side: added on top for buys, deducted from the pool's payout for sells.
- **ETH/USD:** Chainlink `AnswerUpdated` events from the aggregator behind the configured feed proxy (D-017). See "Dollar values".
- **Block timestamps:** read from the chain for every block with a swap, transfer or liquidity change, with the block hash checked against the logs. Base blocks are not a fixed 2 seconds apart; at KELD's launch they were about 0.2 seconds apart and varied, so timestamps are never computed from block numbers.

## The pool model and its proof

`simulateSwap` moves the price through the liquidity layout the same way the pool does: in steps up to the next initialised tick (searching one 256-tick bitmap word at a time, as Uniswap does), using the ported `SwapMath.computeSwapStep` for each step, and adding or removing liquidity when it crosses a tick. Hooks are not modelled; the tax is applied around the pool swap.

**Proof by replay (check `pool-replay-exact`):** every stored swap is simulated from the state before it. The simulation must reproduce the swap's two amounts, the resulting price, the tick and the liquidity exactly, to the wei. A swap event doesn't say whether it was "exact input" or "exact output", so both are tried. On KELD to block 73,508,227: **1,428 of 1,428 swaps reproduced exactly**, all as exact input. If any swap fails, the status is FAILED and no metric should be trusted.

**Other checks:** the model's state equals the pool's state read from Uniswap's StateView contract at the synced block (`pool-state-matches-chain`). Liquidity has not changed since launch (`liquidity-unchanged`), because the model uses one layout for the whole history; M3 doesn't support pools whose liquidity changes. Every trade block has a verified timestamp (`trade-timestamps`).

## Price and valuation

- **Mid price:** from `sqrtPriceX96`. The price of currency0 in currency1 is `sqrtPriceX96² / 2^192`. For KELD (ETH is currency0), ETH per KELD = `2^192 / sqrtPriceX96²`, adjusted for decimals (both 18). The ratio stays exact; it is only rounded when printed.
- **FDV:** total supply × mid price. This is the fully diluted value at the pool price, not a market capitalisation: it ignores tokens no one can sell.

## Depth

How much ETH moves the price by +2/5/10% (buys) or −2/5/10% (sells).

- The target price comes from the exact integer square root: for KELD the token price goes as `1/sqrtP²`, so a price ×(1+x) means `sqrtP_target = isqrt(sqrtP² × 100 / (100+x))`.
- The pool is simulated swapping up to that price limit.
- **Buys:** `quoteNet` is the ETH that reaches the pool. `quoteGross` is the smallest amount a buyer pays so that, after the 1% tax, `quoteNet` remains (`grossForNet`).
- **Sells:** `quoteGross` is what the pool pays out. The seller receives `quoteNet = quoteGross − floor(quoteGross/100)`.
- `reachable` is false if the liquidity runs out before the target price.

## Price impact

For each size (default 0.01, 0.05, 0.1, 0.5 and 1 ETH):

- **Buy:** pay `size` ETH including tax. `impactPercent = (size / tokens) / mid − 1`, so it includes the 1% tax. `poolImpactPercent` uses the ETH that reached the pool, so it is the pool's slippage alone.
- **Sell:** sell the number of tokens worth `size` at the mid price. `impactPercent = 1 − received / (tokens × mid)` uses what the seller receives after tax. `poolImpactPercent` uses the pool's payout before tax.
- **priceMovePercent** is how far the mid price moves after the trade. For a single-range pool it is about twice the pool impact for small trades.

## Sell ceiling

The most ETH that all sellers together could take out of the pool: sell until the price limit, through every liquidity range. Both before tax (what the pool pays) and after tax (what sellers would receive) are reported, plus the tokens it would take.

**Check `sell-ceiling-matches-flows`:** for a pool whose liquidity never changed, the ceiling must equal the net ETH that swaps have paid into the pool, less Uniswap's rounding. Uniswap rounds every swap in the pool's favour, by at most about 1 wei per amount, so the allowed remainder is 0 to 2 wei per swap. On KELD: inflow 1.883728284468656828 ETH, ceiling 1.883728284468656518 ETH, remainder 310 wei over 1,428 swaps. The tokens it takes (403,477,116.970201 KELD) equal the net KELD bought out of the pool since launch. The ceiling is "everyone who bought sells back", which is what it should be.

## Dollar values (D-017)

- **Feed:** Chainlink ETH/USD on Base, proxy `0x71041dddad3595F9CEd3DcCFBe3D1F4b0a16Bb70`, from Chainlink's official feed directory (`reference-data-directory.vercel.app/feeds-ethereum-mainnet-base-1.json`). At sync time Mavren reads the proxy's `aggregator()`, `decimals()` and `description()`. The description must be "ETH / USD", or the sync fails. On KELD: aggregator `0x05c84a58FE042275b37db038bAAcD15F410c7bB0`, 8 decimals, the same at launch and at the target.
- **History:** every `AnswerUpdated` event of that aggregator from 10,000 blocks before launch, so a price is in force at launch.
- **Price at a block:** the last update at or before the block (by block, then log index).
- **Freshness:** the age is the report block's timestamp minus the update's `updatedAt`. Fresh means age ≤ the feed's documented heartbeat (1,200 s, in the market config). Unknown age counts as not fresh.
- **Check `usd-feed-consistent`:** at the synced block, the feed's `latestRoundData` equals the last stored update, and the aggregator, description and decimals are as expected.
- **Status:** if the only failing check is `usd-price-fresh`, the status is **DEGRADED**. ETH figures stand and dollar figures should not be relied on. Any other failure is FAILED.
- **Conversion:** `usd = eth_wei × answer / 10^(18 + decimals)`, rounded to cents only for display.

## Worked example (KELD, block 73,508,227, 2026-12-21 22:27:01 UTC)

From `mavren metrics --json`:

- **Pool state:** `sqrtPriceX96` = 895557474358912698430735190549562, tick 186,666, liquidity 52773175673615602515063 (equal to StateView onchain).
- **Mid price:** `2^192 / sqrtPriceX96²` = **0.000000007826583838 ETH per KELD** (127,769,665.63 KELD per ETH).
- **ETH/USD:** answer 148368190000 with 8 decimals = **$1,483.6819**, updated 55 s before the block (fresh), so KELD = 0.000000007826583838 × 1,483.6819 = **$0.000011612161**. FDV = 10^9 × mid = 7.8266 ETH = $11,612.16.
- **Buying with 0.01 ETH:**
  - Tax = floor(0.01 ETH / 100) = 0.0001 ETH, so 0.0099 ETH reaches the pool.
  - The simulation returns 1,262,243.118232 KELD.
  - Effective price 0.01 / 1,262,243.118232 = 0.0000000079224 ETH. Divided by the mid price, that is 1.012243, so the impact is **1.2243%** with tax.
  - Without tax: 0.0099 / 1,262,243.118232 ÷ mid = 1.002120, so **0.2120%** pool impact.
- **+2% depth:**
  - 0.046456232324768976 ETH must reach the pool.
  - The buyer pays 0.046925487196736339 ETH (≈ $69.62), of which 0.000469254871967363 is tax.

**Independent cross-check:** GeckoTerminal showed KELD at $0.00001163193 a few minutes later, which is 0.17% from Mavren's figure, within the spread of ETH/USD sources. GeckoTerminal is used only as a cross-check, never as an input (D-018). Part B adds this comparison to the report.

**Hand-checkable example (test `pool model on a hand-checkable pool`):**
- A pool with one full-range position of liquidity L = 10^18 at price 1.
- For constant liquidity, the ETH needed to raise the token price by 4% is `L × (√1.04 − 1)` = 0.0198039027 ETH. The model matches this to within 2 wei.
- With 1% tax on top, the buyer pays the smallest gross with `gross − floor(gross/100) ≥ net`.

## Known limits

- Pools whose liquidity changes after launch are not supported (the check fails closed).
- Hooks other than Clanker V5's static tax are not modelled.
- Depth and impact are for one trade against the current state. They are not a forecast of how the price will behave.
- The ceiling assumes nothing else changes (no new liquidity, no fee claims that touch the pool).

---

# Part B: activity, traders, holders

## Extra inputs (read by `sync`)

- **Transaction senders:** `getTransaction` for every trade transaction, from the history provider. The transaction's block number and hash must equal the swap log's, or the sync stops. Stored in table `txs`.
- **Account code at the synced block:** `getCode` for every holder, from the official RPC. Each holder is classified:
  - `account`: no code
  - `delegated`: EIP-7702, code `0xef0100` + 20-byte address
  - `contract`: any other code. This includes smart-contract wallets, which Mavren cannot tell apart from other contracts.

  Stored in table `accounts`. Re-read on every sync.
- **GeckoTerminal snapshot:** one request to `api.geckoterminal.com/api/v2/networks/base/pools/<pool id>` after each sync, stored with its fetch time. It is a cross-check only (D-018) and never enters a metric. A failure (such as HTTP 429, seen once in testing) is recorded, not fatal. Set `MAVREN_CROSSCHECK=off` to skip it.

## Volume windows

- **Windows:** 24h, 7d, 30d and all time, ending at the report block's timestamp. A trade counts if its block timestamp is strictly later than the window start.
- **Volume:** gross ETH (what buyers paid, and what the pool paid sellers, tax included). Net and tax are also reported.
- **USD volume:** each trade's gross ETH × the Chainlink ETH/USD answer in force at that trade's block, summed exactly. It is not today's ETH price applied to the total.

## Traders: two counts, both reported

- **Senders:** distinct `tx.from`. This is what GeckoTerminal calls unique traders; the two counts were identical, 37 in 24h. It overcounts one operator who sends from many addresses, and undercounts smart wallets whose transactions a bundler sends.
- **Wallets by token flow:** for each trade transaction, the address whose token balance changed most, excluding the PoolManager, the hook, the token contract and every router that executed a trade. This is whose tokens actually moved.
  - Example from KELD: contract `0x87E4…3110` received or sold tokens in trades sent by at least eight different addresses in one day.
  - Example: smart wallet `0x40b8…`, the largest holder, trades through a bundler.

  In the 24h to block 73,519,834 there were 37 senders but 24 wallets.

## Volatility

- **Price series:** the mid price after each swap. The log price is ln(ETH per token) = −2·ln(sqrtPriceX96 / 2^96) for a token that is currency1.
- **Buckets:** hourly and daily buckets ending at the report time. The close is the last price in the bucket; an empty bucket carries the previous close forward, so its return is 0 (the count of such buckets is reported).
- **Result:** the sample standard deviation of log returns, per bucket, as a percentage. It is also annualised for 24/7 trading (×√8760 hourly, ×√365 daily).
- **Precision:** computed in float64. It is a statistic, not an amount, and is reported to 4 decimals.

## Markouts ("toxic flow")

- **Own price:** the price the trader actually got, tax included: buys pay gross ETH ÷ tokens; sells receive net ETH ÷ tokens.
- **Later price:** the pool's mid price after the last swap at or before t + h, for h = 5 minutes, 1 hour and 24 hours. A trade is skipped if t + h is after the report time.
- **Markout:**
  - buy: (mid(t+h) − own price) / own price
  - sell: (own price − mid(t+h)) / own price

  Positive means the trader was ahead and the pool, the other side of every trade, was behind. A sell's markout is at most +100%.
- **Reported:** the ETH-weighted mean, the median and the share of positive trades, for buys, for sells and for all.

**KELD reading:**
- 623 buys and 72 ETH of volume (82% of all-time volume) happened in the first hour, while the price peaked and then fell.
- So the median buy was 55.8% behind one hour later, and the median sell 54.1% ahead.

This describes what happened. It is not a verdict on any trader.

## Holders and concentration

- **Balances:** from every `Transfer` event (M2), at the report block.
- **Protocol addresses** (from the verified plan): the Uniswap V4 PoolManager, the Clanker hook, the fee escrow, the token itself, and the zero and dead addresses. They hold tokens for the protocol, not for a person, so they are listed separately.
- **Circulating** = total supply − protocol-held tokens.
- **Concentration:** top 1 and top 10 holders as a share of circulating supply and of total supply.
- **Shared PoolManager:** it holds KELD for every V4 pool containing KELD, not only this one. Mavren shows this pool's modelled reserve next to the PoolManager's balance and requires the balance to be at least the reserve (check `reserves-within-poolmanager`). On KELD the PoolManager holds about 106,863 KELD more than this pool's reserve. Whose they are is not attributed.

## Holder facts (facts only)

- **Launch window:** buys within 60 seconds of the launch block's timestamp, the wallets behind them (by token flow), what they bought, and what they hold now.
- **Large holders:** non-protocol holders with 5% or more of circulating supply.
- **Received by transfer:** holders with 1% or more of circulating supply whose tokens arrived mostly (over half) in transactions with no trade. The main sender is shown.
- **Same-block round trips:** wallets that bought and sold in the same block.

These are observations from public data, with addresses shown in full so anyone can check them. They are not accusations, and Mavren does not label wallets.

## GeckoTerminal cross-check (D-018)

Shown side by side, never used. Known reasons for differences, observed on KELD:

| Item | Observed difference | Reason |
|---|---|---|
| Price in ETH | GeckoTerminal ~1% higher than the mid price | Its price matched the last trade's price within about 1%, consistent with it using a trade price that includes the 1% tax; Mavren reports the pool's mid price |
| ETH/USD | up to ~1% | GeckoTerminal does not publish its ETH/USD source; Mavren uses Chainlink |
| Price in USD | under 0.5% | The two effects above partly cancel |
| Reserves in USD | ~1% | Mavren values this pool's own reserve at the mid price and Chainlink ETH/USD |
| 24h volume, trades, buys, sells | volume within 0.63%; counts identical at block 73,519,834 | Windows end at different moments (the block vs the fetch time, reported in seconds) |
| Unique traders | identical to Mavren's sender count | Both count `tx.from`; Mavren's wallet count is lower for the reasons above |
