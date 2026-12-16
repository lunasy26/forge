import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { agentsLogPath, readAgentRuns } from '../lib/agents.mjs';
import { updateState } from '../lib/state.mjs';
import { PLUGIN_ROOT, gitRepo, runHookScript, tempDir, write, writeProfile } from './helpers.mjs';

const dispatchEvent = (cwd, over = {}) => ({
  cwd,
  hook_event_name: 'PostToolUse',
  tool_name: 'Agent',
  tool_input: { description: 'probe', prompt: 'secret prompt text', subagent_type: 'forge:scout', model: 'sonnet', effort: 'medium' },
  tool_response: { isAsync: true, status: 'async_launched', agentId: 'ab67', resolvedModel: 'claude-sonnet-x' },
  ...over,
});

const stopEvent = (cwd, transcript, over = {}) => ({
  cwd,
  hook_event_name: 'SubagentStop',
  stop_hook_active: false,
  agent_id: 'ab67',
  agent_type: 'forge:scout',
  agent_transcript_path: transcript,
  last_assistant_message: 'OK',
  ...over,
});

const line = (n, ts) =>
  JSON.stringify({
    type: 'assistant',
    timestamp: ts,
    message: {
      id: `msg_${n}`,
      model: 'claude-sonnet-x',
      content: [{ type: 'tool_use', id: `tu_${n}`, name: 'Read', input: {} }],
      usage: { input_tokens: 10, cache_creation_input_tokens: 100, cache_read_input_tokens: 0, output_tokens: 52 },
    },
  });

const transcript = (dir) =>
  write(dir, 'sub.jsonl', [line(1, '2026-12-02T14:40:50.000Z'), line(2, '2026-12-02T14:40:55.000Z')].join('\n') + '\n');

const logLines = (root) =>
  existsSync(agentsLogPath(root))
    ? readFileSync(agentsLogPath(root), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
    : [];

function project(mode) {
  const dir = gitRepo();
  writeProfile(dir, {});
  if (mode) updateState(dir, (s) => ({ ...s, mode }));
  return dir;
}

test('agent hooks leave no files in a project without a profile', () => {
  const dir = gitRepo();
  const tr = transcript(tempDir());
  for (const [name, input] of [
    ['post-agent', dispatchEvent(dir)],
    ['subagent-stop', stopEvent(dir, tr)],
  ]) {
    const r = runHookScript(name, input, { projectDir: dir });
    assert.equal(r.code, 0, name);
    assert.equal(r.stdout, '', name);
  }
  assert.equal(existsSync(join(dir, '.forge')), false);
});

test('post-agent and subagent-stop write a joined run and print nothing', () => {
  const dir = project('eco');
  const tr = transcript(tempDir());
  const d = runHookScript('post-agent', dispatchEvent(dir), { projectDir: dir });
  assert.equal(d.code, 0);
  assert.equal(d.stdout, '');
  const s = runHookScript('subagent-stop', stopEvent(dir, tr), { projectDir: dir });
  assert.equal(s.code, 0);
  assert.equal(s.stdout, '', 'a SubagentStop hook must not print a decision');

  const lines = logLines(dir);
  assert.deepEqual(lines.map((l) => l.e), ['dispatch', 'stop']);
  assert.equal(lines[0].mode, 'eco');
  assert.equal(lines[0].agent, 'forge:scout');
  assert.equal(lines[0].bg, true);
  assert.equal(lines[1].input, 20);
  assert.equal(lines[1].output, 104);
  assert.equal(lines[1].cache_write, 200);
  assert.equal(lines[1].ms, 5000);
  assert.ok(!readFileSync(agentsLogPath(dir), 'utf8').includes('secret prompt text'), 'prompts are never stored');

  const runs = readAgentRuns(dir);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].id, 'ab67');
  assert.equal(runs[0].done, true);
  assert.equal(runs[0].mode, 'eco');
  assert.equal(runs[0].tools, 2);
});

test('post-agent falls back to the profile mode when state has none', () => {
  const dir = gitRepo();
  writeProfile(dir, { mode: 'max' });
  runHookScript('post-agent', dispatchEvent(dir), { projectDir: dir });
  assert.equal(logLines(dir)[0].mode, 'max');
});

test('post-agent ignores other tools and malformed events', () => {
  const dir = project();
  const other = runHookScript('post-agent', dispatchEvent(dir, { tool_name: 'Read' }), { projectDir: dir });
  assert.equal(other.code, 0);
  assert.equal(other.stdout, '');
  const { tool_response, ...noResponse } = dispatchEvent(dir);
  const bad = runHookScript('post-agent', noResponse, { projectDir: dir });
  assert.equal(bad.code, 0);
  assert.equal(bad.stdout, '');
  const noId = runHookScript('subagent-stop', { cwd: dir, hook_event_name: 'SubagentStop' }, { projectDir: dir });
  assert.equal(noId.code, 0);
  assert.equal(noId.stdout, '');
  assert.deepEqual(logLines(dir), []);
});

test('subagent-stop writes nothing for a bare event (no agent type, no transcript)', () => {
  const dir = project();
  const r = runHookScript('subagent-stop', { cwd: dir, hook_event_name: 'SubagentStop', agent_id: 'bare1' }, { projectDir: dir });
  assert.equal(r.code, 0);
  assert.equal(r.stdout, '');
  assert.deepEqual(logLines(dir), []);
});

test('subagent-stop survives a missing transcript', () => {
  const dir = project();
  const r = runHookScript('subagent-stop', stopEvent(dir, join(dir, 'missing.jsonl')), { projectDir: dir });
  assert.equal(r.code, 0);
  assert.equal(r.stdout, '');
  const lines = logLines(dir);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].e, 'stop');
});

test('hooks.json routes Agent|Task to post-agent and SubagentStop to subagent-stop', () => {
  const config = JSON.parse(readFileSync(join(PLUGIN_ROOT, 'hooks', 'hooks.json'), 'utf8'));
  const post = config.hooks.PostToolUse.find((h) => h.hooks[0].command.includes('post-agent.mjs'));
  assert.deepEqual(post.matcher.split('|').sort(), ['Agent', 'Task']);
  assert.equal(post.hooks[0].timeout, 10);
  const stop = config.hooks.SubagentStop;
  assert.equal(stop.length, 1);
  assert.equal(stop[0].matcher, undefined);
  assert.match(stop[0].hooks[0].command, /subagent-stop\.mjs/);
  assert.equal(stop[0].hooks[0].timeout, 10);
  for (const name of ['post-agent', 'subagent-stop']) assert.ok(existsSync(join(PLUGIN_ROOT, 'hooks', `${name}.mjs`)));
});

test('subagent-stop on a large transcript stays well under the hook timeout', () => {
  const dir = project();
  const lines = [];
  for (let i = 0; lines.length < 12000; i++) lines.push(line(i, '2026-12-02T14:40:50.000Z'));
  const body = lines.join('\n') + '\n';
  assert.ok(body.length > 2.5 * 1024 * 1024, `fixture is ${body.length} bytes`);
  const tr = write(tempDir(), 'big.jsonl', body + body); // ~5 MB: the second copy repeats message ids
  const r = runHookScript('subagent-stop', stopEvent(dir, tr), { projectDir: dir });
  assert.equal(r.code, 0);
  assert.equal(r.stdout, '');
  // a coarse guard against pathological parsing; the real budget (spec §14) is 150 ms p95
  assert.ok(r.ms < 2000, `took ${r.ms} ms`);
  assert.equal(logLines(dir)[0].turns, 12000);
});
