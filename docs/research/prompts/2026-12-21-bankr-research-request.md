# Research request for Bankr (to be sent by Dan)

Purpose: get Bankr's detailed research so it can be compared with `PLAN.md` and `docs/research/2026-12-21-protocol-research.md`. Bankr's answers will be treated as proposals and verified before use (`RESEARCH_POLICY.md`).

---

**Prompt to paste:**

> I'm planning Mavren, an open-source agent for my Clanker V5 token Keldrin ($KELD, Base, 0xc9aC8ABB30A5b390433DF02f285BB771fb2fCccC). Version 1 is strictly read-only: it monitors the market and reports daily. It won't sign transactions or move funds. Later versions may simulate liquidity strategies. Please research the questions below in detail.
>
> **Rules for your answer:**
> - For every fact, give the source (official doc URL, contract address and function, or transaction hash) and the date you checked it.
> - Label each point as **verified** (you checked it onchain or in official source code), **documented** (official docs say so), or **opinion/estimate**.
> - If you don't know something, say "unknown". Don't guess numbers.
> - Show any onchain query you ran (block number, method, result).
>
> **1. KELD onchain facts**
> 1. KELD's Uniswap V4 pool ID, the launch block number and the launch transaction hash.
> 2. The full PoolKey (currency0, currency1, fee, tickSpacing, hooks) and proof that it hashes to the pool ID.
> 3. On one real KELD buy and one real sell (give tx hashes): do the amounts in the PoolManager `Swap` event include or exclude the 1% tax? Show the hook's `Trade` and tax-credit events from the same transactions.
> 4. Since launch: total trades, unique traders, and volume in ETH, with the block range you used.
> 5. Current holder count, excluding the PoolManager, the Clanker FeeEscrow and the burn address.
>
> **2. Market making when the pool is locked**
> 6. The Clanker V5 hook blocks all liquidity adds and removals. What legitimate ways exist to improve KELD's liquidity or depth under that constraint? For each option, give the costs, the capital needed, and the effect on creator tax income.
> 7. If a second KELD pool existed (plain Uniswap V4, Uniswap V3 or Aerodrome), how would arbitrage between it and the taxed pool behave? Would aggregators route to it? Use concrete numbers only where you can source them.
> 8. Which strategies would be considered wash trading or market manipulation when the token creator operates the agent? Please flag the legal or compliance questions I should ask a lawyer.
>
> **3. Bankr integration (read-only first)**
> 9. Exact endpoints, response schemas and rate limits for `GET /wallet/me` and `GET /wallet/portfolio` with a read-only key. A link to the current OpenAPI spec.
> 10. How do I create a read-only API key with an IP allowlist? Can Mavren check a key's capabilities at startup so it can refuse a key that can write?
> 11. Does Bankr offer webhooks or event notifications that would be useful for monitoring?
> 12. LLM gateway: current prices per model, minimum top-up, and how to cap spending.
> 13. What's the current status of the `aero-stock-lp` skill and any other Bankr tools for providing liquidity? Could any of them apply to KELD?
> 14. Glidepath: how it works and its limits, and why Bankr may refuse to sell a token whose creator fees you earn.
>
> **4. Data infrastructure**
> 15. Free-tier limits for `eth_getLogs` on Base for Alchemy and at least one other provider (block range per call, rate limits, archive access), with sources.
> 16. Existing open-source indexers or analytics tools for Clanker V5 or Uniswap V4 hook pools that Mavren could reuse. Give repo links, licenses and when each was last updated.
>
> **5. Landscape**
> 17. Existing products or open-source projects for onchain market making or liquidity management (e.g. Arrakis, Bunni, Gamma, others). How do they work, which venues do they support, and do any support Uniswap V4 hook pools?
> 18. What would an independent token founder actually pay for in a tool like Mavren? Mark this clearly as opinion.
