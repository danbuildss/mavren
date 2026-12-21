# RESEARCH_POLICY

Standards for any external technology, API, library, protocol or data claim.

## Before adopting anything external

1. Read the **current official documentation**, and record the URL and date.
2. Inspect the **source code** where it exists, and record the commit or version.
3. Verify the capability **actually works**, live where possible.
4. Identify restrictions, rate limits, breaking changes and deprecations.
5. Review costs, security implications and transitive dependencies.
6. Explain why this choice beats the alternatives.

## Label every claim

| Label | Meaning |
|---|---|
| **VERIFIED** | Checked by us against a primary source (chain, official source code), with a reference |
| **DOCUMENTED** | Stated in official docs; not yet tested by us |
| **REPORTED** | Said by a third party or another agent |
| **ASSUMED** | Our working assumption; must be tested |
| **UNKNOWN** | We don't know. Say so |

Never invent endpoints, addresses, data or capabilities.

## Source hierarchy for numbers

1. Onchain state and events (at a stated block).
2. Official protocol contracts' view functions.
3. Official protocol APIs (Clanker, Bankr).
4. Third-party aggregators (DexScreener, etc.). **Cross-check only**, never the reported figure.

## Research notes

Write each note as `docs/research/YYYY-MM-DD-topic.md` using `templates/RESEARCH.md`. Include the sources table, findings with labels, open questions and what still needs verifying.
