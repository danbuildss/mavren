# Mavren

**An open-source market-intelligence agent for onchain token markets.** Liquidity management may come later, once it has been proven.

> **Status: early design. There is no working software yet.** See [`STATUS.md`](STATUS.md).

Mavren's first research market is Keldrin ($KELD), a Clanker V5 token on Base. The first version is **read-only**: it never signs transactions or moves funds.

## Principles

- Deterministic calculations before AI inference.
- Onchain evidence before third-party estimates.
- Read-only by default.
- No artificial volume, wash trading or price manipulation.
- Every reported metric is auditable and has a documented method.
- Self-hostable and configurable for other tokens.

## What v0.1 will do

Verify a token's pool onchain, index its trades, calculate depth, volume, volatility and holder distribution, track creator-fee accruals, and produce a daily market-health report. See [`PRODUCT.md`](PRODUCT.md) and [`PLAN.md`](PLAN.md).

## Repository guide

| File | Purpose |
|---|---|
| [`VISION.md`](VISION.md) / [`PRODUCT.md`](PRODUCT.md) | Direction and scope |
| [`PLAN.md`](PLAN.md) / [`TASKS.md`](TASKS.md) / [`STATUS.md`](STATUS.md) | Milestones, tasks, verified state |
| [`DECISIONS.md`](DECISIONS.md) | Decision register |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) / [`API.md`](API.md) | Technical design and integrations |
| [`SECURITY.md`](SECURITY.md) | Permissions and financial boundaries |
| [`TESTING.md`](TESTING.md) / [`BACKEND_PROOF.md`](BACKEND_PROOF.md) | Test policy and executed evidence |
| [`WORKFLOW.md`](WORKFLOW.md) / [`RESEARCH_POLICY.md`](RESEARCH_POLICY.md) | How we work |
| [`CLAUDE.md`](CLAUDE.md) / [`AGENTS.md`](AGENTS.md) / [`HANDOFF.md`](HANDOFF.md) | Instructions for AI agents |
| [`docs/research/`](docs/research/) | Dated research notes |

## Installation

Not available yet. Installation steps will be added with the first runnable milestone.

## License

Mavren is open source. The license is not chosen yet (proposed: Apache-2.0, see D-016 in [`DECISIONS.md`](DECISIONS.md)).
