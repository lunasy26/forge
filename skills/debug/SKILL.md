---
name: debug
description: Use when a bug's cause is unclear, or a check still fails after a fix attempt — before trying another fix.
argument-hint: "[symptom or failing command]"
---

# forge:debug

Guessing again is what got here. A fix applied before the cause is shown either misses, or hides the bug until it returns somewhere else. This skill puts evidence between the symptom and the change, and makes the bug leave a test behind.

Subject: `$ARGUMENTS`. If it is empty, use the failure from the conversation or the last failing `forge verify` output.

## Steps

1. **Reproduce.** Run the exact failing command and read the full error, not just the last line: the first error is often the cause and the rest is fallout. Run it more than once to learn whether it is deterministic. If you can't reproduce it, say so and gather evidence (logs, versions, environment, the reporter's exact steps) instead of fixing something you can't observe.
2. **Minimise.** Cut the input, the test or the command down to the smallest one that still fails. Every piece you remove is a suspect ruled out, and a small case makes each later experiment fast.
3. **Hypothesise.** List the candidate causes and rank them by likelihood times cost to check. Test the cheapest one that tells the candidates apart, with evidence: a log line, a probe or debugger print, a focused run, a comparison with a working case (another input, another environment, the last good commit). If it used to work, `git bisect` finds the change that broke it. Revert an experiment that didn't pan out; don't stack speculative edits. No fix until the cause is shown — if the evidence fits two causes, run one more experiment, don't pick one.
4. **Capture.** Write a test that fails for exactly this reason, as in forge:tdd, and watch it fail. If the profile's `tdd` is off, still prefer a test; where one is impractical, keep a reproducible command and say why. A bug without a guard comes back.
5. **Fix the cause**, not the symptom, with the smallest change that does it. Swallowing the error, special-casing the failing input or adding a retry hides the cause. If the right fix is large or risky, stop and propose it to the user instead.
6. **Verify.** Run the new test and see it pass, then the project check (`forge verify`). Remove every temporary probe and debug print; check `git diff` for leftovers.
7. **Escalate.** After two failed fix attempts, stop trying variations. Run `forge route debugger` and call the agent named in `agent=` with the printed `model` and `effort`. Give it both failure logs, the minimal reproduction and what you already ruled out, so it doesn't redo your work.

## Finish

Tell the user four things: the cause, the evidence that shows it, the fix, and the test that guards it. If the cause stayed unproven or the bug is not reproducible, say that plainly rather than presenting a guess as a diagnosis.
