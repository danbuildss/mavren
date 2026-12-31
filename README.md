# Mavren

**An open-source market-intelligence agent for onchain token markets.** Liquidity management may come later, once it has been proven.

> **Status: early development.** The first command, `mavren verify`, works. See [`STATUS.md`](STATUS.md).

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

Requires Node.js 22.5 or newer (for the built-in SQLite).

```bash
git clone https://github.com/danbuildss/mavren.git
cd mavren
npm ci
npm run build
```

## Usage

Verify a market's pool configuration from chain data:

```bash
node dist/cli/index.js verify
```

This reads KELD's market (`config/markets/keld-base.json`) through the public Base RPC and prints a passport with 12 checks. The full JSON goes to `data/passports/`. Options: `--block <n>` pins a block, `--market <file>` picks another market, `--json` prints JSON. To use your own RPC, set `MAVREN_RPC_URL` (see `config/example.env`). Mavren never needs a private key.

Download KELD's full trade history into a local database (`data/keld-base.sqlite`), or update it:

```bash
node dist/cli/index.js sync
```

The first run takes about 3 minutes; later runs only fetch new blocks. It ends with a summary and 9 consistency checks. To see the summary again without the network, or for an earlier block:

```bash
node dist/cli/index.js stats --to 73303570
```

History comes from a free public provider (`MAVREN_HISTORY_RPC_URL`, default publicnode). The database is a cache of public data: delete it any time and sync again.

See the market's price, depth, price impact and sell ceiling (offline, from the database), in ETH and in dollars (Chainlink ETH/USD):

```bash
node dist/cli/index.js metrics
```

Every number comes from Uniswap's exact pool math, checked by replaying every real swap. The report also shows volume, traders, volatility, markouts, holders and concentration, and a side-by-side check against GeckoTerminal (never used as an input). Options: `--to <block>`, `--sizes 0.01,0.1,1` (trade sizes in ETH), `--json`. How each number is calculated: `docs/methodology/market-metrics.md`.

See the creator fees: what the 1% tax has earned the creator reward address, what has been claimed, and what is waiting in the Clanker escrow, checked against the escrow's own balance:

```bash
node dist/cli/index.js fees
```

Mavren only reads these balances; it never claims. Method: `docs/methodology/fee-accounting.md`.

Get the daily market-health report: one page with price, volume, depth, holders and creator tax, 24-hour changes, anything notable, and a single status (VERIFIED, DEGRADED or FAILED):

```bash
node dist/cli/index.js report
```

It is saved in `data/reports/<market>/` as `<date>.md` and `<date>.json`. Add `--at <time>` to reproduce an earlier report exactly. Method: `docs/methodology/daily-report.md`.

### Running by itself, with Telegram

On GitHub, `.github/workflows/mavren.yml` runs Mavren every hour. It sends Telegram alerts for notable events, the daily report at 08:00 UTC, a weekly review on Mondays at 08:00 UTC, and a message if a run fails. The bot only sends; it never reads or acts on messages. Setup takes two GitHub secrets: see `docs/operations/automatic-running.md`. To see what would be sent right now without sending anything:

```bash
node dist/cli/index.js notify --dry-run
```

Run the tests (offline):

```bash
npm test
```

### History backup

Once a week the hourly run saves a checked backup of the history (D-029). If its saved database is ever missing, it restores the latest backup and downloads only what came after. By hand:

```bash
node dist/cli/index.js backup --force
node dist/cli/index.js restore --backup data/backup --db data/restored.sqlite
```

### Weekly review

The review of the last full week (Monday to Sunday, UTC): price and market cap, the biggest one-hour moves and who pushed them, who traded, depth, holders, creator tax, and a watch on the conditions under which a second pool would be worth another look (decision D-008). It runs offline from the database:

```bash
node dist/cli/index.js weekly
```

The second-pool watch needs a scan of other Clanker tokens' pools, which the hourly run keeps up to date. To run it by hand:

```bash
node dist/cli/index.js census
```

Settings: `config/weekly.json`. Method: `docs/methodology/weekly-review.md`.

### Simulating a strategy

Replay every real trade of the market with a strategy and compare it with doing nothing and with simply holding, using the same exact pool maths. It runs offline and is hypothetical: nothing is sent and no key is used.

```bash
node dist/cli/index.js simulate --strategy hold
```

Settings (capital, gas, how inventory is obtained, the optional second pool) are in `config/simulation.json`. Every run repeats with gas ×10. Add `--from <block>` and `--to <block>` to choose the window, and `--json` for the full result. Method and limits: `docs/methodology/simulation.md`.

`--strategy list` prints every strategy, including 21 second-pool liquidity strategies (fee 0.05%, 0.3% or 1%; full, wide or narrow range; fixed or re-centred). To compare all of them across start dates, amounts and routing assumptions:

```bash
node dist/cli/index.js benchmark --jobs 4
```

The grid is in `config/benchmark.json`; results are saved in `data/benchmarks/`. The full grid takes about 7 minutes on 4 cores.

## License

Mavren is open source under the [Apache License 2.0](LICENSE).
