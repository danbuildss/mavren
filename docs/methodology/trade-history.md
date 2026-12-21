# Methodology: trade history (`trade-history/1`)

**Purpose:** a complete, verified local record of a market's trades, tax, liquidity changes, transfers and fee-escrow activity since launch, which later metrics (M3), fee accounting (M4) and reports (M5) can rely on.

**Implementation:** `src/indexer/` (`plan.ts`, `sync.ts`, `trades.ts`, `stats.ts`), storage in `src/store/db.ts`.
**Commands:** `mavren sync` (download or update) and `mavren stats` (summary and checks, offline).
**Version:** `trade-history/1` (in every `stats` output).

## Inputs and providers

- **The market passport** (`market-passport/1`), built at the sync target block. If it doesn't verify, the sync refuses to run. The passport supplies:
  - the pool ID
  - the launch block
  - the token
  - which side is the quote currency
- **The official RPC** (`MAVREN_RPC_URL`, default `mainnet.base.org`) provides:
  - the target block (latest **finalized**)
  - block hashes for checkpoints
  - the fee-escrow address
  - `balanceOf` spot checks
- **The history RPC** (`MAVREN_HISTORY_RPC_URL`, default `base-rpc.publicnode.com`) provides `eth_getLogs` only. See `docs/research/2026-12-21-history-provider-test.md` for why.

## Streams

One stream = one contract + one event + one filter. Every stream starts at the launch block: neither the token nor the pool existed before it.

| Stream | Contract | Filter |
|---|---|---|
| `pm:Swap` | Uniswap V4 PoolManager | `id` = pool ID |
| `pm:ModifyLiquidity` | PoolManager | `id` = pool ID |
| `hook:Trade`, `hook:ProtocolFeeCredited`, `hook:CreatorTaxCredited`, `hook:DividendTaxCredited`, `hook:BurnTaxCredited`, `hook:IntegratorTaxCredited` | Clanker V5 hook | `poolId` = pool ID |
| `token:Transfer` | the token | none |
| `escrow:Credited:<recipient>`, `escrow:Claimed:<recipient>` | Clanker FeeEscrow | `recipient` = each creator-tax recipient found in `hook:CreatorTaxCredited` |

Escrow streams follow every recipient that ever received creator tax, so they keep working if the recipient changes. The escrow pools a recipient's fees from all their tokens, so these streams can include other tokens' credits. Attributing them per token is M4's job (D-012).

## Procedure

1. **Target.** The latest finalized block on the official RPC, or `--to` (which must also be finalized). Indexing only finalized blocks means stored history is not expected to be reorganised.
2. **Reorg guard.** Before downloading, compare each stored checkpoint's block hash with the official RPC, newest first. If the newest doesn't match, delete everything after the newest matching checkpoint minus 1,000 blocks (or everything, if none match) and download it again.
3. **Download.** For each stream, request logs in chunks (default 50,000 blocks). If the provider refuses, halve the range, down to one block. Each chunk's logs and the stream's progress marker are saved in **one transaction**, so a crash never leaves a half-saved chunk: the next run resumes from the last saved chunk.
4. **Validate every log** before storing it. It must be in the requested block range, confirmed (not pending or removed), from the expected contract, match the filter, and decode strictly with the vendored ABI. Any failure stops the sync (`SYNC_ERROR`).
5. **Consistency.** All logs from the same block must carry the same block hash.
6. **Derive trades** (below) and record a checkpoint (target block and hash) in one transaction.
7. **Spot-check balances.** Read `balanceOf` for the 10 largest computed balances at the target block on the official RPC.

## Tax-aware trades

The PoolManager `Swap` event reports amounts from the swapper's side (negative = paid in). In a Clanker V5 tax pool it **excludes** the tax on buys and **includes** it on sells. This was confirmed on buy `0x250b…e23a` and sell `0xc811…924c`, and is reproduced by a test on real data.

Within each transaction, swaps and the hook's `Trade` events are paired in log order:

| Side | Quote amount in `Swap` | Net (excluding tax) | Tax | Gross (including tax) |
|---|---|---|---|---|
| buy | negative (paid in) | −quote | `Trade.quoteFeeAmount` | net + tax |
| sell | positive (received) | quote − tax | `Trade.quoteFeeAmount` | quote |

The `trades` table is rebuilt from the stored logs on every sync, so the same logs always give the same rows.

**Worked example (real, buy `0x250b…e23a`, block 67,825,145):**
- `Swap.amount0` = −13,068,000,000,000,001 wei (−0.013068 ETH)
- `Trade.quoteFeeAmount` = 132,000,000,000,000 wei
- net = 0.013068000000000001 ETH, tax = 0.000132 ETH, gross = 0.013200000000000001 ETH (tax = 1% of gross)

**Worked example (real, sell `0xc811…924c`, block 67,825,490):**
- `Swap.amount0` = 68,607,634,768,055,740 wei
- tax = 686,076,347,680,557 wei
- gross = 0.06860763476805574 ETH, net = 0.067921558420375183 ETH

**Why volumes differ between sources.** Adding up raw `|Swap.amount0|` mixes buy amounts without tax and sell amounts with tax. Up to block 73,303,570 that sum is 86.5158 ETH, which explains Bankr's reported "about 86.52 ETH". Mavren reports gross (86.9587 ETH) and net (86.0891 ETH) separately.

## Checks (`mavren stats`)

| ID | Passes when |
|---|---|
| `coverage` | every stream is downloaded up to the report block |
| `swaps-match-trade-events` | every transaction has as many `Swap`s for the pool as hook `Trade` events |
| `swap-direction-consistent` | quote and token amounts have opposite signs, `Trade.quoteCurrency` is the pool's quote currency, and tax does not exceed a sell |
| `tax-matches-credits` | in every transaction, the summed `Trade` tax equals the summed quote-currency credits (protocol + creator + dividend + integrator) |
| `liquidity-locked-history` | the pool's only `ModifyLiquidity` events are in the launch block. This turns M1's "liquidity changes are gated by the hook" into "no liquidity has changed since launch" |
| `block-hashes-consistent` | logs from one block never carry two different block hashes |
| `no-negative-balances` | no address's balance computed from transfers goes negative (missing transfers would cause this) |
| `balances-sum-to-supply` | at the synced block: computed balances (excluding address zero) add up to `totalSupply` |
| `holders-match-chain` | at the synced block: the 10 largest computed balances equal `balanceOf` on the official RPC |

If any check fails, the status is `FAILED` and the exit code is 2.

**Digest:** a sha256 over every stored log up to the report block, in chain order. Two databases with the same digest hold the same data. It's used for the restart, determinism and cross-provider tests.

## Limitations

- **Holder count** includes contracts: the PoolManager (which holds the pool's tokens), routers and the escrow. Separating them is M3.
- **Unique traders** aren't reported yet. `Swap.sender` is usually a router, and `Trade.executor` is stored but not yet validated as the trader (M3).
- **Escrow amounts** count only the quote currency (ETH), from all of the recipient's tokens. Per-token attribution is M4.
- Tokens with fee-on-transfer, rebasing or minting after launch would need different balance logic. Clanker V5 tokens have a fixed supply, which the `balances-sum-to-supply` check confirms.
- `node:sqlite` is marked experimental in Node 22. The API used has been stable since 22.5. If it changes, only `src/store/db.ts` is affected.
