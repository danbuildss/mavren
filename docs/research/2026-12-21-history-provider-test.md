# History provider test (M2, D-014)

- **Date:** 2026-12-21
- **Question:** Which free Base JSON-RPC provider can serve KELD's full log history (`eth_getLogs`) from launch block 67,823,431 onwards, reliably and without an account?
- **Rule:** free options first; a paid provider needs founder approval (D-014, M2 plan).
- **Network access:** the three candidate hosts were added to the personal `mavren` cloud environment with the founder's approval on 2026-12-21.

## Candidates and results

Every test asked for the PoolManager `Swap` events of KELD's pool (topic1 = pool ID), starting at the launch block.

| Provider | Max block range per `eth_getLogs` | Notes | Verdict |
|---|---|---|---|
| `mainnet.base.org` (official) | — | Returns HTTP 429 even for 10-block ranges (tested in M0). `eth_call`, `getBlock` and `finalized` work. | Official reads only |
| `base-rpc.publicnode.com` | **50,000** (`-32701 exceed maximum block range: 50000`) | 40 back-to-back 50k-block queries: 0 errors in 6.8 s. No key. | **Primary for history** |
| `base.drpc.org` | **100** (free plan; `ranges over 100 blocks are not supported on free plan`) | Works, but needs 500× more requests. | **Backup / cross-check** |
| `base.llamarpc.com` | — | HTTP 525 (Cloudflare page) for every request. | Unusable |

## Completeness checks on publicnode

1. **Splitting doesn't change results.** One 50,000-block query and the same range as five 10,000-block queries returned the same 1,127 logs.
2. **Agrees with dRPC** on six 100-block windows (including the busiest launch blocks), comparing log IDs and data.
3. **Full independent replay:** the whole indexer was run over blocks 67,823,431–67,835,430 (12,000 blocks, the launch period with 1,005 swaps and 1,388 transfers) twice: once through dRPC in 100-block pieces, once through publicnode in 50,000-block pieces. The two databases have the **same digest** (`d846349b…`).
4. **Reproduces Bankr's count:** 1,403 swaps up to block 73,303,570, the same as Bankr's independent figure.

## Finding: publicnode's servers disagree about block tags

publicnode is a load-balanced pool. During the test, one of its servers reported `finalized` = 73,335,384 (about 4 days old) and another `safe` = 73,344,679, while the official RPC and dRPC both reported `finalized` = 73,492,909. The servers' **logs** agreed. Only the block tags differed.

**Consequence for the design:**
- The sync target (the latest finalized block) is always taken from the **official** RPC, never from the history provider.
- Completeness is proven by internal checks, not by trusting one server:
  - every swap has its hook `Trade` event
  - tax equals credits
  - transfer balances add up to the total supply
  - the top 10 balances match `balanceOf` on the official RPC
- See `docs/methodology/trade-history.md`.

## Decision

publicnode is the default history provider (`MAVREN_HISTORY_RPC_URL`, default `https://base-rpc.publicnode.com`). dRPC is the documented cross-check. Cost: **$0**. No paid provider is needed for KELD's current size (about 11 streams × 114 requests for a full backfill, about 3 minutes).

Risks:
- publicnode can change its limits or availability at any time. If it does, `MAVREN_HISTORY_RPC_URL` switches provider without code changes, and the indexer halves its block range automatically when a provider refuses a large one.
- At 100 blocks per request (dRPC), a full backfill takes about 57,000 requests per stream. That's workable for spot checks, not for routine use.
