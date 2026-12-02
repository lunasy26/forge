---
name: security
description: Use to review the local change (the branch's diff against its base and uncommitted work, not a GitHub pull request) for security problems — before merging work that touches authentication, input handling, secrets, files, network or deserialization, or when the user asks for a security review.
argument-hint: "[base-branch or area]"
---

# forge:security

A general review looks for bugs; a security review looks for what an attacker can do with them. It needs a different mindset and a fixed checklist, because security gaps are rarely visible in the diff alone — they sit where untrusted input meets a dangerous sink. The reviewer must be at least as strong as the implementer, and every finding needs a concrete exploit scenario: "might be unsafe" is noise the user has to triage. Talk to the user in their language.

Scope: `$ARGUMENTS` — a base branch or an area (a directory, a feature) to concentrate on. Empty means the whole change.

## Steps

1. **Scope.** Find the base branch the same way `forge finish` does: the one the user named; otherwise `origin/HEAD` (`git rev-parse --abbrev-ref origin/HEAD`); otherwise the first existing branch from `git.protected_branches` in the profile (usually `main` or `master`); if none of these exists, ask the user. The base ref is `git merge-base HEAD <base branch>`. The change is `git diff <base>` plus untracked files from `git status --short`. Check its size with `git diff --stat <base>`.
2. **Dispatch.** Run `forge route reviewer` and call the agent named in `agent=` with the printed `model` and `effort`. Give it the base ref, the intent (`spec.md` from `forge state get artifacts.spec` if there is an active task, otherwise the user's description) and the absolute path of `checklist.md` next to this file, and ask it to go through the checklist item by item. For diffs over ~800 lines, split by area and run reviewers in parallel.
   In parallel, if the project already has a dependency audit tool, run it read-only: `npm audit`, `pnpm audit`, `yarn audit`, `pip-audit`, `cargo audit` or `govulncheck`. Use one only if it is installed or configured, never install anything, and tell the user that it may contact the network. Treat its output as leads to verify (is the vulnerable code reachable?), not as findings.
3. **Verify.** For every blocker and major, trace the exploit yourself or with a `scout`: where the input comes from, whether anything on the way validates it, what the sink does. Drop what doesn't hold.
4. **Record.** Write the confirmed findings to `.forge/work/<slug>/security.md` (or `.forge/work/security.md` without an active task). Like `review.md` it is local working material for this session and stays in `.forge/work/`, and it may describe live weaknesses, so never move it into the repository.
5. **Present** the findings by severity, each with its exploit scenario, and ask the user which to fix. Fixes go through implementer tasks; afterwards re-check only the areas that changed. If you found nothing, say what you checked rather than only "looks fine".

This skill changes no code and no state by itself. A secret found in the diff is already a leak once it is pushed: tell the user to rotate it, not just to delete the line.
