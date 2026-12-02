---
name: execute
description: Use to carry out an approved forge plan (the one in `forge state get artifacts.plan`) task by task with role subagents, or when the user says to go ahead and implement the plan.
---

# forge:execute

Implementing through role subagents keeps this session's context small and uses the cheapest model that fits each task. Your job here is coordination and verification; type code yourself only for the small tasks below.

## Dispatching a role

Run `forge route <role>`, then call the agent named in `agent=` with `model` and `effort` set to the printed values.

## When a subagent pays off

A dispatch has a fixed cost: the agent starts with an empty context and re-reads the files you already know, the brief and the report each lose detail, and parallel agents share the account's rate limits and this machine's CPU. For a small task that cost is larger than the work, and parallel runs end only when the slowest agent does. So:

- **Inline** — do the task yourself, then run its check, when it is a few lines in files already in your context, or a `mechanic` task whose instructions you can apply as written.
- **Batch** — several small ready tasks go to one agent, which does them one after another; route by the strongest role among them.
- **Parallel** — only for substantial tasks with disjoint files, at most three agents at once; queue the rest.

## Steps

1. Get the plan path with `forge state get artifacts.plan`, read the plan, and run `forge state set stage execute`.
2. Pick the ready tasks: unchecked, with all dependencies checked. Decide inline, batch or parallel as above; send parallel agent calls in one message.
3. For each dispatched task, give its role: the task text, files, check command, the relevant excerpt of the spec (`forge state get artifacts.spec`), the profile's `tdd` setting, and — when running in parallel — which files the other tasks own so it stays out of them. Tell it to run only the task's check, not the whole test suite or `forge verify`: several full suites at once fight for the CPU and each runs slower than one alone. The full suite runs once, in step 6. If a task's check is the whole suite, narrow it to the task's own tests before dispatching.
4. When a report comes back, don't take "done" on faith. If the report doesn't show the check command passing, run the check yourself. Mark the task `[x]` in the plan only after its check passes. If the plan is inside the repository, the `[x]` marks are part of the change and get committed with it.
5. **Failures.** Re-dispatch once one step up the ladder, with the failure output — a stronger model sees what the weaker one missed: `mechanic` → `implementer`, `implementer` → `senior`, `senior` → `senior` (nothing stronger; the log is the new input). Any other role (e.g. `scout`) retries the same role once. If it fails again, dispatch `debugger` with both failure logs. If the debugger can't fix it, stop and tell the user what is blocked and why.
6. When every task is checked, run `forge verify`. Then `forge state set stage review`, and use forge:review — always for tier 3, and for tier 2 unless the user said to skip it.
7. Tell the user what was done: tasks with their status, anything left open.
