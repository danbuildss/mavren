# TESTING

## Requirements for every capability

- Unit tests for pure logic (metrics, accounting, decoding, tick math).
- Fixture tests using **recorded onchain responses**, stamped with chain, block number and tx hashes.
- Failure tests: RPC errors, timeouts, rate limits, malformed responses, missing data and stale data.
- Restart and idempotency tests for anything stateful (indexer).
- Reorg test: a block hash changes inside the reorg buffer.
- Independent verification: each financial calculation is checked against a hand-worked example or an independent source.
- Live tests (`tests/live/`) are opt-in, need an RPC URL, and never run in default CI.

## Rules

- Never claim a test passed unless it was executed. Paste the command and its summary.
- Record skipped tests and the reason.
- A passing mock does not prove a live integration works.

## Results log

| Date | Milestone | Command | Result | Notes |
|---|---|---|---|---|
| 2026-12-21 | M0 | — | No tests: no code exists | Documentation only |
| 2026-12-21 | M1 | `npm run typecheck` | Pass, 0 errors | TypeScript 7.1.2 |
| 2026-12-21 | M1 | `npm test` | **53/53 passed** (8 files) | Offline: pool ID, hook flags, exact price maths, config validation, read-only guard, record/replay, passport on recorded KELD data, 8 failure cases (tampered data, wrong chain, RPC error, missing code), CLI |
| 2026-12-21 | M1 | `npm run test:live` | **1/1 passed** (24 s) | Live against mainnet.base.org at block 73300293 and latest |
| 2026-12-21 | M1 | `npm audit` | 0 vulnerabilities | — |

Skipped in M1: restart and reorg tests (nothing stateful yet; they come with the M2 indexer). GitHub Actions CI is configured (`.github/workflows/ci.yml`) but has not run yet; it runs on the pull request.
