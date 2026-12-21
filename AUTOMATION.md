# AUTOMATION

Scheduled jobs and autonomous operations. **Nothing is scheduled yet.**

## Rules

- Every automated job is read-only (D-002).
- Each job is idempotent and safe to re-run, and records its start time, end time, block range and result.
- A failed job alerts the operator (after M6). It never retries endlessly or silently.
- Adding a schedule, a hosted runner or a paid service needs founder approval.

## Planned jobs (proposed)

| Job | Frequency | Milestone | Notes |
|---|---|---|---|
| `sync` (index new blocks) | every 15–60 min | M2 | Incremental; reorg buffer |
| `report` (daily market health) | daily | M5 | Produces JSON + Markdown |
| `notify` (send report / alerts) | after `report` | M6 | Outbound only |

## Where it would run (open)

- **GitHub Actions cron.** Free for public repos, with limited minutes for private ones. The SQLite state must be persisted between runs (artifact or cache). Cron timing is best-effort.
- **A small always-on host.** Simpler state, but costs money and needs a secret store.

The choice is made in M5/M6 with measured costs.
