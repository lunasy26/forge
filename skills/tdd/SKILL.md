---
name: tdd
description: Use when implementing or changing behaviour in a project whose profile sets `tdd` to encouraged or required, or when the user asks for test-first work.
---

# forge:tdd

A test written after the code usually describes what the code does, not what it should do — and it passes by construction. Writing it first, and watching it fail, is the only proof that the test can fail at all and that it checks the behaviour you meant. This skill is that cycle.

First read `tdd` in `.forge/profile.json` (missing means `encouraged`). `off` — don't impose test-first; write tests as the task's check requires. `encouraged` (the default) — follow the cycle wherever it is practical. `required` — follow it, and expect a reminder at the end of a turn that changed source files without touching a test file.

## The cycle

Work one behaviour at a time; a bigger step hides which change made the test pass.

1. **Red.** Write the smallest test for the next behaviour and run it. It must fail for the right reason: an assertion about the behaviour (wrong value, missing result), not a syntax error, a bad import or a broken fixture. Read the failure message — if it isn't the one you expected, fix the test, not the code. A test that passes before the code exists proves nothing: it checks something already true, or nothing at all.
2. **Green.** Write the minimal code that makes the test pass, and run it. Minimal means no speculative branches or options the tests don't ask for; the next test will ask for them if they are needed.
3. **Refactor.** With the tests green, clean up names, duplication and structure — in the code and in the test. Run the tests again after each change; a red run means the refactor broke something, so undo it.

Then take the next behaviour and repeat.

## Where tests go

Follow the project's conventions: look at where existing tests live and how they are named, and put new ones next to them. The profile's `test_paths` globs (defaults: `test/**`, `tests/**`, `**/__tests__/**`, `**/*.test.*`, `**/*.spec.*`, `**/*_test.*`, `**/test_*.*`) are how forge recognises a test file, so a test outside them looks like no test at all.

## When testing is hard

Some code resists a unit test: UI glue, calls to external services, config and build files. Say so, and don't skip the test silently. Test the nearest seam instead (the function the handler calls, the parsing of the response) or extract the logic into a function that can be tested, leaving only a thin untested layer. If nothing practical is left, name what is unverified and how it was checked by hand.

## Bug fixes

A bug fix starts with a failing test that reproduces the bug, so it fails before the fix and passes after, and the bug can't return unnoticed. forge:debug uses the same step to capture a bug once its cause is shown.

## Required mode

With `tdd: required`, the `Stop` hook reminds once when a turn changed source files but no test file. Answer it with a test, or with an honest reason why none applies (docs-only change, config, a refactor already covered by existing tests, and which tests cover it). Don't add an empty or trivial test to silence it.

## Report

Show the red evidence along with the green: the failing output before the code, and the passing output after. Without the first, "the tests pass" says little.
