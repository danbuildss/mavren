# STATUS

> The current, **verified** state of the product. Plans belong in `PLAN.md`; this file only says what is true.

- **Last updated:** 2026-12-21
- **Phase:** M0 — operating system and research
- **Version:** none (no code)

## What works

Nothing executable exists yet. The repository contains documentation only.

## What is verified

- The repository `danbuildss/mavren` was empty and **public** on 2026-12-21.
- Clanker V5 contract addresses on Base agree between the official docs and the official SDK (`docs/research/2026-12-21-protocol-research.md`).
- Clanker V5 launch liquidity is locked by design (official docs).

## What is NOT verified

- Anything onchain about KELD: whether it is V5, its pool ID, tax, recipients, holders, price or volume.
- Whether the PoolManager `Swap` amounts include the hook's tax.
- Alchemy limits and costs.

## Blockers

1. This session's network blocks Base RPC hosts, so M1 cannot be verified live until a Base RPC host is allowed.
2. D-007 must be decided before the first push.
3. Founder approval is needed for M1.
