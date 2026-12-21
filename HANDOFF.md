# HANDOFF

Continuity between sessions and agents. Read it after `STATUS.md`. Overwrite this file at the end of every session.

## Last session — 2026-12-21 (Claude)

**Did:** inspected the empty repository, researched Clanker V5, Uniswap V4 and Bankr from official sources, and created the Markdown operating system. No code.

**Key finding:** Clanker V5 blocks all liquidity changes on KELD's launch pool. Mavren cannot LP there. D-008 is OPEN.

**Verified onchain (one-off script, block 73300293):** KELD is a V5 launch token. Its poolId, ETH pair, 1%/1% tax and single reward slot are recorded in `docs/evidence/2026-12-21-keld-config-spotcheck.md`.

**Environment:** this session now runs on a personal `mavren` cloud environment (Base RPC, Blockscout, and the Bankr, Uniswap and Clanker docs allowed). Node's built-in fetch needs `NODE_USE_ENV_PROXY=1` behind the session proxy.

**State of git:** branch `claude/affectionate-davinci-xnnkkd` pushed to GitHub with founder approval (2026-12-21). Not merged into `main`; that needs its own approval. The repository is public (D-007).

**Waiting on the founder:**
1. Review the documents.
2. Approve or amend the PROPOSED decisions, especially D-008.
3. Approve M1.

**Later the same day:** wrote the full end-to-end roadmap (Versions 1–4, M1–M18) into `PLAN.md` as PROPOSED, and a research request for Bankr in `docs/research/prompts/`. The founder plans to start building the week after 2026-12-21 and will share Bankr's research for comparison first.

**Then:** the founder shared Bankr's research. Its key onchain claims were re-checked and mostly confirmed (launch block, PoolKey, the tax quirk in `Swap`). Swap and holder totals were not reproduced (no history-capable RPC here). The plan was updated, and D-015 (no automated fee claims) added. See `docs/research/2026-12-21-bankr-research-review.md`.

**M1 built (2026-12-21, after founder approval):** `mavren verify` builds a market passport. 12 checks pass for KELD. 53 offline tests pass plus 1 live test. Methodology in `docs/methodology/market-passport.md`; evidence in `BACKEND_PROOF.md`. Delivered as a pull request; **stop and wait for review before M2.**

**Practical notes:** run live commands with `NODE_USE_ENV_PROXY=1 NODE_EXTRA_CA_CERTS=/root/.ccr/ca-bundle.crt` in this cloud session (Node's fetch ignores the proxy otherwise). The public RPC allows about 5 requests per second; the chain adapter spaces calls 250 ms apart. Re-record the fixture with `node dist/cli/index.js verify --block 73300293 --record tests/fixtures/keld-base-73300293.json`.

**M1 merged** (PR #3). **M2 built (2026-12-21, after founder approval of M2 and D-006):**
- `mavren sync` downloads KELD's full history into `data/keld-base.sqlite`; `mavren stats` summarises and checks it offline.
- All 9 checks pass at block 73500518. 1,403 swaps up to 73303570, the same as Bankr's count.
- No liquidity changes since launch.
- 77 offline tests and 2 live tests pass.
- Provider test: `docs/research/2026-12-21-history-provider-test.md`. Method: `docs/methodology/trade-history.md`. Evidence: `docs/evidence/2026-12-21-m2-history.md`.
- Delivered as a pull request. **Stop and wait for review before M3.**

**M2 practical notes:** the `mavren` environment now also allows `base-rpc.publicnode.com`, `base.drpc.org` and `base.llamarpc.com` (the last is broken: HTTP 525). Never take the finalized block from publicnode: its servers disagree. The real-data fixture `tests/fixtures/keld-history-67823431-67825500.json` was exported from a live sync; regenerate it only from a verified sync, with balances read from the official RPC.

**Next agent should:** run the startup procedure, check `DECISIONS.md`, and wait for the founder's review of M2. Recommended next milestone: M3 market metrics.

**Watch out for:**
- Market figures in earlier chats are old snapshots. Do not reuse them.
- The PoolManager `Swap` event excludes the tax on buys and includes it on sells (confirmed). Join with the hook's `Trade` event.
- The public Base RPC refuses `eth_getLogs`. History comes from publicnode (chosen by test in M2, D-014).
- Holder counts include contracts (PoolManager, routers, escrow) until M3 separates them.
