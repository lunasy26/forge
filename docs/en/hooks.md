**English** · [Русский](../ru/hooks.md)

← [README](../../README.md)

# Hooks

Each hook is `node hooks/<name>.mjs`: it reads the event JSON on stdin and writes its answer to stdout. Hook events and output fields are described in the Claude Code [hooks reference](https://code.claude.com/docs/en/hooks). The two `PreToolUse` guards have their own page: [Guards](guards.md).

**On this page:**

- [Hook table](#hook-table)
- [Fail-open and fail-closed](#fail-open-and-fail-closed)
- [Session start context](#session-start-context)
- [Format and lint](#format-and-lint)
- [Verification on Stop](#verification-on-stop)
- [Reminders at the end of a turn](#reminders-at-the-end-of-a-turn)
- [Subagent metrics](#subagent-metrics)
- [Message language](#message-language)
- [Limitations](#limitations)

## Hook table

| Event | Matcher | Script | What it does | Timeout, s |
|---|---|---|---|---|
| `SessionStart` | `startup\|resume\|clear\|compact\|fork` | `session-start.mjs` | [Short context](#session-start-context): mode, tier, checks, active task, after `compact`/`resume`/`fork` the next plan task and skill, warnings, a line about the root agent files | 10 |
| `PreToolUse` | `Bash\|PowerShell` | `pre-bash.mjs` | [Bash guard](guards.md#bash-guard) or, for the PowerShell tool, [PowerShell guard](guards.md#powershell-guard): git and recursive delete (`rm -r`, `Remove-Item -Recurse`): `deny` or `ask` with a reason | 10 |
| `PreToolUse` | `Edit\|Write\|MultiEdit\|NotebookEdit` | `pre-edit.mjs` | [File guard](guards.md#file-guard): `deny` for `protected_files` | 10 |
| `PostToolUse` | `Edit\|Write\|MultiEdit\|NotebookEdit` | `post-edit.mjs` | Appends the path to the [edit journal](state.md#edit-journal) `.forge/edits.jsonl`; does nothing without a profile | 10 |
| `PostToolUse` | `Agent\|Task` | `post-agent.mjs` | [Subagent metrics](#subagent-metrics): a `dispatch` line — the agent, the requested `model` and `effort`, the mode; does nothing without a profile | 10 |
| `SubagentStop` | — | `subagent-stop.mjs` | [Subagent metrics](#subagent-metrics): a `stop` line — time, tokens and tool calls from the subagent's transcript; does nothing without a profile | 10 |
| `PostToolBatch` | — | `post-batch.mjs` | [`format` and `lint`](#format-and-lint) on the files changed since the last run | 180 |
| `Stop` | — | `stop.mjs` | [`verify.steps`](#verification-on-stop) if there were edits since the last check; then, over one window of edits, the [reminder about agent files](agent-docs.md#agent-docs-reminder) (commands or structure changed), the [reminder about an empty `[Unreleased]`](releases.md#reminder-about-an-empty-unreleased) (only with a `release` section) the [reminder to add a test](#tdd-reminder) (only with `tdd: required`) and the [review reminder](#review-reminder) (`risky_paths` or tier 3 with no recorded review); the reasons go into one block | 600 |

What the guard hooks answer (silence, `deny` or `ask`) is described on the [Guards](guards.md) page.

## Fail-open and fail-closed

On an internal error a hook writes it to the log and exits with code 0 and no output (fail-open): a forge failure never blocks your work. The log is `.forge/log/errors.log` if the project has `.forge/`, otherwise `forge-errors.log` in the system temp directory; [`forge doctor`](cli.md#commands) shows the latest errors.

The exception is the guard hooks `pre-bash` and `pre-edit`: if the check itself breaks, they answer `ask` and write the error to the same log (fail-closed). The reason is `forge: internal error while checking the command (details in the forge error log) — cannot confirm it is safe. Confirm.` (for `pre-edit`: `forge: internal error while checking protected files (details in the forge error log) — cannot confirm the edit is allowed. Confirm.`). Unreadable JSON on stdin still means a silent exit: there is nothing to check.

## Session start context

On `startup`, `resume`, `clear`, `compact`, `fork`:

- no profile and not a git repository — nothing, not even the Superpowers warning (the hook exits right away);
- a git repository without a profile — one line suggesting `/forge:init`;
- with a profile — a line with the mode (from the state, otherwise from the profile), tier, verification steps, `on_stop` and a reminder about `forge route <role>`; in a linked worktree using the main checkout's profile, the line `Profile from the main checkout <path>…` ([Profile in a worktree](profile.md#profile-in-a-worktree)); when needed, lines about the active task (slug, stage, path to the plan), a failed last check, the number of [profile errors](profile.md#broken-profile) and ignored [`routing` overrides](routing.md#routing-overrides);
- on `compact`, `resume` and `fork` with an active task — right after the task line, a line [where to pick up](#where-to-pick-up-after-compaction);
- with a profile and no root `AGENTS.md` — the line `forge: no AGENTS.md: /forge:docs can create one.`; if there is a `CLAUDE.md` that doesn't import `AGENTS.md` (no `@AGENTS.md` line outside a code block) — `forge: CLAUDE.md does not import AGENTS.md: forge docs.`. Only these two files are checked, without walking directories; a `CLAUDE.md` that is a symbolic link to `AGENTS.md` counts as an import; with a correct pair there is no line;
- the [Superpowers warning](../../README.md#superpowers-conflict), if it is enabled — in a git repository, with or without a profile.

The whole text is cut to 600 characters.

### Where to pick up after compaction

After compaction the model keeps only a summary of the conversation and may lose track of which plan task it was on. So on `compact`, `resume` and `fork` (a forked session continues its conversation; not on `startup` or `clear`), when the [state](state.md#state-file) has `task.slug`, forge adds one line, for example:

```text
Where to pick up: next task T3 "Write the tests" (1/3 done); continue with forge:execute.
```

- **Next task** — from the plan at `artifacts.plan` (only from there, a path relative to the project root): the first `- [ ] T<n> <title>` line whose `depends:` tasks are all checked `[x]`, otherwise the first unchecked one; titles longer than 60 characters are shortened. If every task is checked — `all 3 plan tasks are checked`. Code blocks in the plan are skipped.
- **Skill for the stage** (`stage`): `spec` — `forge:plan`; `plan` — show the plan to the user and, after their go-ahead, `forge:execute`; `execute` — `forge:execute`; `review` — `forge:review`; `finish` — `forge:finish`; an empty stage — no hint.
- The plan is read once, fail-open: no `artifacts.plan`, no file, a directory, a file over 256 KB, a read error or a plan without tasks — the task part is dropped silently, the stage hint stays; with no hint either, there is no line.

## Format and lint

`PostToolUse` appends every edited file to the [edit journal](state.md#edit-journal) `.forge/edits.jsonl` — append only, so parallel hooks don't get in each other's way. `PostToolBatch` fires once after a batch of tool calls:

1. no profile, or neither [`commands.format`](profile.md#profile-fields) nor `commands.lint` — does nothing;
2. takes the files from the journal after the `lint_offset` cursor (unique, existing, inside the project) and moves the cursor;
3. runs `format`, then `lint`, until the first failure; the total budget is 150 s;
4. on failure returns `additionalContext`: the step, the command and up to 40 lines of output (head and tail). Claude gets it as context before its next step; the turn is not interrupted (`decision: "block"` on this event would stop the loop, and Claude would never see the reason).

`{files}` in a command is replaced with the shell-quoted list of files; `ext` keeps only files with those extensions; if no files are left, the step is skipped. A command without `{files}` runs as is, over the whole project, after every batch with edits. Commands run in the project root with `CI=1`, `FORCE_COLOR=0`, `NO_COLOR=1` through [a POSIX shell](#which-shell-runs-the-commands). Lint also works with [`verify.on_stop: "off"`](#verification-on-stop).

The context starts with `forge: after your edits` and ends with `Fix this before the next steps.`.

### Which shell runs the commands

Every command from the profile (`format`, `lint` and the [`verify.steps`](#verification-on-stop)) runs as `<shell> -c "<command>"`. On macOS and Linux the shell is `/bin/sh`. On native Windows it is Git Bash (`bash.exe` from Git for Windows), so commands written for a POSIX shell work there too. forge looks for it in this order, and the first hit wins:

1. the `CLAUDE_CODE_GIT_BASH_PATH` environment variable (the same one Claude Code uses), if the file exists;
2. `bin\bash.exe` in the Git installation next to `git --exec-path`;
3. `%ProgramFiles%\Git`, `%ProgramFiles(x86)%\Git`, `%LOCALAPPDATA%\Programs\Git` (the `bin\bash.exe` in each).

If Git Bash is not found, nothing runs under `cmd` or PowerShell instead, and the steps are **skipped, not failed**: a missing shell is a problem of the environment that the model cannot fix in its code. So neither `PostToolBatch` nor `Stop` blocks or sends Claude to fix anything, the failure streak and the escalation to the `debugger` role do not move, and the user gets one notice (shown once; remembered in `state.shell_missing_notified` until a verification run executes commands again): `forge: format, lint and the final check are skipped, there is nothing to run them with. Git Bash not found — install Git for Windows or set CLAUDE_CODE_GIT_BASH_PATH`. [`forge doctor`](cli.md#commands) shows which Git Bash was found.

## Verification on Stop

The `Stop` hook:

- does nothing without a profile, and while background subagents or workflows are still running — the check happens when they finish. With [`verify.on_stop: "off"`](profile.md#profile-fields) or empty `verify.steps` it skips only the check: the [reminders](#reminders-at-the-end-of-a-turn) still work;
- if the edit journal grew since the last check, runs `verify.steps` in order until the first failure, within a total budget of `verify.timeout_sec`. With `on_stop: "fast"` the `test` step is replaced with `test_fast`, if it is set and has something to check. Steps with `{files}` get the files changed since the last check;
- records the result in [`.forge/state.json`](state.md#state-file) (`verify`, `failures.verify_streak`): success resets the failure counter, a failure increments it. [`forge verify`](cli.md#commands) keeps the same counter. When there is no shell to run the steps ([Windows without Git Bash](#which-shell-runs-the-commands)) the check is skipped: `verify.ok` becomes `null`, the summary says `<step>: Git Bash not found, skipped`, the counter does not change, and the turn ends with the one-time notice instead of a block. The edit cursor `verify.edits_offset` does not move, so the edits made meanwhile are verified once Git Bash is there (the journal still rotates at its size limit, and the edits before that are then left out);
- on success the turn ends silently; on failure it answers `decision: "block"`: Claude gets the step, the command, up to 60 lines of output and an instruction to fix it or tell the user honestly that the check fails.

The block reason starts with `forge: the check before finishing failed.` and ends with `Fix it and finish again. If it cannot be fixed, tell the user honestly that the check fails.`.

### Failure streak

| Failures in a row | Behaviour |
|---|---|
| 1 | Doesn't let the turn end; shows Claude the output |
| 2 or more | The same, plus an instruction to hand the task to the [`debugger`](routing.md#roles) role (`forge route debugger`) together with the log |
| 3 or more, on a repeated stop (`stop_hook_active`) | Doesn't block: the user gets the message `forge: the check has failed N times in a row, so auto-verify is letting the session go. Step: …` |

If there are no new edits, but the last check failed and the user hasn't been told yet, the hook shows them a summary once: `forge: the last check failed (…)`. So a stop without new edits after a failure doesn't loop.

## Reminders at the end of a turn

After verification, `Stop` runs four one-shot reminders over one shared window of edits (the journal after the `docs.offset` cursor):

- the [agent docs reminder](agent-docs.md#agent-docs-reminder) — when the turn changed commands or project structure;
- the [reminder about an empty `[Unreleased]`](releases.md#reminder-about-an-empty-unreleased) — only with a `release` section in the profile, when code changed and `[Unreleased]` has no entries;
- the [TDD reminder](#tdd-reminder) — only with `tdd: required`, when code changed and no test did;
- the [review reminder](#review-reminder) — when files under `risky_paths`, or code at tier 3, changed and no review is recorded for this work.

If several fire, Claude gets one `block` with all the reasons, separated by a blank line. Verification comes first: after a failed check there is no reminder. The details — what counts as a change, what clears a reminder, when they stay quiet — are on the pages of the first two reminders; the third and the fourth are below.

### TDD reminder

It is on only when the profile has [`tdd: "required"`](profile.md#profile-fields); with `encouraged` and `off` the hook says nothing (there the [`/forge:tdd`](skills.md#forgetdd) skill gives advice, and a rule is something that is checked mechanically). It looks at the files edited in the window and sorts each one:

- **non-code** — documentation and configuration: `docs/**`, `*.md`, `**/*.md`, `.forge/**` (the non-test part of the built-in `release.ignore` list) and the built-in configuration list `.github/**`, `.claude/**`, `**/*.json`, `**/*.yml`, `**/*.yaml`, `**/*.toml`, `**/*.lock`, `**/*.ini`, `**/*.cfg`, `**/.gitignore`, `**/.gitattributes`, `**/.editorconfig`. Such files count neither as code nor as tests, even under `test/`: a note `test/README.md` or a fixture `test/data.json` is not a test, and a lone `package.json` or workflow edit asks for no test;
- **test** — matches [`test_paths`](profile.md#profile-fields) (by default `test/**`, `tests/**`, `**/__tests__/**`, `**/*.test.*`, `**/*.spec.*`, `**/*_test.*`, `**/test_*.*`);
- **source** — everything else.

If the window has at least one source file and no test file, the turn ends with a `block`. A test edited anywhere in the window clears it, and so does a change to documentation or configuration only. The reason names up to three source files, then `and N more`:

```text
forge: code changed in this task (lib/a.mjs, lib/b.mjs), but no test did, and the profile has tdd: required. Add or update a test that covers the change and run it, or tell the user why this change needs no test.
```

Claude answers with a test, or tells you honestly why this change needs none (documentation, configuration, a refactor that existing tests already cover). The reminder keeps no memory of its own: the window cursor moves to the end of the journal on every stop, so the same edits are never seen twice, and the next edits open a new window. After a failed check the cursor stays put, so the reminder comes with the next passing one (or at once when the check is off or skipped). Like the other reminders, it doesn't see changes made only through Bash.

### Review reminder

The task tier and [`risky_paths`](profile.md#profile-fields) are read by the `forge:plan` and `forge:review` skills; if the model forgets the skill, risky work would end without a review. The reminder fires when the window:

- changed a file under `risky_paths` — patterns match regardless of letter case, like [`protected_files`](guards.md#file-guard);
- or the task is tier 3 (`forge state get tier`) and changed code: a file outside `docs/**`, `*.md`, `**/*.md`, so the spec and plan of `/forge:plan` don't wake it.

Files in `.forge/` never count. The turn ends with a `block`. The reason names the risky files (or, when there are none and the tier is 3, the code files), then `and N more`:

```text
forge: this work changed risky paths (db/migrations/001.sql — risky_paths in the profile), and no review is recorded for it. Run /forge:review: for risky paths it adds the security pass. Or tell the user why this change needs no review.
```

**A recorded review.** At its record step [`/forge:review`](skills.md#forgereview) runs `forge state set stage review review.done true`. At the next stop the hook moves the `review.done` flag into its memory under the current work's key, and the reminder doesn't fire for this work again — fixes after the review included. The `review` stage can't serve for this: `forge:execute` sets it before the review.

**Once per piece of work.** With an active task the work key is the branch and the task's slug (`feature/x#auth`, on the default branch `main#auth`). Without a task it is the branch name, and on the default branch (`origin/HEAD`, otherwise `main`/`master`), on a detached `HEAD` and outside git `<branch|HEAD>@<commit>`, so once per commit there. The key goes into the `review.reminded` memory (the last 20) both when the reminder fires and when a review is recorded: once Claude has explained why no review is needed, later edits of the same work don't repeat it. A new branch, a new task from `/forge:plan` or, without a task, a new commit on the default branch is new work.

**While a plan is being executed** — stage `execute` with unchecked tasks left in the `artifacts.plan` plan — the reminder waits: the review comes at the end, and [`/forge:execute`](skills.md#forgeexecute) calls it itself at tier 3. At later stops it keeps waiting only while the plan makes progress: at least one more task checked since the last stop. The files it found wait in `review.pending` under the work's key and come back in the reason once the plan is finished or stops making progress, even if the last window has no risky edits. An `execute` stage left over from an abandoned plan holds the reminder back for one stop at most. A recorded review covers what waited too; files of other work (the branch or the task changed) are dropped.

`review.remind: false` turns it off ([profile](profile.md#profile-fields)); the hook binds a `review.done` flag to its work even while the reminder is off, so it can't cover other work later. Verification comes first, as for the other reminders. git (up to three short calls, one with an active task) runs only when the window calls for a review, something waits in `review.pending`, or a recorded review needs binding.

## Subagent metrics

So that the choice of role and model for a piece of work rests on data rather than a hunch, forge records every subagent call in `.forge/log/agents.jsonl` (the `log/` directory is already [excluded from git](profile.md#what-init-writes)). [`forge stats`](cli.md#commands) shows the summary.

A call is made of two events, joined by the agent id:

- **`PostToolUse` on `Agent`** (`Task` in older Claude Code) — a `dispatch` line: the agent (`subagent_type`), the requested `model` and `effort`, the model Claude Code resolved, forge's mode at the time of the call, whether it runs in the background, and the `description` cut to 80 characters. The prompt is not stored. This event carries no totals: agents run in the background by default.
- **`SubagentStop`** — a `stop` line: duration (from the first to the last timestamp in the subagent's transcript), model, tokens (input, cache write, cache read, output), the number of tool calls and model responses. With streaming one response is written as several transcript lines, so tokens are counted once per response. A transcript over 20 MB is not parsed — the line is written without tokens; parsing 20 MB takes about 100 ms, the usual few hundred kilobytes take single milliseconds. An event with neither an agent type nor a transcript is not written: such events also arrive for runs that no `Agent` call started, and there is nothing to say about them.

A call that does not run in the background (`web-fetch`, for example) counts as finished from its `dispatch` line alone: its `PostToolUse` arrives once the subagent has returned. `SubagentStop` may not arrive for such calls — then the run has no time or tokens, and `forge stats` says so below the table.

The metrics are computed right away rather than when `forge stats` runs: Claude Code deletes transcripts over time. At 1 MB the log is renamed to `agents.1.jsonl` (replacing the previous one), so the last 1–2 MB of records are kept. The events carry no role — `forge stats` infers it from the agent and the `model/effort` pair using the table of the mode the call ran in; see [`forge stats`](cli.md#forge-stats).

## Message language

forge shows its messages in English or Russian. Each hook and each CLI call picks the language once, at start, from the first source that gives an answer:

1. the `FORGE_LANG` environment variable (`en` or `ru`);
2. the [`language`](profile.md#profile-fields) field of the profile, if it is `en` or `ru` (`auto` means "keep looking");
3. your latest message in the session transcript (`transcript_path` of the hook event; the last 8 MB are read). Code blocks (including an unclosed one), pasted text (`<pasted_content>`), log and stack-trace lines, inline code and URLs are ignored, and only the first 16 KB is analysed; if Cyrillic makes up at least 0.3 of the remaining letters, the language is Russian, otherwise English. A message with fewer than 3 letters ("да", "ok") tells nothing, so your previous message is used, and if there is none the search goes on. What Claude Code writes itself is not your message: tool results, command wrappers, system reminders, background task notifications, the summary after compaction, `!` commands and their output, hook output, interruption markers and IDE context (opened file, selection); for a slash command its arguments count;
4. `lang` in the [state](state.md#state-file): the `Stop` hook stores the language of your latest message there (only in a project with a profile), and the CLI, which has no transcript, reads it. The hooks use it too when the session has no message of yours yet (the first event of a new session);
5. the system locale: `LC_ALL`, `LC_MESSAGES` or `LANG` starting with `ru` gives Russian;
6. English.

An unknown value in `FORGE_LANG` or in `language` is skipped as if it were not set.

What is translated: CLI output (including `forge init` notes and the `forge doctor` report), the reasons of the guard hooks, the context and reasons of the other hooks, profile validation errors, the issues of [`forge docs`](agent-docs.md#issue-codes) and [`forge release --check`](releases.md#changelog-checks). What is not: the error log `.forge/log/errors.log` (always English), data that forge quotes (command output, file paths, changelog entries, the profile's own text), and the skills and agents, which are written in English: Claude answers in your language anyway.

The messages quoted on the English pages are the English ones; the Russian pages quote the Russian ones. How to add a message is on the [Development](development.md#adding-a-message) page.

## Limitations

- The [edit journal](state.md#edit-journal) is written only by edit tools. Changes made only through Bash (code generation, `sed -i`, `git apply`) trigger neither [lint](#format-and-lint) nor [verification at the end of a turn](#verification-on-stop). The reminders have the same blind spot (see the limitations of [agent files](agent-docs.md#limitations) and [releases](releases.md#limitations)).
