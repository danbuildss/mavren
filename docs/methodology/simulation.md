# Simulation methodology — `simulation/2`

Status: APPROVED scope (D-025, 2026-12-22; M8 additions D-027, 2026-12-29). Code: `src/sim/`. Commands: `mavren simulate`, `mavren benchmark`.

## Purpose

Answer "what would have happened if…?" questions about a market with real history and exact maths, so that a liquidity strategy can be judged on evidence before anyone runs it with real money. The simulation is **hypothetical and offline**: it reads the local database only, sends nothing, signs nothing and holds no key. It is evidence for D-008 (where Mavren may make markets), not a decision.

## What it does

1. **Starting point.** The launch pool's state (price, tick, liquidity) at `--from` (default: the launch block), rebuilt from stored history (`pm:Swap`, `pm:ModifyLiquidity`). The launch pool must not change liquidity inside the window; if it does, the run is refused.
2. **Strategy start.** The strategy acts once, before the first real trade in the window. It may buy KELD on the launch pool (paying the 1% Clanker tax and the price impact), or be given KELD at the launch pool's price (`inventory: provided`), and may open and fund a hypothetical second pool.
3. **Replay.** Every real swap in the window, in block and log order, is re-run through the simulated launch pool with **the same amount in** (D-025 assumption 3; every stored KELD swap so far is exact-input). If earlier simulated activity moved the price, the trade gets a different amount out, and that difference carries through to every later trade.
4. **Routing (simulation/2, optional).** With `routingSharePips` > 0, before a real trade is re-run, a best-price router may send up to that share of it to the second pool (`bestSplit`): of the trade's amount in (gross ETH for a buy, KELD for a sell), the part sent to the second pool is the one that gives the trader the most out, found by a ternary search (output is concave in the split) that stops at 1/10,000 of the cap. If no split beats the launch pool alone, the trade runs exactly as in simulation/1. A split never sends more than the second pool's liquidity can take (`capacityIn`). With a share of 0, results are identical to simulation/1.
5. **Arbitrage.** After every trade, and after every strategy action, an arbitrageur aligns the two pools if the best single round trip earns more than one transaction's gas (D-025 assumption 1: arbitrageurs are the only users of the second pool). The size is found exactly: profit is concave in size, so a doubling search then a ternary search on whole wei finds the maximum. Repeated at most 10 times per step.
6. **Ledger.** The strategy's ETH, KELD, tax paid, gas paid, transactions and fees collected, all as exact integers.

## Maths

- **Swaps:** the same exact integer Uniswap V4 maths (`src/protocols/uniswap-v4/`) that reproduces every historical KELD swap (M3). In M7 it also reports each step's LP fee, the active liquidity and the tick; existing results are unchanged.
- **Fees in the second pool:** as Uniswap does: for each swap step, `growth = floor(fee × 2^128 / L)`, and each position active at that tick earns `floor(growth × L_position / 2^128)`. Fees are paid in the input currency.
- **Adding liquidity:** the largest liquidity the amounts allow at the current price (Uniswap's `getLiquidityForAmounts`), with the amounts taken rounded up. Removing rounds down, so add-then-remove with no trades returns at most 1 unit less of each currency.
- **Clanker tax:** `floor(gross × rate / scale)`. Buys: tax on the ETH paid before the swap. Sells: tax on the ETH out after the swap. Same formula as M4.
- **Arbitrage shortcut (simulation/2):** a round trip can pay only if its marginal rate at zero size, at the two mid prices, after the tax and the second pool's fee, exceeds 1 (`roundTripCanPay`). When it does not, the search is skipped; a test shows the result is the same with and without the shortcut. A trade never sends a pool more than its liquidity can take.
- **Prices and values:** ETH per KELD at the launch pool's mid price (`sqrtPriceX96² / 2^192`, adjusted for which currency is the token), in whole wei. USD uses the last stored Chainlink answer. No floating-point number enters any figure.

## Outputs

For the chosen strategy and each reference (`do-nothing`, `hold`), at the configured gas:

| Field | Meaning |
|---|---|
| `result.valueEth` | ETH + KELD (at the end mid price) + open positions and their fees |
| `result.vsCapitalEth` | value − starting capital |
| `result.vsHoldEth` | value − the inventory held unchanged (captured before any liquidity was added) |
| `costs` | tax paid, gas paid, transactions |
| `secondPool` | fees, value of positions, deposit valued at the end, and the price-move effect (positions − deposit, often called impermanent loss) |
| `arbitrage` | count, volume, arbitrageur profit after gas, tax generated |
| `tax` | tax on real trades as it happened and as re-run, from arbitrage and from the strategy; the total; the creator's observed share (hook events) of the change |
| `depth5` | ETH needed to move each pool's price 5% down and up |
| `tradesEqualToHistory` | real trades whose re-run state equals history exactly |
| `snapshots` | daily price, strategy value and hold value |
| `market` (simulation/2) | at each hour boundary: hourly price swing (standard deviation of hourly log returns, %, a float64 statistic) and the average ETH needed to move the price 5% down and up, launch pool and second pool together |
| `routing` (simulation/2) | the routing share, real trades split, ETH sent to the second pool |

Every run is repeated with **gas × 10** (D-025 assumption 2), to show whether a result depends on gas.

## Strategies (simulation/2, D-027)

| Id | What it does |
|---|---|
| `do-nothing` | Nothing. The market as it really was |
| `hold` | Buys KELD with half the capital and keeps it |
| `range-<fee>-<width>` | Buys half in KELD on the launch pool, opens a second pool at the launch price and puts everything but a gas reserve (500 transactions) into one range around the price. Never touches it again |
| `recentre-swap-<fee>-<width>` | As `range`, but when the market price (the launch pool's) has left the range and at least an hour has passed since the last move: takes the position out, swaps on the launch pool back to equal values (paying the 1% tax and the price impact) and puts it in again around the price |
| `recentre-side-<fee>-<width>` | As `recentre-swap`, but without swapping: puts the ETH in a range on one side of the price and the KELD on the other, so liquidity again surrounds the price. No tax, more transactions |

Fees: `0.05%` (tick spacing 10), `0.3%` (60), `1%` (200). Widths: `full`; `wide` (±6,932 ticks, about ×2 or ÷2 in price); `narrow` (±1,823 ticks, about ±20%). Re-centring needs `wide` or `narrow`. That makes 21 range strategies; `mavren simulate --strategy list` prints them.

Every action pays one transaction's gas. A second pool that holds no liquidity takes the launch pool's price before liquidity is added (`setPriceIfEmpty`): any trade could move an empty pool's price for free.

The rebalancing swap in `recentre-swap` trades against the taxed launch pool only to restore the position's balance, never to make volume or to move the price (D-027 out of scope); its tax is counted as a cost.

## Benchmark (`mavren benchmark`, `benchmark/1`, `config/benchmark.json`)

Every range strategy × start × capital × routing share, each compared with `hold` from the same start with the same capital, plus `do-nothing` as the market baseline and, at 1 ETH with no routing, a gas × 10 re-run. Starts: launch, 2026-12-22 00:00 UTC and 2026-12-25 00:00 UTC (the last stored block at or before that time). Capitals: 0.5, 1, 2, 5 ETH. Routing shares: 0, 50 and 100% (`docs/research/2026-12-29-second-pool-routing.md`).

| Column | Meaning |
|---|---|
| `vsHoldEth`, `vsHoldPercent` | end value − `hold`'s end value |
| `feesValueEth` | fees earned in the second pool, collected or not, at the end price |
| `priceMoveLossEth` | vs hold − fees + the extra tax and gas over `hold`: what price moves took from the ranges (arbitrage and trades against stale liquidity), re-centring included |
| `depthChangePercent` | average ETH to move the price 5% (down + up) against `do-nothing` |
| `swingChangePercent` | hourly price swing against `do-nothing` |
| `creatorTaxChangeEth` | change in the creator's tax against history (routing diverts tax; arbitrage adds some) |

Output: `data/benchmarks/<market>/benchmark-<block>.json` and `.md`. `--jobs n` runs units (start × capital) on n threads; the output is byte-identical for any n.

## Settings (`config/simulation.json`)

| Setting | Value | Why |
|---|---|---|
| `capitalEth` | 1 | A round size; results scale non-linearly with size because of price impact |
| `inventory` | `buy` | The honest default: KELD has to be bought, paying tax and impact |
| `gasPerTransactionEth` | 0.00001 | ≈2.4× the median all-in cost (L2 + L1 fee) of 12 recent KELD swaps on Base, measured 2026-12-22 from receipts: median 0.0000042 ETH, highest 0.0000258 ETH |
| `secondPool` | 0.3%, tick spacing 60 | Uniswap's standard tier for volatile pairs; used by custom strategies that open a second pool (range strategies bring their own tier) |
| `routingSharePercent` | absent (0) | simulation/2 routing share for `simulate`; the benchmark sets its own |

## Requirements and how they are checked

| Requirement | Test |
|---|---|
| With "do nothing", the replay equals history to the wei | `simulation.test.ts`: every swap's state equals the stored event; tax equal; end price equal. Live: 1,852 of 1,852 at block 73825032 |
| Same inputs → byte-identical output | Test on the fixture; live: two `--json` runs compared with `cmp` |
| Fee attribution as Uniswap | Two positions at 1:3 liquidity, checked against the formula; out-of-range position earns nothing |
| Arbitrage | Inside the cost band (1% gap < 1% tax + 0.3% fee) nothing happens; a 10% gap is closed to inside the band, and the profit and tax equal a hand re-run of the same two swaps; nothing when profit < gas |
| Strategies cannot overspend | A strategy that spends more than its capital is refused |
| Routing at 0 = simulation/1 | `benchmark.test.ts`: byte-identical result with and without a routing share of 0; live: the M7 checks at block 73800184 give identical figures |
| `bestSplit` | Brute force over 401 splits never beats it by more than 1 part in a million; it changes no pool; it never exceeds the pool's capacity |
| Arbitrage shortcut | Same result with and without it, at 15 price gaps either side of the band |
| Re-centring at most hourly | Every move of both re-centring kinds is ≥ 3,600 s after the previous one |
| Benchmark determinism | Units run in any order merge to the same bytes; 1 and 4 threads give identical files (live) |

## Limits (read before using a result)

1. **Routing is an assumption.** With a share of 0, only arbitrageurs use the second pool. Other Clanker tokens' second pools got 0.44% of trading, but none held real liquidity, so there is no evidence for a funded pool; 50% and 100% are upper bounds for a perfect best-price router.
2. **Same amount in.** A real trader facing a different price might have traded a different amount, or not at all.
3. **Gas is fixed.** Real gas varies; the ×10 run shows the sensitivity.
4. **One arbitrageur, no competition or MEV.** Arbitrage is perfect and immediate after each trade; in reality it is slightly late and competitive.
5. **No new liquidity on the launch pool** inside the window (refused if present).
6. **History only.** A simulation of the past is not a forecast.

## Version history

- `simulation/1` (2026-12-22, D-025): first version.
- `simulation/2` (2026-12-29, D-027): routing share and `bestSplit`; exact arbitrage shortcut; trades capped at a pool's capacity; empty pools take the market price; hourly market measures; range and re-centring strategies; the benchmark. With routing 0 and the M7 strategies, results are unchanged.
