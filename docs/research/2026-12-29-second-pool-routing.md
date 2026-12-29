# Do routers send trading to a second pool? Evidence from other Clanker tokens on Base

Date: 2026-12-29 · Milestone: M8 (D-027 assumption 1) · Status: VERIFIED onchain (method and scripts below)

## Question

If Mavren (or anyone) opened a second KELD pool next to the Clanker launch pool, would aggregators and routers
send part of real trades to it? That decides whether a second pool earns fees from ordinary trading, or only from
arbitrage. D-027 says: follow the evidence from other Clanker tokens; if there is none, show none, some and most
routed, side by side.

## Method

Read-only, from public Base logs (`base-rpc.publicnode.com`, 50,000-block requests) and state
(`mainnet.base.org`). Scripts: `docs/research/scripts/2026-12-29-second-pools/`.

1. Every Uniswap V4 `Initialize` event on the PoolManager (`0x4985…2b2b`) with ETH as currency0, blocks
   67,800,000 to 76,791,411 (KELD launched at 67,823,431): **55,670 pools**.
2. Tokens whose launch pool uses the Clanker hook KELD uses (`0x5E32…0AcC`): **6,339 tokens**. Other Clanker hooks
   are not included, so this is a lower bound on Clanker tokens.
3. Every other pool for those tokens: **260 pools**. 216 charge more than 10%, 4 between 1% and 10%, and
   **40 at most 1%, for 19 tokens**. Only those 40 are a venue a router would plausibly choose.
4. For each of the 40: the ETH side of every `Swap` in it and in the token's launch pool, from the block the second
   pool was created to block 76,792,376.
5. For each of the 40: active liquidity now, expressed as ETH at the current price (`L / √P`), from StateView.

## Results

| Measure | Result |
|---|---|
| ETH traded in the 40 second pools | **3.85 ETH** |
| ETH traded in the same tokens' launch pools over the same blocks | **867.37 ETH** |
| Share that went to second pools | **0.44%** |
| Highest share for one pool | 4.83% |
| Second pools with any swap / with any ETH moved | 28 / 10 |
| Fee tiers of the 40 | 36 at 0% with a hook, 1 at 0.3%, 3 at 1% (no hook) |
| Active liquidity now, largest second pool | **0.0012 ETH** (launch pools: 2.5–7.2 ETH) |

In 18 hooked pools, 4,225 swaps moved no ETH through the PoolManager. Their hooks are unknown contracts. Some hooks settle
amounts themselves, but **what these hooks do is unknown** and is not claimed here.

**KELD itself** has 14 other pools, none with meaningful trading:
- 9 with fees of 60%–88% and no hook. Four were created within 8,300 blocks of launch, five later. Nobody would trade
  there by choice; their purpose is unknown.
- 5 with a 0% fee and unknown hooks (`0xec72f8…`, `0x1b0b19…`, `0x91b74e…`, `0x408cf4…`, `0x982c80…`), created
  7.1–8.5 million blocks after launch. 91 swaps in them moved 0 ETH.

## What this does and does not show

- It **does** show that, so far, real trading of Clanker tokens on Base has stayed on the launch pool: 99.56% of it.
- It **does not** show what routers would do with a well-funded second pool. Every second pool found holds almost
  no liquidity (0.0012 ETH at most), so it could never offer a better price than a launch pool holding 2.5–7.2 ETH.
  Routers send flow where the price is better; these pools never had a better price to offer.
- So there is **no usable evidence** for a funded second pool. Following D-027 assumption 1, the benchmark shows
  three cases side by side: a router may split **0%**, **50%** or **100%** of each real trade with the second pool,
  and does so only when the split gives the trader a better price (`bestSplit`, simulation/2).

## How to read the routing cases

- **0%:** only arbitrageurs use the second pool. Matches the observed 0.44%.
- **50% / 100%:** an upper bound on what a perfect best-price router could send. Real routers are not perfect and
  may not list a new pool at all, so the truth for a new pool is probably between 0% and 50%.
- Routing moves tax away from the launch pool: a share of every routed trade pays the second pool's fee instead of
  the 1% Clanker tax. The benchmark reports this as the change in the creator's tax.
