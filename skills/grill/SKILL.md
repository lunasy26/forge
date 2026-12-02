---
name: grill
description: Interview the user about a plan, design or idea one question at a time until every decision it depends on is settled, then hand the decisions to forge:plan. Use when the user runs /forge:grill.
argument-hint: "[idea, spec path or topic]"
disable-model-invocation: true
---

# forge:grill

forge:plan asks at most three questions and writes down assumptions for the rest. That is the right default, but on a large feature or tier 3 work a wrong assumption costs a redone plan. This skill trades the user's time for certainty: it walks the decision tree branch by branch until nothing that changes the design is left open. The user asked for it, so be thorough rather than brief — but never ask what you can find out yourself. Talk to the user in their language.

Subject: `$ARGUMENTS`. If it is empty, use what the user described in the conversation; if there is an active task (`forge state get task`), its spec (`forge state get artifacts.spec`) is the subject. If there is still nothing to grill, ask for the idea in one line and stop.

## Dispatching a role

Run `forge route scout`, then call the agent named in `agent=` with `model` and `effort` set to the printed values.

## Steps

1. **Map the tree.** Read the subject and list for yourself the decisions it depends on: scope, behaviour at the edges, data and contracts, failure handling, migration and compatibility, how it will be checked. Order them so that answers higher up can remove branches lower down. Don't show the whole list — it reads as a questionnaire, and many items will disappear.
2. **Facts first.** Whatever the codebase can answer (how a thing works now, what calls it, which conventions exist), find out with scouts — in parallel, one per area — instead of asking. Ask the user only what is theirs to decide: intent, priorities, trade-offs, what is acceptable.
3. **One question per message.** For each open decision:
   - say in a line why it matters (what goes wrong if it's decided the other way);
   - give your recommended answer with a one-line reason, and the realistic alternatives, so the user can answer "yes";
   - if the answer opens new branches, follow them before moving on; if it closes branches, drop them silently.
   Don't bundle questions, and don't move on while an answer is vague — ask the narrower follow-up. If the user says "you decide" or "skip", take your recommendation and record it as an assumption.
4. **Challenge, don't just collect.** When an answer contradicts an earlier one, the code or the spec, say so and ask which wins. When the user's plan has a simpler alternative that meets the same goal, offer it once.
5. **Stop when the tree is settled** — every branch that changes the design has an answer or a recorded assumption. Say plainly that you are done; don't invent questions to keep going, and if the user stops early, say what is still open.
6. **Hand off.** Summarize as a compact list: decisions, each with a one-line reason; assumptions; open questions, if any. Then:
   - with no spec yet — offer forge:plan; it uses this list in place of its own clarifying questions and writes the decisions into the spec, so they survive compaction;
   - with an existing spec — offer to update its decisions and acceptance criteria; edit it only after the user's OK.

This skill writes no files and changes no state on its own.
