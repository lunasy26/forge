// SubagentStop: append a stop record (duration, tokens, tool calls from the subagent transcript) to
// .forge/log/agents.jsonl. Never prints a decision: that would interfere with Claude Code's own handling.
import { existsSync } from 'node:fs';
import { appendAgentRecord, stopRecord } from '../lib/agents.mjs';
import { profilePath } from '../lib/profile.mjs';
import { runHook } from '../lib/util.mjs';

runHook('subagent-stop', async (input, root) => {
  if (!existsSync(profilePath(root))) return null; // forge is not set up here: leave no files behind
  const rec = stopRecord(input);
  if (rec) appendAgentRecord(root, rec);
  return null;
});
