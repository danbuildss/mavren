# Simulation methodology — `simulation/1`

Status: APPROVED scope (D-025, 2026-12-22). Code: `src/sim/`. Command: `mavren simulate`.

## Purpose

Answer "what would have happened if…?" questions about a market with real history and exact maths, so that a liquidity strategy can be judged on evidence before anyone runs it with real money. The simulation is **hypothetical and offline**: it reads the local database only, sends nothing, signs nothing and holds no key. It is evidence for D-008 (where Mavren may make markets), not a decision.

## What it does

1. **Starting point.** The launch pool's state (price, tick, liquidity) at `--from` (default: the launch block), rebuilt from stored history (`pm:Swap`, `pm:ModifyLiquidity`). The launch pool must not change liquidity inside the window; if it does, the run is refused.
2. **Strategy start.** The strategy acts once, before the first real trade in the window. It may buy KELD on the launch pool (paying the 1% Clanker tax and the price impact), or be given KELD at the launch pool's price (`inventory: provided`), and may open and fund a hypothetical second pool.
3. **Replay.** Every real swap in the window, in block and log order, is re-run through the simulated launch pool with **the same amount in** (D-025 assumption 3; every stored KELD swap so far is exact-input). If earlier simulated activity moved the price, the trade gets a different amount out, and that difference carries through to every later trade.
4. **Arbitrage.** After every trade, and after every strategy action, an arbitrageur aligns the two pools if the best single round trip earns more than one transaction's gas (D-025 assumption 1: arbitrageurs are the only users of the second pool). The size is found exactly: profit is concave in size, so a doubling search then a ternary search on whole wei finds the maximum. Repeated at most 10 times per step.
5. **Ledger.** The strategy's ETH, KELD, tax paid, gas paid, transactions and fees collected, all as exact integers.

## Maths

- **Swaps:** the same exact integer Uniswap V4 maths (`src/protocols/uniswap-v4/`) that reproduces every historical KELD swap (M3). In M7 it also reports each step's LP fee, the active liquidity and the tick; existing results are unchanged.
- **Fees in the second pool:** as Uniswap does: for each swap step, `growth = floor(fee × 2^128 / L)`, and each position active at that tick earns `floor(growth × L_position / 2^128)`. Fees are paid in the input currency.
- **Adding liquidity:** the largest liquidity the amounts allow at the current price (Uniswap's `getLiquidityForAmounts`), with the amounts taken rounded up. Removing rounds down, so add-then-remove with no trades returns at most 1 unit less of each currency.
- **Clanker tax:** `floor(gross × rate / scale)`. Buys: tax on the ETH paid before the swap. Sells: tax on the ETH out after the swap. Same formula as M4.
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

Every run is repeated with **gas × 10** (D-025 assumption 2), to show whether a result depends on gas.

## Settings (`config/simulation.json`)

| Setting | Value | Why |
|---|---|---|
| `capitalEth` | 1 | A round size; results scale non-linearly with size because of price impact |
| `inventory` | `buy` | The honest default: KELD has to be bought, paying tax and impact |
| `gasPerTransactionEth` | 0.00001 | ≈2.4× the median all-in cost (L2 + L1 fee) of 12 recent KELD swaps on Base, measured 2026-12-22 from receipts: median 0.0000042 ETH, highest 0.0000258 ETH |
| `secondPool` | 0.3%, tick spacing 60 | Uniswap's standard tier for volatile pairs; used only by strategies that open a second pool |

## Requirements and how they are checked

| Requirement | Test |
|---|---|
| With "do nothing", the replay equals history to the wei | `simulation.test.ts`: every swap's state equals the stored event; tax equal; end price equal. Live: 1,852 of 1,852 at block 73825032 |
| Same inputs → byte-identical output | Test on the fixture; live: two `--json` runs compared with `cmp` |
| Fee attribution as Uniswap | Two positions at 1:3 liquidity, checked against the formula; out-of-range position earns nothing |
| Arbitrage | Inside the cost band (1% gap < 1% tax + 0.3% fee) nothing happens; a 10% gap is closed to inside the band, and the profit and tax equal a hand re-run of the same two swaps; nothing when profit < gas |
| Strategies cannot overspend | A strategy that spends more than its capital is refused |

## Limits (read before using a result)

1. **Only arbitrageurs use the second pool.** Real traders keep their history on the launch pool. In reality aggregators would route some flow to a cheaper pool, which would earn it more fees and reduce the launch pool's tax. M8 will test routing.
2. **Same amount in.** A real trader facing a different price might have traded a different amount, or not at all.
3. **Gas is fixed.** Real gas varies; the ×10 run shows the sensitivity.
4. **One arbitrageur, no competition or MEV.** Arbitrage is perfect and immediate after each trade; in reality it is slightly late and competitive.
5. **No new liquidity on the launch pool** inside the window (refused if present).
6. **History only.** A simulation of the past is not a forecast.

## Version history

- `simulation/1` (2026-12-22, D-025): first version.
