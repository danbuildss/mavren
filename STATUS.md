# STATUS

> The current, **verified** state of the product. Plans belong in `PLAN.md`; this file only says what is true.

- **Last updated:** 2026-12-21
- **Phase:** M1 — market passport (built, awaiting founder review)
- **Version:** 0.0.1 (unreleased)

## What works

- **`mavren verify`** (M1): builds a market passport for KELD from chain data at a pinned or latest block. 12 checks, all passing on 2026-12-21. Offline tests replay recorded chain data. See `BACKEND_PROOF.md`.
- Read-only chain access with request spacing and retries; record/replay of chain responses for reproducible tests.

## What is verified

- The repository `danbuildss/mavren` was empty and **public** on 2026-12-21.
- Clanker V5 contract addresses on Base agree between the official docs and the official SDK (`docs/research/2026-12-21-protocol-research.md`).
- Clanker V5 launch liquidity is locked by design (official docs).
- **KELD onchain configuration (spot-check at Base block 73300293, `docs/evidence/2026-12-21-keld-config-spotcheck.md`):** it is a Clanker V5 launch token with poolId `0x4698741c…baac97`, paired with native ETH, 1% buy and 1% sell tax (0.5% to Clanker, 0.5% to one creator reward slot), no dividends, burn or integrator, 1B supply, launched 2026-12-08 18:37:41 UTC. This was a one-off research script, not tested project code.
- **Also confirmed 2026-12-21 (re-checking Bankr's research):** launch block 67823431; PoolKey (ETH, KELD, fee 0, tickSpacing 200, Clanker hook) hashes to the pool ID; the PoolManager `Swap` event excludes the tax on buys and includes it on sells; the public Base RPC refuses history (`getLogs`) queries.

## What is NOT verified

- KELD market data: holders, price history, volume, depth. Bankr reported 1,403 swaps and 65 holders; we have not reproduced these yet.
- Locked-liquidity event evidence.
- Alchemy limits and costs, and which history provider to use (D-014).

## Blockers

1. ~~Base RPC blocked.~~ Resolved: a personal `mavren` cloud environment now allows `mainnet.base.org`, `base.blockscout.com` and the Bankr, Uniswap and Clanker docs.
2. ~~D-007~~ Decided: public repo, Notes.MD in git. Branch pushed 2026-12-21.
3. Founder approval is needed for M1.
