// PostToolUse(Agent|Task): append a dispatch record (agent, model, effort, mode) to .forge/log/agents.jsonl.
// Prints nothing and never stores the prompt.
import { existsSync } from 'node:fs';
import { appendAgentRecord, dispatchRecord } from '../lib/agents.mjs';
import { loadProfile, profilePath } from '../lib/profile.mjs';
import { loadState } from '../lib/state.mjs';
import { runHook } from '../lib/util.mjs';

runHook('post-agent', async (input, root) => {
  if (!existsSync(profilePath(root))) return null; // forge is not set up here: leave no files behind
  const mode = loadState(root).mode || loadProfile(root).profile.mode || 'normal';
  const rec = dispatchRecord(input, { mode });
  if (rec) appendAgentRecord(root, rec);
  return null;
});
