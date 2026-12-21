# BACKEND_PROOF

Evidence that the backend actually works. It holds only **executed** results: commands that anyone can re-run, with their output, block numbers and verifiable references. Raw outputs go in `docs/evidence/`.

A dashboard or a plan is not proof.

## Entry format

```
### <capability> — <date>
Command:      exact command
Environment:  commit, Node version, RPC provider (no secrets)
Block range:  …
Output:       summary + link to docs/evidence/<file>
Independent check: how and against what it was verified
Result:       PASS / FAIL / PARTIAL, with notes
```

## Evidence

### Market passport (M1) — 2026-12-21
- **Command:** `npm ci && npm run build && node dist/cli/index.js verify --block 73300293`, and again without `--block` (latest)
- **Environment:** Node 22.23.5, viem 2.58.14, RPC `https://mainnet.base.org` (public)
- **Blocks:** 73300293 (pinned) and 73493405 (latest at run time)
- **Output:** `Status: VERIFIED (12/12 checks passed)` at both blocks. Pool ID `0x4698741c…baac97`, PoolKey (ETH, KELD, fee 0, tickSpacing 200, hook `0x5E32…2AcC`), launch block 67823431 / tx `0x6dfe0e48…1220a43`, tax 1%/1% (Clanker 0.5%, creator 0.5%). See [`docs/evidence/2026-12-21-m1-passport-latest.md`](docs/evidence/2026-12-21-m1-passport-latest.md) and the raw JSON next to it.
- **Independent checks:**
  - Launch tx, PoolKey and pool-ID hash match the earlier one-off script and Bankr's independent research (`docs/research/2026-12-21-bankr-research-review.md`).
  - KELD price matches a Python `fractions.Fraction` computation to all 16 digits shown.
  - Hook permission bits decoded with the bit positions in Uniswap v4-core `Hooks.sol`.
- **Reproducible offline:** `npm test` replays the recorded chain responses in `tests/fixtures/keld-base-73300293.json` and checks every value above.
- **Result:** PASS. Limitation: the passport proves the hook is *called* on every liquidity change; that it *reverts* them is still DOCUMENTED (Clanker docs) until M2 checks event history.
