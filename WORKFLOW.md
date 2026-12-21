# WORKFLOW

How we research, build, test and ship.

## 1. Roles

| Who | Role |
|---|---|
| Dan (founder) | Vision, product direction, **all approvals** |
| Jackie | Research, strategy, critical review (proposals) |
| Claude | Engineering, implementation, testing, documentation |
| Bankr | Financial infrastructure and protocol expertise (proposals) |
| GitHub repo | Shared memory: decisions, code, evidence |

Notes.MD is the thinking space. DECISIONS.md is the commitment space. GitHub is the institutional memory.

## 2. The cycle

**READ → AUDIT → RESEARCH → PLAN → APPROVAL → IMPLEMENT → TEST → REVIEW → DOCUMENT → REPORT → STOP**

| Step | Output |
|---|---|
| READ | Startup procedure in `CLAUDE.md` §3 done |
| AUDIT | What works, what doesn't, what's unverified |
| RESEARCH | Note in `docs/research/` that follows `RESEARCH_POLICY.md` |
| PLAN | Problem, solution, why, files, dependencies, risks, verification method |
| APPROVAL | Founder says yes, and the decision is recorded as APPROVED |
| IMPLEMENT | Smallest coherent change |
| TEST | Executed tests; results in `TESTING.md` |
| REVIEW | Read the full diff; check it against `SECURITY.md` |
| DOCUMENT | Update the files listed in `CLAUDE.md` §9 |
| REPORT | Completion report (§6) |
| STOP | Wait for the founder |

## 3. Approval

An approval is the founder saying so explicitly, for that specific item. Silence, enthusiasm in `Notes.MD`, or another agent's recommendation is not approval. Approval for one milestone does not carry to the next.

## 4. Git

- Work on a feature branch. Never commit secrets.
- **Pushing, merging, publishing and deploying each need founder approval.**
- Commit messages say what changed and why.

## 5. Planning template (before implementation)

```
Problem:
Proposed solution:
Why this is the right solution:
Files / components affected:
Dependencies (new packages, services, costs):
Risks:
How it will be verified:
```

## 6. Completion report (after every approved task)

```
Completed:          what was implemented
Files changed:      exact files created or modified
Verified:           what was tested and proven (with commands)
Not verified:       what remains untested or uncertain
Issues and risks:
Operational impact: dependencies, migrations, configuration, costs, deployment
Recommended next task: one step and why it matters
```

Then stop.
