# Market read and wallet stories — `market-read/1`

Added 2026-12-22 (D-022). Code: `src/report/wallets.ts`; wording: `src/notify/messages.ts`.
Every figure is computed from stored chain data (Transfers, trades, block timestamps). No LLM is involved, and nothing is estimated.

## Wallet story (for every wallet in a holder-change item)

- **Bought:** tokens the wallet received in a transaction that holds a pool **buy**, and the ETH paid. The ETH is the trade's gross amount, tax included. It is prorated if the wallet received only part of the trade's tokens (for example, through a router).
- **Sold:** tokens the wallet sent in a transaction that holds a pool **sell**, and the ETH received. The ETH is the trade's net amount, after tax, prorated the same way.
- **Transferred in or out:** every other movement, with the largest source and destination named.
- **Multiple:** ETH received ÷ (tokens sold × average buy price). Two decimals. None if the wallet never bought or never sold.
- **Sold out:** the wallet has sold, and its balance is now zero.
- **Money back:** ETH received ≥ ETH paid.
- **First seen:** the timestamp of the first block in which the wallet received the token.

## Market read (24 hours before the report time)

- **Buys and sells:** gross ETH of buys and net ETH of sells. The trader is the non-protocol address with a net token gain (buy) or loss (sell) in the transaction. If there are several, the lowest address is used.
- **New wallets:** first seen less than 48 hours before the report time. The **new-buyer share** is their part of the buy ETH.
- **Profit-takers:** 24h sellers whose multiple is at least 1.5. **Exits:** 24h sellers who now hold nothing.
- **Top 10 new:** how many of the 10 largest non-protocol holders are new wallets.
- **Busiest hour:** the 24 hours are split into hour windows that start at the report time minus 24h. For each window, take the price before the window and after each trade in it. The busiest hour has the widest range (highest ÷ lowest − 1). Exact integer maths on `sqrtPriceX96`.

### Phase (first rule that applies)

| Rule | Phase |
|---|---|
| no 24h comparison yet | too early to tell |
| price up ≥ 20% | momentum (said to be driven by new wallets if their share of buying is ≥ 50%) |
| price down ≥ 20% | sell-off |
| price moved < 5% and volume < 1.5× the day before | quiet |
| buy ETH > 1.2 × sell ETH | accumulation |
| sell ETH > 1.2 × buy ETH | profit-taking (price not down) or distribution (price down) |
| otherwise | balanced |

### What to watch (at most three, in this order)

1. At least 3 of the top 10 holders are new.
2. The price is up ≥ 20% (watch yesterday's level), or down ≥ 20% (watch whether the selling slows).
3. The top 10 own ≥ 50%.
4. Creator fees are waiting to be claimed.

These rules describe what happened. They are not forecasts or advice. The thresholds are first guesses, to be reviewed at the week review (2026-12-29).
