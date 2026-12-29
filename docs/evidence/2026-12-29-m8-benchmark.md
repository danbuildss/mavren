# M8 evidence — second-pool strategy benchmark for KELD (2026-12-29)

Decision: D-027 · Method: `simulation/2`, `benchmark/1` (`docs/methodology/simulation.md`) · Data: the local
history to **block 76708904** (2026-12-29 08:15 UTC) · Output: `benchmark-keld-base-76708904.json` and `.md` in this
folder. Everything is **hypothetical**: real KELD trades re-run against a pool that never existed. Nothing was sent.

## In plain words

- **Holding KELD beat almost every liquidity strategy when KELD rose a lot.** From launch to block 76708904, KELD's price rose
  6.8 times (2.4 times from 22 December, 36% from 25 December). A pool position sells KELD as the price rises, so it ends with less KELD than simply holding. With 2 ETH
  or less, no strategy beat holding from launch; the best lost 9–20%.
- **A fixed position in a 1% pool did slightly better than holding when the price moved sideways.** From 25 December
  (KELD +36% to the end, with large swings both ways), a wide range in a 1% pool beat holding by 4–6% with 0.5–1 ETH, from fees, and by 8–9% if a
  router sent it part of real trades. That is a gain of 0.02–0.10 ETH.
- **Re-centring lost heavily.** Moving a narrow range after the price, at most once an hour, lost against holding
  in 213 of 216 cases (median −79% to −84%). KELD's price swings 9–13% an hour, so a range was left behind again and again, and each time the
  position had sold low or bought high.
- **More liquidity steadied the market.** A 1 ETH wide range in a 1% pool made the market 26–49% deeper (ETH
  needed to move the price 5%) and cut hourly swings by 3–14%, depending on the start. Price swings still came from the trades, not from
  a lack of a second pool.
- **The creator's tax goes up with arbitrage and down with routing.** Arbitrage through the taxed pool pays tax
  (+0.02 to +0.09 ETH for a 1 ETH full range). If routers send trades to the second pool, they skip the 1% tax there
  (−0.02 to −0.14 ETH).

## Setup

| Item | Value |
|---|---|
| Starts | launch (block 67823431); 2026-12-22 00:00 UTC (block 73533191); 2026-12-25 00:00 UTC (block 74828493) |
| Capital | 0.5, 1, 2, 5 ETH; half is spent on KELD on the launch pool (paying 1% tax and the price impact) |
| Strategies | 21: fees 0.05/0.3/1% × (fixed full, wide, narrow; re-centred by swapping or beside the price, wide or narrow) |
| Routing | a router may split 0%, 50% or 100% of each real trade, only when it gives a better price (research: `docs/research/2026-12-29-second-pool-routing.md`) |
| Gas | 0.00001 ETH per transaction; a 1 ETH re-run at 0.0001 |
| Runs | 843 (756 grid, 63 gas ×10, 24 references); 393 s on 4 threads |

**Baselines ("do nothing")** reproduce history exactly: 3,270 of 3,270 trades from launch, 1,842 of 1,842 from
22 December, 1,129 of 1,129 from 25 December. Average hourly swing: 9.39%, 13.13%, 13.37%. Average ETH to move the
price 5% (down / up): 0.126 / 0.120, 0.191 / 0.182, 0.201 / 0.191.

## Results

Best strategy against holding, for each start and amount:

| Start | ETH | Hold ends at | Best (no routing) | vs hold | Beat hold (of 21) | Best (router 50%) | vs hold |
|---|---|---|---|---|---|---|---|
| launch | 0.5 | 1.786169 | range-1%-full | -20.48% | 0 | range-1%-full | -17.11% |
| launch | 1 | 3.340517 | range-1%-full | -16.00% | 0 | range-1%-full | -12.74% |
| launch | 2 | 5.936112 | range-1%-full | -9.03% | 0 | range-1%-full | -5.85% |
| launch | 5 | 11.356393 | range-1%-full | 1.39% | 1 | range-1%-full | 4.53% |
| 2026-12-22 | 0.5 | 0.815237 | range-1%-full | -2.58% | 0 | range-1%-full | -0.25% |
| 2026-12-22 | 1 | 1.576299 | range-1%-full | -1.09% | 0 | range-1%-full | 1.17% |
| 2026-12-22 | 2 | 2.964307 | range-1%-full | 1.02% | 1 | range-1%-full | 3.26% |
| 2026-12-22 | 5 | 6.389954 | range-1%-narrow | 8.55% | 16 | range-1%-wide | 11.85% |
| 2026-12-25 | 0.5 | 0.573084 | range-1%-wide | 4.44% | 4 | range-1%-wide | 7.66% |
| 2026-12-25 | 1 | 1.122351 | range-1%-wide | 5.53% | 5 | range-1%-wide | 9.02% |
| 2026-12-25 | 2 | 2.159227 | range-1%-narrow | 6.40% | 9 | range-1%-wide | 9.83% |
| 2026-12-25 | 5 | 4.903011 | range-1%-narrow | 8.30% | 7 | range-1%-narrow | 10.54% |

By kind of strategy, over all 108 cases each (3 starts × 4 amounts × 3 routing shares × 3 fees):

| Kind | Beat hold | Median vs hold | Range |
|---|---|---|---|
| fixed full range | 47 | −0.36% | −26.1% to +5.3% |
| fixed wide range | 36 | −7.24% | −58.6% to +13.0% |
| fixed narrow range | 30 | −16.92% | −63.2% to +14.0% |
| re-centred by swapping, wide | 16 | −30.93% | −80.3% to +13.0% |
| re-centred by swapping, narrow | **0** | **−78.70%** | −98.2% to −23.7% |
| re-centred beside the price, wide | 24 | −10.32% | −76.0% to +13.0% |
| re-centred beside the price, narrow | 3 | −84.24% | −98.7% to +13.9% |

By fee: 1% beat holding in 77 of 252 cases (median −23.06%), 0.3% in 49 (−28.82%), 0.05% in 30 (−30.88%). A higher
fee earned more from each trade through the pool and made small arbitrages unprofitable.

## Read these with care

1. **Large positions flatter themselves.** Each run is valued at its own end price. A 5 ETH position is big enough to
   hold the end price up: among the 156 cases that beat holding, the end price was a median 2.5% (up to 23%) above the
   hold run's. That part is a paper gain; selling would lower the price again. Only **55 wins** had an end price within
   1% of the hold run's. 45 of them were from 25 December at 0.5–2 ETH, and all were fixed ranges except 4 (wide,
   re-centred beside the price, 1%). The 5 ETH results above are not reliable.
2. **Routing 50% and 100% are almost the same** (equal value in 6 of 252 pairs, and close in the rest). A best-price
   router rarely wants more than half of a trade in the second pool. These are upper bounds; the evidence from other
   Clanker tokens shows 0.44% routed, to pools with no real liquidity.
3. **Higher gas helped, slightly.** With gas ×10, results at 1 ETH changed by a median of +1.7 points (−1.2 to
   +7.2), because fewer small arbitrages paid. No result changed from a loss to a gain or the other way.
4. **Where the losses went.** The "price-move" column (vs hold, less fees, plus extra tax and gas) is what
   arbitrageurs and traders took from ranges priced behind the market. For a 1 ETH full range from launch it was
   −0.72 ETH against 0.19 ETH of fees.

## What would have to be true for a second pool to make sense

From these runs, a second KELD pool beats holding only if **all** of these hold:
- **The price moves sideways**, not in a strong trend. The wins came from 25 December, when KELD rose 36% overall
  but swung up and down; the losses came from launch, when it rose 6.8 times.
- **The fee is high (1%) and the range is fixed and wide or full.** Narrow ranges and re-centring lost in almost
  every case.
- **Routers send it part of real trades**, or the gain stays small (about 4–6% at 1 ETH, 0.02–0.06 ETH). No evidence
  yet shows that routers would.
- **The aim is market quality, not profit.** The clearest effect is a deeper, steadier market (at 1 ETH, +8% to +16% depth for a full
  range, up to +171% for a narrow one). The profit, where there is one, is small and depends on the path the price takes.
- **The creator accepts less tax** if routing happens, since routed trades skip the 1% tax.

None of this makes the past a forecast. It is evidence for D-008, not a decision.

## Checks

- **Exact replay:** "do nothing" equals history for every trade at all three starts (above).
- **simulation/1 unchanged:** the M7 checks at block 73800184 give identical figures on the final code: do-nothing
  1,800 of 1,800; hold 6.894714 ETH; full-range LP 4.132902 ETH, 846 arbitrage trades, fees 0.060658, vs hold
  −2.379598.
- **Deterministic:** the full grid was run twice (the second with one extra column); every other value was identical.
  A smaller grid gave byte-identical files with 1 and with 4 threads.
- **Tests:** 204 passed on 2026-12-29, then 207 with the CLI tests (`TESTING.md`).
