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
