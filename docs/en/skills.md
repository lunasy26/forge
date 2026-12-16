**English** · [Русский](../ru/skills.md)

← [README](../../README.md)

# Skills

Skills are Claude Code [skills](https://code.claude.com/docs/en/skills) shipped with the plugin; heavy work goes to roles through [`forge route`](routing.md#how-skills-dispatch-a-role).

**On this page:**

- [`/forge:init`](#forgeinit)
- [`/forge:mode`](#forgemode)
- [`/forge:grill`](#forgegrill)
- [`/forge:plan`](#forgeplan)
- [`/forge:execute`](#forgeexecute)
- [`/forge:tdd`](#forgetdd)
- [`/forge:debug`](#forgedebug)
- [`/forge:docs`](#forgedocs)
- [`/forge:review`](#forgereview)
- [`/forge:security`](#forgesecurity)
- [`/forge:release`](#forgerelease)
- [`/forge:finish`](#forgefinish)
- [Plan task format](#plan-task-format)
- [Limitations](#limitations)

## `/forge:init`

- **Invoked by:** the user only.
- **Artifacts and state:** `.forge/profile.json`, `.forge/profile.schema.json`, `.git/info/exclude`.

[Detects the stack](profile.md#stack-detection), agrees on and writes the profile, runs `forge doctor`, then `forge docs`: on `missing-root` offers `/forge:docs`, on `missing-shim` — `forge docs --fix`. If `forge init` proposed a [`release` section](releases.md#turning-it-on), says why and offers to create a missing `CHANGELOG.md`. Asks two questions in one message. Where specs and plans live: locally in `.forge/work/` (the default) or in the repository (`docs/specs/`, `docs/plans/`, committed with the code); `forge init` already proposes the repository layout when those directories exist. The answer becomes `forge init --work local|docs`. How to treat TDD: `required` (tests first, and a [reminder at the end of a turn](hooks.md#tdd-reminder) when code changed without tests), `encouraged` (the default) or `off`. The answer becomes `forge init --tdd off|encouraged|required` and lands in [`tdd`](profile.md#profile-fields).

## `/forge:mode`

- **Invoked by:** the user only, as `/forge:mode [eco|normal|max]`.
- **Artifacts and state:** `mode` in `.forge/state.json`.

Shows or switches the [mode and its table](routing.md#models-by-mode).

## `/forge:grill`

- **Invoked by:** the user only, as `/forge:grill [idea, spec path or topic]`.
- **Artifacts and state:** none — it writes no files and changes no state.

An interview about a plan before `/forge:plan`: one question at a time, branch by branch through the decision tree, until everything that changes the design is settled. Each question says why it matters and gives a recommended answer, so a "yes" is enough. What the code can answer it finds out through `scout` instead of asking. With no argument it takes the idea from the conversation or the active task's spec. It ends with a list of decisions with reasons, assumptions and open questions, then offers `/forge:plan` (which uses the decisions in place of its own questions and writes them into the spec) or, when a spec already exists, an update of its decisions — only with the user's OK. `/forge:plan` itself offers `/forge:grill` for tier 3 work and when three questions aren't enough.

## `/forge:plan`

- **Invoked by:** the model (a feature or a change across several files) or the user.
- **Artifacts and state:** the spec and the plan at the paths of the profile's [`work`](profile.md#profile-fields) (by default `.forge/work/<slug>/spec.md` and `plan.md`, out of git), which the skill gets from `forge work <slug>`; `task.slug`, `stage: plan`, `tier` 2 (3 if [`risky_paths`](profile.md#profile-fields) are touched), `artifacts.spec`, `artifacts.plan`.

Context through `scout`, up to three questions (after [`/forge:grill`](#forgegrill) only about what it left open), a spec of up to ~40 lines, a task plan with [roles](routing.md#roles), checks and groups for parallel runs ([format](#plan-task-format)); waits for a yes.

## `/forge:execute`

- **Invoked by:** the model or the user.
- **Artifacts and state:** `[x]` marks in `plan.md`; `stage: execute`, then `review`.

Ready tasks go to roles through `forge route`. A subagent costs time (it re-reads the files, the brief and the report lose detail, parallel agents share rate limits and the CPU), so the skill does a small task itself (a few lines in files it has already read, a `mechanic` task with exact instructions), gives several small ones to one agent in sequence, and runs in parallel at most three substantial tasks with disjoint files. Each agent runs only its task's `check`, not the whole suite: the full run happens once, at the end. A task is ticked only after its `check` passed (if the report doesn't show it, the skill runs it itself); the [retry ladder](routing.md#retry-ladder); at the end `forge verify` and `forge:review` (always at tier 3, at tier 2 unless the user declined).

## `/forge:tdd`

- **Invoked by:** the model (implementing or changing behaviour when `tdd` is `encouraged` or `required`) or the user.
- **Artifacts and state:** none — it writes no files and changes no state.

The test-first cycle, one behaviour at a time: red (the smallest test, run, must fail for the right reason: an assertion about the behaviour, not a syntax error or a broken import), green (the minimal code that passes), refactor (with the tests green). It reads [`tdd`](profile.md#profile-fields) first: `off` imposes nothing, `encouraged` follows the cycle wherever it is practical, `required` also means a [reminder at the end of a turn](hooks.md#tdd-reminder). New tests go next to the existing ones and must match [`test_paths`](profile.md#profile-fields), otherwise forge doesn't see them as tests. Code that resists a unit test (UI glue, external services) gets the nearest testable seam or a thin untested layer, said out loud. A bug fix starts with a failing test. The report shows the red output next to the green. The [`implementer`](routing.md#roles) follows the same cycle when `tdd` is not `off` and includes the failing-test output in its report.

## `/forge:debug`

- **Invoked by:** the model (the cause of a bug is unclear, or a check still fails after a fix attempt) or the user, as `/forge:debug [symptom or failing command]`.
- **Artifacts and state:** none — it writes no files and changes no state.

Evidence between the symptom and the change: reproduce (the exact failing command, the full error, a repeat run to see whether it is deterministic), minimise (the smallest case that still fails), ranked hypotheses tested one by one with evidence (a log line, a focused run, a comparison with a working case, `git bisect` if it used to work), no fix until the cause is shown. Then a test that fails for exactly this reason (see [`/forge:tdd`](#forgetdd)), the fix of the cause rather than the symptom, `forge verify` and removal of every temporary probe. After two failed fix attempts it stops and hands the task to the [`debugger`](routing.md#roles) role (`forge route debugger`) with both logs, the minimal reproduction and what is already ruled out. It ends with four things: the cause, the evidence, the fix and the test that guards it.

## `/forge:docs`

- **Invoked by:** the model or the user.
- **Artifacts and state:** `AGENTS.md`/`CLAUDE.md` files, a backup; doesn't change the state.

Creates, migrates and splits [agent files](agent-docs.md#layout) by the "AGENTS.md is the source, CLAUDE.md imports it" layout (create, move from the root `CLAUDE.md` or other tools' rule files, split long ones, fix links). Starts with `forge docs --json`, reads the files itself, explores areas through `scout`; shows a draft and writes nothing without a yes. Before editing, copies the affected files to `.forge/work/docs-backup/<time>/` (in git, when `.forge/work/` isn't ignored, to `<git-common-dir>/forge-docs-backup/<time>/`), moves text verbatim and checks that no line was lost.

## `/forge:review`

- **Invoked by:** the model or the user.
- **Artifacts and state:** `.forge/work/<slug>/review.md` (without an active task — `.forge/work/review.md`); `stage: review`.

The base is `git merge-base` with a protected branch; reviewer through `forge route` (a diff over ~800 lines — several in parallel, by area); re-checks blocker and major findings; shows findings by severity and asks what to fix — or, when the profile sets [`review.fix`](profile.md#profile-fields), fixes them without asking: all of them (`all`) or only blockers and majors (`blocking`). With a `release` section the reviewer also flags a user-visible change with no `[Unreleased]` entry. For tier 3 work or when the diff touches [`risky_paths`](profile.md#profile-fields), a second reviewer runs in parallel over the [security checklist](#forgesecurity), and its confirmed findings join `review.md`. At its record step it runs `forge state set stage review review.done true`: that is how the [review reminder](hooks.md#review-reminder) in `Stop` learns the work was reviewed.

## `/forge:security`

- **Invoked by:** the model (before merging work that touches authentication, input handling, secrets, files, network or deserialization) or the user, as `/forge:security [base-branch or area]`.
- **Artifacts and state:** `.forge/work/<slug>/security.md` (without an active task — `.forge/work/security.md`); it stays in `.forge/work/` even when specs and plans are kept in the repository, because it may describe live weaknesses. The state doesn't change.

A security review of the local change (the branch's diff against its base and uncommitted work, not a GitHub pull request): the base is found as in [`/forge:review`](#forgereview), the [`reviewer`](routing.md#roles) role goes through `checklist.md` next to the skill (injection, authentication and sessions, authorization and IDOR, secrets, files and paths, and more) and reports only findings with a concrete exploit scenario. If the project already has a dependency audit tool (`npm audit`, `pnpm audit`, `yarn audit`, `pip-audit`, `cargo audit`, `govulncheck`) and it is installed, the skill runs it, tells you that it may contact the network and treats the output as leads to verify; it never installs anything. Blocker and major findings are traced to the exploit before they are recorded; it shows them by severity and asks what to fix. It changes no code itself. A secret found in the diff is already a leak once pushed: the skill says to rotate it.

## `/forge:release`

- **Invoked by:** the model (when you ask to release) or the user.
- **Artifacts and state:** the changelog, version files, a commit and a tag; doesn't change the state.

Releases a project with a `release` section: `forge release --check`, a read of `[Unreleased]` with proposed wording fixes, the level with you, `forge release <level> --yes`, then a push only after you agree; steps specific to the project (a GitHub release, publishing, deployment) only if documented and only with your explicit approval. See [Release flow in Claude](releases.md#release-flow-in-claude).

## `/forge:finish`

- **Invoked by:** the model (when you say the branch is done — merge it, open a pull request) or the user.
- **Artifacts and state:** a merge, a push or a pull request — each only after you agree; `stage: finish`, then `forge state reset`.

Wraps up a finished branch: `git fetch` (when there is a remote), then [`forge finish`](cli.md#forge-finish) — a clean tree, the full check over the files of the branch, a base that hasn't moved and a local base that isn't behind its upstream (if it is, the skill offers to update it and checks again), a changelog entry when there is a `release` section, and the exact commands for the flow in [`git.flow`](profile.md#profile-fields). What blocks gets fixed first (a failing check is fixed, not skipped); the warnings are put to you. If `git.flow` is not set, the skill asks how the project works and offers to save the answer. It runs the printed commands one group at a time, each after your OK: the merge, the push, deleting the branch; or the push of the branch and the pull request with a title and body drafted from the spec. A push refused by forge's guard (a protected base) is reported, not worked around. At the end the task's state is reset.

## Plan task format

```markdown
- [ ] T1 <imperative title>
  role: implementer
  files: src/a.ts, src/a.spec.ts
  check: npm test -- a.spec
  depends: -
```

`role` is `implementer`, `mechanic`, `senior`, `scout` or `researcher`; `senior` is at most a third of the plan's tasks. Agents don't commit, push or switch branches — git stays with the main session.

## Limitations

- The hooks don't block on `risky_paths` and task tiers: the skills choose the process by them, and `Stop` only [reminds about a review](hooks.md#review-reminder). `tdd` is a hint, except that `required` also turns on the [reminder at the end of a turn](hooks.md#tdd-reminder). How the skills call roles is covered in [routing limitations](routing.md#limitations).
