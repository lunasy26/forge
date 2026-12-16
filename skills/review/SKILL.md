---
name: review
description: Use to review a finished local change (the branch's diff against its base and uncommitted work, not a GitHub pull request) before it is committed or merged — after forge:execute, for any risky (tier 3) work, or when the user asks for a review of the current changes.
---

# forge:review

A reviewer at least as strong as the implementer catches what the implementer couldn't see. Findings that don't survive a second look waste the user's time, so verify before presenting.

## Steps

1. **Scope.** Find the base branch the same way `forge finish` does: the one the user named; otherwise `origin/HEAD` (`git rev-parse --abbrev-ref origin/HEAD`); otherwise the first existing branch from `git.protected_branches` in the profile (usually `main` or `master`); if none of these exists, ask the user. The base ref is `git merge-base HEAD <base branch>`. The change is `git diff <base>` plus untracked files from `git status --short`. Check its size with `git diff --stat <base>`.
2. **Dispatch the reviewer.** Run `forge route reviewer` and call the agent named in `agent=` with the printed `model` and `effort`. Give it the base ref and the intent: `spec.md` from `forge state get artifacts.spec` if there is an active task, otherwise the user's description of the change. Say whether `.forge/profile.json` has a `release` section (a changelog is kept), so the reviewer also checks that user-visible changes have an `[Unreleased]` entry. For diffs over ~800 lines, split by area and run reviewers in parallel.
   For tier 3 work (`forge state get tier`) or when the diff touches the profile's `risky_paths`, also run the security pass: a second reviewer, dispatched in parallel with the same base ref and intent and the absolute path of `checklist.md` (`skills/security/checklist.md` in the plugin, next to this skill's directory), asked to go through it.
3. **Verify findings.** For every blocker and major, check the cited code yourself or with a `scout`. Drop anything that doesn't hold up. Merge the security reviewer's findings into the list; they get the same treatment and go to review.md too.
4. **Record.** Write the confirmed findings to `.forge/work/<slug>/review.md` (or `.forge/work/review.md` without an active task). It stays in `.forge/work/` even when the profile's `work` keeps specs and plans in the repository: review notes are working material for this session, not a record of decisions. Then run `forge state set stage review review.done true`. `review.done` is how the Stop hook learns that this work was reviewed: without it, the hook's reminder for risky paths and tier 3 asks for a review that already happened. `stage` alone can't say that, because forge:execute sets it before the review runs.
5. **Present and fix.** Show the findings by severity, then act on `review.fix` in `.forge/profile.json` (missing means `ask`). It exists so a user who always gives the same answer sets it once instead of being asked after every review.
   - `ask` — ask the user which to fix. If the answer is a standing rule rather than a pick for this change ("fix everything, minor too", "only blockers and majors"), offer to save it as `review.fix` (`all` or `blocking`) so the question doesn't come back.
   - `all` — fix every confirmed finding, minor included, without asking; say in one line that the profile's `review.fix` chose this.
   - `blocking` — fix blockers and majors without asking; list the minor findings as left unfixed, and fix them only if the user asks.

   Under any setting, ask about a finding whose fix needs the user's call — a trade-off, a change to the intent or scope, or more than one reasonable fix. With nothing to fix there is nothing to ask. Fixes go through implementer tasks; afterwards re-review only the areas that changed. Findings from that re-review follow the same setting, but stop after that second round: show what is still open and ask, rather than looping.
