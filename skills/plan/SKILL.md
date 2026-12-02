---
name: plan
description: Use before writing code for a feature or any change that spans several files or modules, or when the user asks for a plan. Produces a short spec and a task plan at the paths from the profile's `work` (by default .forge/work/<slug>/) that forge:execute can run. Skip it for one-file fixes, typos and questions.
---

# forge:plan

A written plan with checkable tasks keeps multi-file work from drifting, and lets cheaper models implement tasks in parallel while this session keeps a small context.

## Dispatching a role

Whenever this skill says "dispatch <role>": run `forge route <role>`, then call the agent named in `agent=` with `model` and `effort` set to the printed values. If `agent=main`, do that part yourself.

## Steps

In Claude Code's plan mode files can't be written: do steps 1–4 in your head, present the spec and the task list through ExitPlanMode, and once the user approves, write both files (steps 3–4) and record state (step 5) before executing.

1. **Gather context cheaply.** Dispatch `scout` with focused questions — one scout per independent area, in parallel. When the work depends on a library or external API, check its docs for the version in use with `researcher` (`forge route researcher`: the scout agent with a stronger model, since tangled docs across versions trip up a weak one). Don't read many files yourself; you need conclusions, not file contents.
2. **Clarify.** Ask the user only questions whose answers change the design — at most three, in one message. If nothing blocks you, state your assumptions instead of asking. If /forge:grill already ran in this conversation, its decisions replace this step — ask only about what it left open. For tier 3 work, or when you'd need more than three questions, offer /forge:grill in one line instead of guessing.
3. **Spec.** Pick a kebab-case slug, run `forge work <slug>` and write the spec to the printed `spec` path, at most ~40 lines: goal, in scope / out of scope, decisions with one-line reasons, acceptance criteria. When that path is inside the repository, the spec and plan are committed with the change as a record of decisions — write them for a reader who wasn't in the session, and never delete them afterwards.
4. **Plan.** Write the plan to the printed `plan` path with tasks in exactly this format:

   ```markdown
   - [ ] T1 <imperative title>
     role: implementer
     files: src/a.ts, src/a.spec.ts
     check: npm test -- a.spec
     depends: -
   ```

   - `role` is `implementer`, `mechanic` (mechanical edits with exact instructions), `senior`, `scout` (find things in the codebase) or `researcher` (library or external API docs).
   - Use `senior` (a stronger model, same agent as implementer) when any of these holds — a subtle mistake there is costly and tests won't catch it:
     - correctness is hard to test: concurrency, retries and idempotency, caches, state machines, equipment protocols, time and time zones;
     - the task changes a contract others rely on: public API, DB schema together with its code, a refactor across several layers;
     - its files fall under the profile's `risky_paths` (tier 3);
     - the area has no tests, so `check` can't catch logic errors.
   - `senior` is the exception: if more than a third of the tasks carry it, the tasks are too big or too vaguely described — split them.
   - Each task fits in one implementer run — roughly five files or fewer.
   - Every task has a `check` command that proves it is done. Keep it narrow — the task's own tests, such as one test file — not the whole suite: forge:execute runs the full suite once at the end, and full suites in parallel tasks slow each other down.
   - Tasks with disjoint `files` and no dependency between them can run in parallel; say which groups in a line at the top of the plan. Parallel pays off only for substantial tasks: don't split work into many tiny tasks just to parallelize — each dispatch re-reads its files from scratch.
   - If `.forge/profile.json` has `"tdd": "required"`, test tasks come before the tasks that implement the behaviour.
5. **Record state** in one command:
   `forge state set task.slug <slug> stage plan tier 2 artifacts.spec '<spec>' artifacts.plan '<plan>'` with the exact paths `forge work` printed.
   Use `tier 3` instead if the work touches the profile's `risky_paths` (migrations, auth, CI and the like).
6. **Get a go-ahead.** Show the user the task titles with roles and parallel groups, and ask before executing. When they agree, use forge:execute.
