# Second pools of Clanker tokens on Base — research scripts (2026-12-29)

Read-only scripts behind `docs/research/2026-12-29-second-pool-routing.md` (M8, D-027 assumption 1). They read
public logs and state through free public endpoints and send nothing.

Run them from an empty folder, in order, with Node 22 and `viem` installed:

1. `1-find-pools.mjs` — every Uniswap V4 pool initialised with ETH as currency0 from block 67,800,000; the tokens
   whose launch pool uses the Clanker hook KELD uses; every other pool for those tokens; writes `pools.json` and
   `real.json` (those with a fee of at most 1%).
2. `2-measure-volume.mjs` — the ETH side of every Swap in those pools and in each token's launch pool since the
   second pool was created; writes `swaps.json` and `routing.json`.
3. `3-read-liquidity.mjs` — each pool's active liquidity now, as ETH at the current price (StateView).

The JSON outputs are not committed (one is 12 MB); the results are in the research note.
