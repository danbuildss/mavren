# Evidence: KELD activity, traders, holders and cross-check, M3 part B (2026-12-21)

- **Commands:** `node dist/cli/index.js sync --db data/fresh.sqlite` (a full sync from an empty database), then `node dist/cli/index.js sync` and `node dist/cli/index.js metrics` (and `--json`) on the main database.
- **Environment:** Node 22.23.5, viem 2.58.14. Official RPC `mainnet.base.org`; history RPC `base-rpc.publicnode.com`; GeckoTerminal public API (cross-check only).
- **Report block:** 73519834 (2026-12-21 23:05:42 UTC). Raw output: [`metrics-keld-base-73519834.json`](metrics-keld-base-73519834.json).

## Full sync from empty

- 12,723 logs, 1,208 block timestamps, 1,428 trade senders and 70 holder code reads, in **8 min 12 s**. Status VERIFIED.
- GeckoTerminal answered HTTP 429 (rate limit) on that run. This was recorded as "unavailable" and the sync carried on. On the next run the snapshot was saved.

## Results (block 73519834, 11/11 checks passed, VERIFIED)

| | 24h | 7d | all time |
|---|---|---|---|
| Trades (buys / sells) | 49 (25 / 24) | 146 (86 / 60) | 1,428 (799 / 629) |
| Volume, gross ETH | 2.3372 | 8.8144 | 88.5077 |
| Volume, USD (Chainlink at each trade) | $3,488.69 | $13,050.90 | $127,846.51 |
| Distinct senders (tx.from) | 37 | 79 | 357 |
| Distinct wallets (token flow) | 24 | 51 | 371 |

- **Volatility:** 4.83% per hour over 7 days; 17.73% per day since launch (13 daily returns).
- **Markouts:** one hour after a trade, the median buy was 55.8% behind and the median sell 54.1% ahead. After 24 hours: buys −75.7%, sells +75.4%. Cause: 623 buys and 72 ETH (82% of all volume) happened in the first hour, while the price peaked near 0.000000041 ETH and fell back.
- **Holders:** 68 non-protocol holders (30 plain accounts, 16 EIP-7702 delegated, 22 contracts) plus the PoolManager and the hook (892 wei of dust).
  - Circulating supply: 403,370,253 KELD.
  - Top holder: 23.88% of circulating (`0x40b8…f9F`, a contract that trades through an ERC-4337 bundler).
  - Top 10: 76.50% of circulating (30.86% of supply).
- **Pool reserve:** 1.883728 ETH + 596,522,883 KELD (about $9,696). The PoolManager holds 596,629,746 KELD, 106,863 more than this pool's reserve (not attributed).
- **Holder facts:**
  - One buy in the first 60 seconds: 0.1 ETH for 34,327,227 KELD (3.43%), by a wallet that now holds none.
  - Six holders have 5% or more of circulating supply.
  - One holder with 8.86% received all of it by transfer from another top holder (`0x7cE6…5276` sent half its balance to `0x78D9…77d6`).
  - No same-block round trips.

## Cross-check with GeckoTerminal (fetched 1,057 s after the block)

| Item | Mavren | GeckoTerminal | Difference |
|---|---|---|---|
| Price, ETH (Mavren mid) | 0.000000007826583838 | 0.000000007902178698 | +0.97% |
| Price, ETH (Mavren last trade incl. tax) | 0.000000007823156911 | 0.000000007902178698 | +1.01% |
| ETH/USD | 1,479.77 (Chainlink) | 1,471.99 | −0.53% |
| Price, USD | 0.000011581519 | 0.000011631928 | +0.44% |
| Pool reserves, USD | 9,696.12 | 9,797.30 | +1.04% |
| Volume 24h, USD | 3,488.69 | 3,466.71 | −0.63% |
| Trades / buys / sells 24h | 49 / 25 / 24 | 49 / 25 / 24 | identical |
| Unique traders 24h | 37 senders (24 wallets) | 37 | identical to senders |

The reasons for each difference are in `docs/methodology/market-metrics.md` (Part B, cross-check).

## Independent checks

- Trade counts and 24h volume agree with GeckoTerminal. Unique senders equal GeckoTerminal's unique traders.
- Every transaction sender's block hash equals its swap log's.
- Holder code kinds were read at the synced block; the top-10 balances match `balanceOf` (M2 check).
- The markout and volatility formulas are unit-tested on hand-worked examples (`tests/unit/flow.test.ts`).
- The first-hour concentration of trading was checked directly from the stored trades.

## Result

PASS. Limitations:
- Contracts include smart-contract wallets.
- The wallet-by-token-flow rule picks one address per transaction.
- KELD held by the PoolManager beyond this pool's reserve is not attributed.
- GeckoTerminal's methods are undocumented, so the reasons given for differences are inferred from the data, not confirmed by them.
