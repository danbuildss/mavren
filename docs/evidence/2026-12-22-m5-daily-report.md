# Evidence: KELD daily market-health report, M5 (2026-12-22)

- **Commands:** `node dist/cli/index.js sync`, then `node dist/cli/index.js report` (and the same with `--at 2026-12-22T00:07:21Z` to reproduce).
- **Environment:** Node 22.23.5. Official RPC `mainnet.base.org`; history RPC `base-rpc.publicnode.com`; GeckoTerminal public API (cross-check only).
- **Output:** [`report-keld-base-2026-12-22.md`](report-keld-base-2026-12-22.md) and [`report-keld-base-2026-12-22.json`](report-keld-base-2026-12-22.json).

## Result: VERIFIED, 24/24 checks

- **Report block:** 73,533,191, 17 minutes old at the report time.
- **Compared block (24h earlier):** 73,101,824.
- **Main figures:**
  - Price 0.000000007827 ETH ($0.00001162), up 42.7% in 24h.
  - 24h volume 2.0533 ETH ($3,053) in 40 trades by 22 wallets.
  - Unclaimed creator tax 0.0505 ETH ($74.92).
- **Notable:**
  - The price rise.
  - Two wallets that held nothing 24 hours earlier: `0x40b8…f9F`, now 96,325,446 tokens (9.63% of supply), and `0x7DeE…0a83`, now 11,144,280 tokens (1.11%).
- **Runtime:** under 1 second.

## Independent checks

- **Price, confirmed onchain:** StateView `getSlot0` at block 73,101,824 gives 0.000000005484 ETH per token; at 73,531,341 it gives 0.000000007827 (+42.7%).
- **Holder changes, confirmed onchain:** `balanceOf` at block 73,101,824 is 0 for both wallets.
- **Repeatability:** running `report` twice with the same `--at` produced byte-identical JSON (`cmp`).
- **Stale data:** a report time 2 hours after the block gave DEGRADED, with the reason "data is 8157 s old (limit 3600 s)".
- **GeckoTerminal:** price +0.97%, 24h volume −1.60%, within the D-019 tolerances.

## Result

PASS. Limitations:
- The notable thresholds are a starting point.
- The data age includes the time `sync` waits for finality (about 15–20 minutes on Base).
