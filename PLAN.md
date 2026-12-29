# PLAN — Mavren end-to-end roadmap

> **Status: PROPOSED (written 2026-12-21; updated the same day after reviewing Bankr's research, `docs/research/2026-12-21-bankr-research-review.md`).** This is the plan, not an approval. Each milestone still needs founder approval before it starts (`WORKFLOW.md`). Time estimates are rough and assume founder reviews within a day or two. Nothing here is being built yet; work is expected to start the week after 2026-12-21.

Priority order (founder instructions §8): reliable data → correct calculations → repeatable processing → security → strategy simulation → financial accounting → operational reliability → user interfaces.

## The big picture

| Version | Name | One-line goal | Real money? | Rough time |
|---|---|---|---|---|
| **Version 1** (v0.1) | **Mavren sees** | Knows the KELD market accurately and tells Dan every day | No | 2–4 weeks |
| **Version 2** (v0.2) | **Mavren tests** | Tests liquidity strategies on KELD's real history, on paper | No | 2–4 weeks |
| **Version 3** (v0.3) | **Mavren proves** | Runs live "shadow mode" with risk limits and full accounting; still sends nothing | No | 3–5 weeks |
| **Version 4** (v1.0) | **Anyone can run Mavren** | Other founders can copy it, point it at their token and run it | No (read-only by default) | 3–6 weeks |
| Gated track | Execution | Only if V3 evidence and legal/security reviews say yes | Possibly, tiny and capped | Not planned |

Each version ends with a **checkpoint**: a report to Dan with evidence, and a go/no-go decision before the next version starts.

---

## Version 1 — "Mavren sees" (v0.1)

**Goal:** an accurate, auditable picture of the KELD market, delivered daily, that Dan can trust without checking it.

### M1 — Market passport *(recommended first task)*
- **Builds:** project skeleton (TypeScript, tests) and a `mavren verify` command. Given a token address, it reads the chain and writes a "market passport": pool ID, currencies, hook, tax and split, reward recipients, launch block, current price, and proof that liquidity is locked. Every field carries its block number and source.
- **Looks like:** one command; output is a JSON file plus a readable summary.
- **Already known (confirmed 2026-12-21):** launch block 67823431, PoolKey (ETH, KELD, fee 0, tickSpacing 200, Clanker hook), start tick 197000. M1 turns these one-off checks into tested code.
- **Done when:** the passport matches BaseScan/Blockscout by hand; the pool ID is recomputed independently; tests pass on recorded data; one live run recorded in `BACKEND_PROOF.md`.
- **Dan decides:** nothing new (approve M1).
- **Cost:** $0 (public Base RPC).

### M2 — Trade and holder history (indexer)
- **Builds:** a local database (SQLite) that downloads every KELD trade, tax payment, fee claim and token transfer since launch, then keeps up with new blocks. It survives restarts and chain reorganisations.
- **Known quirk (confirmed):** the PoolManager `Swap` event excludes the 1% tax on buys and includes it on sells. Every swap is joined to the hook's `Trade` event so volume is tax-aware; gross and net volume are both stored.
- **Data provider (must be chosen first):** the public Base RPC refuses history queries, and Alchemy's free tier reportedly allows only 10 blocks per log query. M2 starts by testing free options (e.g. publicnode) and measuring the cost of a paid one.
- **Done when:** stop/restart test passes; trade counts match an independent source for sample ranges (Bankr reported 1,403 swaps up to block 73303570, to be reproduced); re-running gives identical data.
- **Dan decides:** the data provider. If no free option works, a paid one needs his approval.

### M3 — Market metrics
- **Builds:** price; **depth** (how much ETH it takes to move the price 2%, 5%, 10% up or down); price impact for typical trade sizes; volume; trade count; unique traders; volatility; holder distribution with protocol contracts (pool, escrow, burn address) separated from real holders; top-holder concentration; toxic flow (how often the price keeps moving against a trade afterwards); holder anomaly checks (e.g. identical balances), reported as facts only.
- **Each metric** gets a short methodology file with a worked example in `docs/methodology/`.
- **Done when:** every metric has tests and a hand-checked example; spot checks against an independent source agree (or differences are explained).

### M4 — Creator fee accounting
- **Builds:** KELD creator tax earned (exact, per trade), unclaimed balance in the Clanker escrow, claim history, and attribution when one claim covers several tokens (D-012).
- **Done when:** totals reconcile with the escrow balance onchain at a given block.

### M5 — Daily market-health report
- **Builds:** `mavren report` produces a fixed-format JSON report and a readable version. Every number shows its block and age. If data is stale or sources disagree, the report says **DEGRADED** instead of guessing.
- **Done when:** the same inputs always give an identical report; a stale-data test produces a degraded report.

### M6 — Telegram and automatic running
- **Builds:** a Telegram bot that posts the daily report to Dan (private chat) and sends alerts (e.g. big price move, big holder sells, depth drops, data stale). Mavren runs on a schedule (GitHub Actions, free for public repos) or a small server (decided then, with costs).
- **Dan does:** create a Telegram bot with BotFather (step-by-step guide provided), store the token as a secret.
- **Done when:** a week of reports arrives on time; failures alert instead of going silent.

**How Version 1 looks to Dan (illustrative layout; values are placeholders, not data):**

```
Mavren · KELD daily · 2026-MM-DD · block #[n] · data age [m] min · status OK

Price        [x] ETH  ([±y]% 24h)
Market cap   [x] ETH
Volume 24h   [x] ETH · [n] trades · [n] traders
Depth        −5%: [x] ETH to move price down · +5%: [x] ETH to move up
Holders      [n] real holders · top 10 hold [x]% (pool & escrow excluded)
Creator tax  earned 24h [x] ETH · unclaimed [x] ETH
Alerts       none
Full report: [link]
```

**Version 1 checkpoint:** Dan has a week of reliable daily reports. Decision: proceed to Version 2.

---

## Version 2 — "Mavren tests" (v0.2)

**Goal:** answer, with evidence, "could Mavren improve KELD's market, and would it make or lose money?" without risking anything.

### M7 — Simulation engine
- **Builds:** replays KELD's real trade history block by block and lets a "strategy" react to it as if it had been there. Includes the costs that matter: 1% tax, gas, price impact and impermanent loss.
- **Done when:** the same run always gives the same result; small scenarios are checked by hand.

### M8 — Strategy library and benchmarks
- **Strategies compared:**
  1. Do nothing (baseline).
  2. Just hold KELD and ETH (passive benchmark).
  3. A hypothetical **second pool** with Mavren's liquidity (option A in D-008), with several fee levels and price ranges, including how arbitrage between the two pools would behave and how much creator tax it would divert.
  4. Rebalancing range strategies in that hypothetical pool.
- **Router check first:** test with real quotes whether aggregators price the hook's tax correctly and how the hook's exact-output restriction affects routing, because the second-pool results depend on it.
- **Not tested:** strategies that make money by trading against the taxed pool to create volume (they conflict with the no-manipulation rule).
- **Done when:** each strategy has results with clear assumptions and a "what would have to be true for this to work" section.

### M9 — Weekly market review *(replaces "Optional connections", D-028)*
- **Builds:** `mavren weekly`: the week at a glance, the biggest hourly moves and who caused them, who traded, depth and swings, holders and creator tax, and a second-pool watch for the D-008 conditions; sent on Telegram on Mondays and archived. `mavren census` keeps a scan of Clanker tokens' second pools on Base.
- **Done when:** last week's review, rebuilt from real data, agrees with the hand review of 2026-12-29; same data gives the same review.

### Deferred — Optional connections (former M9, D-028)
- **Builds:** Bankr read-only wallet view (D-009); optional plain-English explanations of reports via an LLM, where the LLM can only explain numbers it is given and is checked for invented numbers (D-010).
- **Dan decides:** whether to create a read-only Bankr key; whether to spend on LLM credits (small, approval needed).

### M10 — Simulation report and the D-008 decision pack
- **Builds:** a clear report: which strategies would have helped KELD's depth, what each would have cost or earned, how much capital each needs, and the risks.
- **Done when:** Dan can make the D-008 decision with numbers in front of him.

**How Version 2 looks (illustrative):**

```
Strategy                Capital   Net result   Depth improvement   Creator tax impact
Do nothing              0         0            —                   —
Hold KELD+ETH           [x]       [±x]         none                none
Second pool, 0.3%       [x]       [±x]         [+x]% at ±5%        [−x]%
...
Assumptions & caveats: …
```

**Version 2 checkpoint:** decide D-008. If no strategy is worthwhile, Mavren stays an intelligence product, and that's a valid result.

> **Decided 2026-12-29 (D-008, option C):** for KELD, Mavren stays intelligence-only. The M8 evidence answered the D-008 question, so the decision did not wait for M10. Whether M10's report is still wanted, and what comes next, needs a new plan and approval.

---

## Version 3 — "Mavren proves" (v0.3) — ON HOLD (D-028)

> On hold for KELD since D-008 chose intelligence only. It returns only if D-008 is revisited.

**Goal:** show that Mavren can make decisions live, inside hard limits, with perfect accounting, while still sending **no transactions**.

### M11 — Risk engine
- **Builds:** limits written as plain code that nothing can override (not the LLM, not a config typo): maximum position, maximum daily change, maximum price impact, stop conditions, stale-data stop and a kill switch. Every decision is logged with the reason it was allowed or blocked.

### M12 — Accounting ledger
- **Builds:** a proper ledger: every hypothetical position, cost, fee, gas and PnL entry, with cost basis and daily statements that reconcile.

### M13 — Shadow mode (live paper trading)
- **Builds:** the chosen strategy runs live. Each time it would act, Mavren records exactly what transaction it *would* send, why, and what the risk engine said, then compares with what happened afterwards. Each would-be transaction is also simulated against a local fork of Base. Nothing is signed or sent.
- **Looks like:** a daily Telegram line: "Shadow: would have done [action] at block [n]; risk check passed; result since: [±x]".
- **Done when:** several weeks of shadow results, all accounted for.

### M14 — Execution readiness review *(a gate, not code)*
- Independent security review, legal/compliance view (especially because the operator is KELD's creator), and a written decision on whether Mavren should **ever** execute. Default answer: no, unless the evidence is strong.

**Version 3 checkpoint:** a "readiness pack" for Dan. Execution remains off unless separately approved (D-002, `SECURITY.md` §4).

---

## Version 4 — "Anyone can run Mavren" (v1.0)

**Goal:** another token founder can copy Mavren, edit one config file and get the same reports for their token.

### M15 — Multi-token support
- Config files per market; test on a second Clanker V5 token (chosen then) to prove nothing is KELD-specific.

### M16 — More venues (read-only)
- Ordinary Uniswap V4 pools, Uniswap V3 and Aerodrome, each behind the same adapter pattern.

### M17 — Open-source hardening
- Installation guide a non-developer can follow, example configs, license choice, contribution guide, security policy, CI on every change, versioned report format.

### M18 — Public evidence page *(last, optional)*
- A simple page showing Mavren's real track record (reports and shadow results), generated from the same data. Only after the numbers exist. No marketing site before then.

**Version 4 checkpoint:** an outside person installs and runs it from the docs alone.

---

## Gated track — Execution (not planned)

Only considered after M14, with a separately approved scope: tiny capital in a dedicated Bankr account, hard limits enforced in Mavren's own code (not only the wallet provider's), an allowlist of contracts and function selectors, transaction simulation before every send, manual approval for every action at first, and a kill switch. Bankr would be the wallet behind an adapter. Fee claims would also belong here; Mavren only tracks them before then (D-015).

---

## Decisions Dan will face, in order

| When | Decision |
|---|---|
| Before M1 | Approve M1 (and the PROPOSED stack decisions D-005, D-006, D-013, D-014) |
| M2 | Data provider for history (free option if it works; paid needs approval) |
| M6 | Telegram bot setup; GitHub Actions vs small server |
| M9 | Bankr read-only key? LLM credits? |
| End of V2 | **D-008: where Mavren may make markets, if anywhere** |
| End of V3 | Whether execution is ever pursued |
| V4 | License; second test token |

## Costs (expected)

| Version | Expected cost |
|---|---|
| 1 | $0 if a free history provider works; otherwise a small paid RPC bill (measured first, needs approval). GitHub Actions and Telegram free |
| 2 | $0, plus optional LLM credits if approved (small) |
| 3 | $0 (+ any external security/legal review Dan chooses) |
| 4 | $0; optional domain |

## Biggest risks

1. **Data correctness:** tax accounting inside swaps could double-count volume. Mitigation: verify on real transactions first (M2).
2. **KELD is small:** few trades make statistics noisy. Mitigation: report sample sizes and confidence, not just numbers.
3. **The locked pool:** there may be no good market-making strategy for KELD at all. Mitigation: Version 2 answers this honestly; Mavren is still useful as intelligence.
4. **Data provider:** the public RPC refuses history queries and Alchemy's free tier is reportedly too narrow. Mitigation: test free providers first, keep the provider swappable, measure paid cost before asking.
5. **Creator conflict of interest:** any trading by the creator's own agent needs legal review before it is even considered.

## Recommended first engineering task

**M1 — Market passport.** Everything else depends on it, it costs nothing, and the core reads were already confirmed in a research spot-check (`docs/evidence/2026-12-21-keld-config-spotcheck.md`).
