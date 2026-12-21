# BACKEND_PROOF

Evidence that the backend actually works. It holds only **executed** results: commands that anyone can re-run, with their output, block numbers and verifiable references. Raw outputs go in `docs/evidence/`.

A dashboard or a plan is not proof.

## Entry format

```
### <capability> — <date>
Command:      exact command
Environment:  commit, Node version, RPC provider (no secrets)
Block range:  …
Output:       summary + link to docs/evidence/<file>
Independent check: how and against what it was verified
Result:       PASS / FAIL / PARTIAL, with notes
```

## Evidence

None yet. No code exists (M0).
