# HANDOFF

Continuity between sessions and agents. Read it after `STATUS.md`. Overwrite this file at the end of every session.

## Last session — 2026-12-21 (Claude)

**Did:** inspected the empty repository, researched Clanker V5, Uniswap V4 and Bankr from official sources, and created the Markdown operating system. No code.

**Key finding:** Clanker V5 blocks all liquidity changes on KELD's launch pool. Mavren cannot LP there. D-008 is OPEN.

**State of git:** all files committed locally on branch `claude/affectionate-davinci-xnnkkd`. **Not pushed.** The push waits on founder approval, and on D-007 because the repository is public.

**Waiting on the founder:**
1. Review the documents.
2. Decide D-007 (Notes.MD and repository visibility).
3. Approve the push.
4. Approve or amend the PROPOSED decisions.
5. Approve M1.

**Next agent should:** run the startup procedure, check `DECISIONS.md` for new approvals, and only then start M1. M1 needs a Base RPC host allowed in the build environment.

**Watch out for:**
- Market figures in earlier chats are old snapshots. Do not reuse them.
- The PoolManager `Swap` amounts may exclude the hook's tax. Verify against a real trace before computing volume.
