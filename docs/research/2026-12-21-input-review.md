# Review of earlier inputs (Bankr response, Jackie's notes, founder brief)

- **Date:** 2026-12-21
- **Status:** Every item here is a **proposal from another agent or a founder thought**. None is a decision. Decisions are in `DECISIONS.md`.

| # | Input | Source | Assessment |
|---|---|---|---|
| 1 | Clanker V5 launch liquidity is permanently locked | Bankr, confirmed by Jackie | **Verified in official docs.** It changes the strategy; see research §4. |
| 2 | Bankr gives wallet infrastructure; we build our own strategy engine | Bankr / Jackie | Agree. |
| 3 | Escrow aggregates fees across tokens, so attribution is needed | Bankr / Jackie | Partly. Accruals can be attributed per pool from hook events; only claims need a rule. |
| 4 | Commit $300–$500 to a Mavren wallet now | Bankr | **Disagree.** Same view as Jackie: simulate first. There is nowhere in the KELD pool to put LP capital anyway. |
| 5 | "$17/day in fees" illustration | Bankr | Unsupported. It assumes a volume share that a locked pool cannot give us. |
| 6 | Give Mavren its own wallet and public record from day one | Jackie (second message) | **Conflicts** with "read-only, no new wallet" in the founder brief. A *watch-only* address list is fine. A funded or signing wallet is not. Flagged for the founder. |
| 7 | Supabase for history | Jackie (second message) | **Conflicts** with the brief (SQLite, optional Postgres). Recommend SQLite for v0.1 (D-006). |
| 8 | DexScreener for market data | Jackie (second message) | Useful only as an independent cross-check. It is not a source of truth (principle: onchain first). |
| 9 | KELD figures: $7.24K market cap, $1.41K liquidity, $4.83K 24h volume, 56 holders | Jackie | Three-day-old snapshot. **Do not reuse.** M1/M3 will recompute them onchain. |
| 10 | Venue roadmap (Clanker V5 → Uniswap V4 → V3 → Aerodrome) | Jackie | Reasonable as a long-term direction. Only Clanker V5 monitoring is in v0.1 scope. |
| 11 | Name "Mavren" | Jackie, used by founder | Trademark, domain and handle availability **not checked**. |
