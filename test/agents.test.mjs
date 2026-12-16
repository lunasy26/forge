import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import {
  AGENTS_LOG_LIMIT,
  TRANSCRIPT_LIMIT,
  agentName,
  agentsLogPath,
  appendAgentRecord,
  dispatchRecord,
  inferRole,
  readAgentRuns,
  rotateAgentsLog,
  stopRecord,
  summarizeRuns,
  transcriptMetrics,
} from '../lib/agents.mjs';
import { EXCLUDES } from '../lib/cli.mjs';
import { effectiveTable, loadRouting } from '../lib/route.mjs';
import { PLUGIN_ROOT, tempDir, write } from './helpers.mjs';

const routing = loadRouting(PLUGIN_ROOT);
const { table } = effectiveTable(routing, {});

const agentInput = (over = {}, resp = {}) => ({
  session_id: 's1',
  cwd: '/x',
  hook_event_name: 'PostToolUse',
  tool_name: 'Agent',
  tool_input: { description: 'probe', prompt: 'SECRET PROMPT', subagent_type: 'forge:scout', model: 'haiku', effort: 'low', ...over },
  tool_response: { isAsync: true, status: 'async_launched', agentId: 'a1', resolvedModel: 'claude-haiku-4-5', prompt: 'SECRET PROMPT', ...resp },
});

test('constants', () => {
  assert.equal(AGENTS_LOG_LIMIT, 1024 * 1024);
  assert.equal(TRANSCRIPT_LIMIT, 20 * 1024 * 1024);
  assert.equal(agentsLogPath('/proj').replace(/\\/g, '/'), '/proj/.forge/log/agents.jsonl');
});

test('the subagent log lives in a directory forge init already excludes from git', () => {
  // A log outside EXCLUDES would show up in `git status` of projects that commit their profile.
  assert.ok(EXCLUDES.includes('.forge/log/'));
  assert.ok(agentsLogPath('/proj').replace(/\\/g, '/').startsWith('/proj/.forge/log/'));
});

// ---- dispatchRecord

test('dispatchRecord: Agent and Task tools', () => {
  const rec = dispatchRecord(agentInput(), { mode: 'eco', now: 1234 });
  assert.deepEqual(rec, {
    e: 'dispatch', t: 1234, id: 'a1', agent: 'forge:scout', model: 'haiku', effort: 'low',
    resolved: 'claude-haiku-4-5', mode: 'eco', bg: true, desc: 'probe',
  });
  const task = dispatchRecord({ ...agentInput(), tool_name: 'Task' }, { now: 1 });
  assert.equal(task.id, 'a1');
  assert.equal(task.mode, null);
});

test('dispatchRecord: other tools and missing agent id give null', () => {
  assert.equal(dispatchRecord({ ...agentInput(), tool_name: 'Bash' }), null);
  assert.equal(dispatchRecord(agentInput({}, { agentId: undefined })), null);
  assert.equal(dispatchRecord({ tool_name: 'Agent', tool_input: {} }), null);
  assert.equal(dispatchRecord(null), null);
});

test('dispatchRecord: missing model, effort and subagent_type', () => {
  const rec = dispatchRecord(agentInput({ model: undefined, effort: undefined, subagent_type: undefined }, { resolvedModel: undefined, isAsync: false }), { now: 5 });
  assert.equal(rec.model, null);
  assert.equal(rec.effort, null);
  assert.equal(rec.resolved, null);
  assert.equal(rec.agent, 'general-purpose');
  assert.equal(rec.bg, false);
});

test('dispatchRecord: prompt is never stored, description is cut to 80', () => {
  const rec = dispatchRecord(agentInput({ description: 'd'.repeat(200) }), { now: 5 });
  assert.equal(rec.desc.length, 80);
  assert.ok(!JSON.stringify(rec).includes('SECRET PROMPT'));
  assert.equal(dispatchRecord(agentInput({ description: undefined }), { now: 5 }).desc, '');
});

test('dispatchRecord: falls back to agent_id', () => {
  const input = agentInput({}, { agentId: undefined });
  input.tool_response.agent_id = 'b2';
  assert.equal(dispatchRecord(input, { now: 1 }).id, 'b2');
});

// ---- transcriptMetrics

const usage = (i, o, cw = 0, cr = 0) => ({ input_tokens: i, cache_creation_input_tokens: cw, cache_read_input_tokens: cr, output_tokens: o });
const line = (obj) => JSON.stringify(obj);

function transcript() {
  return [
    line({ type: 'user', timestamp: '2026-01-01T00:00:00.000Z', message: { role: 'user', content: 'go' } }),
    'not json at all {{{',
    // one response (m1) written as three lines: thinking, then two tool_use blocks, same usage
    line({ type: 'assistant', timestamp: '2026-01-01T00:00:02.000Z', message: { id: 'm1', model: 'claude-haiku-4-5', content: [{ type: 'text', text: 'hi' }], usage: usage(10, 5, 100, 200) } }),
    line({ type: 'assistant', timestamp: '2026-01-01T00:00:02.500Z', message: { id: 'm1', model: 'claude-haiku-4-5', content: [{ type: 'tool_use', id: 'tu1', name: 'Read', input: {} }], usage: usage(10, 5, 100, 200) } }),
    line({ type: 'assistant', timestamp: '2026-01-01T00:00:03.000Z', message: { id: 'm1', model: 'claude-haiku-4-5', content: [{ type: 'tool_use', id: 'tu2', name: 'Grep', input: {} }, { type: 'tool_use', id: 'tu1', name: 'Read', input: {} }], usage: usage(10, 5, 100, 200) } }),
    line({ type: 'user', timestamp: '2026-01-01T00:00:04.000Z', message: { role: 'user', content: [{ type: 'tool_result' }] } }),
    '',
    line({ type: 'assistant', timestamp: '2026-01-01T00:00:10.000Z', message: { id: 'm2', model: 'claude-sonnet-4-5', content: [{ type: 'text', text: 'done' }], usage: usage(1, 7, 3, 4) } }),
  ].join('\n') + '\n';
}

test('transcriptMetrics: counts usage once per message id and tool_use by id', () => {
  const dir = tempDir();
  const file = write(dir, 'agent.jsonl', transcript());
  const m = transcriptMetrics(file);
  assert.deepEqual(m, {
    start: Date.parse('2026-01-01T00:00:00.000Z'),
    end: Date.parse('2026-01-01T00:00:10.000Z'),
    ms: 10000,
    model: 'claude-sonnet-4-5',
    input: 11,
    cache_write: 103,
    cache_read: 204,
    output: 12,
    tools: 2,
    turns: 2,
  });
});

test('transcriptMetrics: per-field maximum over the lines of one response', () => {
  const dir = tempDir();
  const file = write(dir, 'agent.jsonl', [
    // early lines carry partial usage, the last one the final numbers
    line({ type: 'assistant', timestamp: '2026-01-01T00:00:01.000Z', message: { id: 'm1', model: 'claude-haiku-4-5', content: [], usage: { input_tokens: 10, output_tokens: 1 } } }),
    line({ type: 'assistant', timestamp: '2026-01-01T00:00:02.000Z', message: { id: 'm1', model: 'claude-haiku-4-5', content: [], usage: usage(10, 9, 100, 200) } }),
    line({ type: 'assistant', timestamp: '2026-01-01T00:00:03.000Z', message: { id: 'm1', model: 'claude-haiku-4-5', content: [], usage: { output_tokens: 4 } } }),
  ].join('\n') + '\n');
  const m = transcriptMetrics(file);
  assert.equal(m.input, 10);
  assert.equal(m.cache_write, 100);
  assert.equal(m.cache_read, 200);
  assert.equal(m.output, 9);
  assert.equal(m.turns, 1);
});

test('transcriptMetrics: <synthetic> and other bracketed models are not the model of the run', () => {
  const dir = tempDir();
  const file = write(dir, 'agent.jsonl', [
    line({ type: 'assistant', timestamp: '2026-01-01T00:00:01.000Z', message: { id: 'm1', model: 'claude-haiku-4-5', content: [], usage: usage(1, 1) } }),
    line({ type: 'assistant', timestamp: '2026-01-01T00:00:02.000Z', message: { id: 'm2', model: '<synthetic>', content: [], usage: usage(0, 0) } }),
  ].join('\n') + '\n');
  assert.equal(transcriptMetrics(file).model, 'claude-haiku-4-5');
  const only = write(dir, 'only.jsonl', line({ type: 'assistant', message: { id: 'm1', model: '<synthetic>', content: [] } }) + '\n');
  assert.equal(transcriptMetrics(only).model, null);
});

test('transcriptMetrics: missing file, big file, empty file', () => {
  const dir = tempDir();
  assert.equal(transcriptMetrics(join(dir, 'nope.jsonl')), null);
  const file = write(dir, 'agent.jsonl', transcript());
  assert.deepEqual(transcriptMetrics(file, { limit: 10 }), { big: true });
  const empty = write(dir, 'empty.jsonl', '');
  const m = transcriptMetrics(empty);
  assert.equal(m.turns, 0);
  assert.equal(m.model, null);
  assert.equal(m.tools, 0);
  assert.equal(m.ms, null);
  assert.equal(transcriptMetrics(dir), null); // a directory is unreadable as a file
});

// ---- stopRecord

test('stopRecord: needs agent_id, merges metrics', () => {
  assert.equal(stopRecord({ agent_type: 'x' }), null);
  assert.equal(stopRecord(null), null);
  const dir = tempDir();
  const file = write(dir, 'agent.jsonl', transcript());
  const rec = stopRecord({ agent_id: 'a1', agent_type: 'forge:scout', agent_transcript_path: file }, { now: 99 });
  assert.equal(rec.e, 'stop');
  assert.equal(rec.t, 99);
  assert.equal(rec.id, 'a1');
  assert.equal(rec.agent, 'forge:scout');
  assert.equal(rec.output, 12);
  assert.equal(rec.ms, 10000);
  assert.equal(stopRecord({ agent_id: 'a1', agent_transcript_path: file }, { now: 1, limit: 5 }).big, true);
  // an agent type alone is enough: it joins the dispatch and marks the run finished
  assert.deepEqual(stopRecord({ agent_id: 'a1', agent_type: 'forge:scout', agent_transcript_path: join(dir, 'gone.jsonl') }, { now: 7 }), { e: 'stop', t: 7, id: 'a1', agent: 'forge:scout' });
  assert.deepEqual(stopRecord({ agent_id: 'a1', agent_type: 'forge:scout' }, { now: 7 }), { e: 'stop', t: 7, id: 'a1', agent: 'forge:scout' });
  // metrics without an agent type are kept
  assert.equal(stopRecord({ agent_id: 'a1', agent_transcript_path: file }, { now: 7 }).output, 12);
});

test('stopRecord: no agent type and no metrics -> nothing to record', () => {
  const dir = tempDir();
  assert.equal(stopRecord({ agent_id: 'a1' }, { now: 7 }), null);
  assert.equal(stopRecord({ agent_id: 'a1', agent_type: '' }, { now: 7 }), null);
  assert.equal(stopRecord({ agent_id: 'a1', agent_transcript_path: join(dir, 'gone.jsonl') }, { now: 7 }), null);
  assert.equal(stopRecord({ agent_id: 'a1', agent_transcript_path: '' }, { now: 7 }), null);
});

// ---- append, rotate, read

test('appendAgentRecord appends lines and creates .forge', () => {
  const root = tempDir();
  appendAgentRecord(root, { e: 'dispatch', id: 'a' });
  appendAgentRecord(root, { e: 'stop', id: 'a' });
  const lines = readFileSync(agentsLogPath(root), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(lines.map((l) => l.e), ['dispatch', 'stop']);
});

test('appendAgentRecord rotates into agents.1.jsonl, overwriting the old one', () => {
  const root = tempDir();
  const rec = { e: 'dispatch', id: 'a', pad: 'x'.repeat(50) };
  appendAgentRecord(root, rec, { limit: 100 });
  appendAgentRecord(root, rec, { limit: 100 });
  appendAgentRecord(root, rec, { limit: 100 }); // first file is >= 100 bytes now: rotate
  const rotated = agentsLogPath(root).replace('agents.jsonl', 'agents.1.jsonl');
  assert.ok(existsSync(rotated));
  assert.equal(readFileSync(rotated, 'utf8').trim().split('\n').length, 2);
  assert.equal(readFileSync(agentsLogPath(root), 'utf8').trim().split('\n').length, 1);
  appendAgentRecord(root, { ...rec, id: 'b' }, { limit: 100 });
  appendAgentRecord(root, { ...rec, id: 'c' }, { limit: 100 }); // rotates again, replaces agents.1.jsonl
  const ids = readFileSync(rotated, 'utf8').trim().split('\n').map((l) => JSON.parse(l).id);
  assert.deepEqual(ids, ['a', 'b']);
});

test('rotateAgentsLog: a file that is small by the time it is moved is merged back, history stays', () => {
  // The view of a hook that saw a big log, but lost the race: another hook already rotated it and started a fresh one.
  const root = tempDir();
  const dir = join(root, '.forge', 'log');
  write(dir, 'agents.1.jsonl', '{"e":"dispatch","id":"old1"}\n{"e":"dispatch","id":"old2"}\n');
  write(dir, 'agents.jsonl', '{"e":"dispatch","id":"fresh"}\n');
  rotateAgentsLog(root, { limit: 1000 });
  assert.equal(readFileSync(join(dir, 'agents.1.jsonl'), 'utf8').trim().split('\n').length, 2);
  assert.equal(readFileSync(agentsLogPath(root), 'utf8'), '{"e":"dispatch","id":"fresh"}\n');
  assert.deepEqual(readdirSync(dir).sort(), ['agents.1.jsonl', 'agents.jsonl']); // no temp files left
});

test('rotateAgentsLog: a big file replaces agents.1.jsonl; no log is not an error', () => {
  const root = tempDir();
  assert.doesNotThrow(() => rotateAgentsLog(root, { limit: 10 }));
  const dir = join(root, '.forge', 'log');
  write(dir, 'agents.1.jsonl', 'old\n');
  write(dir, 'agents.jsonl', 'x'.repeat(50) + '\n');
  rotateAgentsLog(root, { limit: 10 });
  assert.equal(readFileSync(join(dir, 'agents.1.jsonl'), 'utf8'), 'x'.repeat(50) + '\n');
  assert.ok(!existsSync(agentsLogPath(root)));
  assert.deepEqual(readdirSync(dir).sort(), ['agents.1.jsonl']);
});

test('rotateAgentsLog: when agents.1.jsonl cannot be replaced, the log is put back, not stranded', () => {
  // On Windows a scanner or a running `forge stats` can hold agents.1.jsonl; a non-empty directory
  // in its place makes the rename fail on every platform.
  const root = tempDir();
  const dir = join(root, '.forge', 'log');
  write(join(dir, 'agents.1.jsonl'), 'blocker', 'x');
  const big = '{"e":"dispatch","id":"keep"}\n'.repeat(5);
  write(dir, 'agents.jsonl', big);
  assert.doesNotThrow(() => rotateAgentsLog(root, { limit: 10 }));
  assert.equal(readFileSync(agentsLogPath(root), 'utf8'), big);
  assert.deepEqual(readdirSync(dir).filter((n) => n.endsWith('.rot')), []);
});

test('rotateAgentsLog: an old .rot left by a crashed rotation is merged back; a fresh one is left alone', () => {
  const root = tempDir();
  const dir = join(root, '.forge', 'log');
  write(dir, 'agents.111.aaaa0001.rot', '{"e":"dispatch","t":1,"id":"orphan"}\n');
  write(dir, 'agents.222.bbbb0002.rot', '{"e":"dispatch","t":1,"id":"in-flight"}\n');
  const old = (Date.now() - 10 * 60 * 1000) / 1000;
  utimesSync(join(dir, 'agents.111.aaaa0001.rot'), old, old);
  write(dir, 'agents.jsonl', '{"e":"dispatch","t":1,"id":"current"}\n'.repeat(3));
  rotateAgentsLog(root, { limit: 10 });
  const ids = readAgentRuns(root).map((r) => r.id).sort();
  assert.deepEqual(ids, ['current', 'orphan']);
  assert.deepEqual(readdirSync(dir).filter((n) => n.endsWith('.rot')), ['agents.222.bbbb0002.rot']);
});

test('readAgentRuns joins dispatch and stop across both files', () => {
  const root = tempDir();
  const dir = join(root, '.forge', 'log');
  const d1 = { e: 'dispatch', t: 100, id: 'a1', agent: 'forge:scout', model: 'haiku', effort: 'low', resolved: 'claude-haiku', mode: 'eco', bg: true, desc: 'one' };
  const s1 = { e: 'stop', t: 150, id: 'a1', agent: 'forge:scout', ms: 50, input: 1, cache_write: 2, cache_read: 3, output: 4, tools: 5, turns: 6 };
  const d2 = { e: 'dispatch', t: 200, id: 'a2', agent: 'Explore', model: null, effort: null, resolved: null, mode: null, bg: true, desc: 'two' };
  const s3 = { e: 'stop', t: 400, id: 'a3', agent: 'forge:reviewer', big: true };
  // a foreground call without a stop line has finished; a bare stop line (older versions) is no run
  const d4 = { e: 'dispatch', t: 500, id: 'a4', agent: 'web-fetch', model: null, effort: null, resolved: null, mode: 'normal', bg: false, desc: 'four' };
  const bare = { e: 'stop', t: 600, id: 'a5', agent: null };
  // a bare stop line still marks a dispatched run finished
  const d6 = { e: 'dispatch', t: 700, id: 'a6', agent: 'forge:scout', model: 'haiku', effort: 'low', resolved: null, mode: 'normal', bg: true, desc: 'six' };
  const s6 = { e: 'stop', t: 800, id: 'a6', agent: null };
  write(dir, 'agents.1.jsonl', [JSON.stringify(d1), 'garbage', JSON.stringify(d2)].join('\n') + '\n');
  write(dir, 'agents.jsonl', [JSON.stringify(s1), '{broken', JSON.stringify(s3), JSON.stringify(d4), JSON.stringify(bare), JSON.stringify(d6), JSON.stringify(s6)].join('\n') + '\n');

  const runs = readAgentRuns(root);
  assert.deepEqual(runs.map((r) => r.id), ['a1', 'a2', 'a3', 'a4', 'a6']);
  const [a1, a2, a3, a4, a6] = runs;
  assert.equal(a4.done, true);
  assert.equal(a4.bg, false);
  assert.equal(a4.ms, null);
  assert.equal(a6.done, true);
  assert.equal(a6.agent, 'forge:scout');
  assert.equal(a1.done, true);
  assert.equal(a1.t, 100);
  assert.equal(a1.agent, 'forge:scout');
  assert.equal(a1.desc, 'one');
  assert.equal(a1.mode, 'eco');
  assert.equal(a1.model, 'haiku');
  assert.equal(a1.bg, true);
  assert.equal(a1.ms, 50);
  assert.equal(a1.output, 4);
  assert.equal(a1.tools, 5);
  assert.equal(a1.turns, 6);
  assert.equal(a1.dispatched, true);
  assert.equal(a3.dispatched, false);
  assert.equal(a2.done, false);
  assert.equal(a2.agent, 'Explore');
  assert.equal(a2.ms ?? null, null);
  assert.equal(a3.done, true);
  assert.equal(a3.desc, null);
  assert.equal(a3.t, 400);
  assert.equal(a3.big, true);

  assert.deepEqual(readAgentRuns(root, { since: 150 }).map((r) => r.id), ['a2', 'a3', 'a4', 'a6']);
  assert.deepEqual(readAgentRuns(tempDir()), []);
});

// ---- agentName / inferRole

test('agentName strips the forge: prefix only', () => {
  assert.equal(agentName('forge:scout'), 'scout');
  assert.equal(agentName('Explore'), 'Explore');
  assert.equal(agentName('other:scout'), 'other:scout');
});

test('inferRole', () => {
  const run = (over) => ({ agent: 'forge:scout', model: 'haiku', effort: 'low', mode: 'normal', ...over });
  assert.equal(inferRole(routing, table, run({ model: 'sonnet', effort: 'medium' })), 'researcher');
  assert.equal(inferRole(routing, table, run()), 'scout');
  assert.equal(inferRole(routing, table, run({ mode: null })), 'scout');
  assert.equal(inferRole(routing, table, run({ agent: 'forge:implementer', model: null, effort: 'high' })), 'unrouted');
  assert.equal(inferRole(routing, table, run({ agent: 'forge:implementer', model: undefined, effort: undefined })), 'unrouted');
  // no effort parameter offered to some main models (seen live with haiku): match by model only
  assert.equal(inferRole(routing, table, run({ effort: null })), 'scout');
  assert.equal(inferRole(routing, table, run({ model: 'sonnet', effort: null })), 'researcher');
  assert.equal(inferRole(routing, table, run({ agent: 'forge:implementer', model: 'opus', effort: undefined })), 'senior');
  assert.equal(inferRole(routing, table, run({ agent: 'forge:implementer', model: 'sonnet', effort: undefined })), 'mechanic|implementer');
  assert.equal(inferRole(routing, table, run({ agent: 'forge:implementer', model: 'haiku', effort: null })), 'off-table');
  assert.equal(inferRole(routing, table, run({ agent: 'forge:implementer', model: 'opus', effort: 'low' })), 'off-table');
  assert.equal(inferRole(routing, table, run({ agent: 'Explore', model: null, effort: null })), 'Explore');
  assert.equal(inferRole(routing, table, run({ agent: 'forge:implementer', model: 'sonnet', effort: 'high' })), 'implementer');
  assert.equal(inferRole(routing, table, run({ agent: 'implementer', model: 'opus', effort: 'high' })), 'senior');
});

test('inferRole: a run without a dispatch record is unknown, not unrouted', () => {
  const run = (over) => ({ agent: 'forge:scout', model: null, effort: null, mode: null, dispatched: false, ...over });
  assert.equal(inferRole(routing, table, run()), 'unknown');
  assert.equal(inferRole(routing, table, run({ agent: 'forge:implementer' })), 'unknown');
  // a non-forge agent keeps its name even without a dispatch record
  assert.equal(inferRole(routing, table, run({ agent: 'Explore' })), 'Explore');
  // a dispatched run without a model is still unrouted; a plain object (no flag) counts as dispatched
  assert.equal(inferRole(routing, table, run({ dispatched: true })), 'unrouted');
  assert.equal(inferRole(routing, table, run({ dispatched: undefined })), 'unrouted');
  // a known model with a dispatch record is matched as before
  assert.equal(inferRole(routing, table, run({ dispatched: true, model: 'haiku', effort: 'low', mode: 'normal' })), 'scout');
});

test('inferRole: a missing agent name is unknown and never matches a role without an agent', () => {
  const architect = Object.keys(routing.roles).find((r) => routing.roles[r].agent === null);
  assert.ok(architect, 'the table has a role without an agent');
  for (const agent of [null, undefined, '']) {
    assert.equal(inferRole(routing, table, { agent, model: 'opus', effort: 'high', mode: 'normal' }), 'unknown');
    assert.equal(inferRole(routing, table, { agent, model: null, dispatched: false }), 'unknown');
  }
});

test('inferRole: several roles share an entry', () => {
  const shared = { ...table, normal: { ...table.normal, mechanic: 'sonnet/high' } };
  const run = { agent: 'forge:implementer', model: 'sonnet', effort: 'high', mode: 'normal' };
  assert.equal(inferRole(routing, shared, run), 'mechanic|implementer');
});

test('inferRole: the mode comes from the run', () => {
  // eco: researcher sonnet/low, scout haiku/low; normal: researcher sonnet/medium
  const run = { agent: 'forge:scout', model: 'sonnet', effort: 'low' };
  assert.equal(inferRole(routing, table, { ...run, mode: 'eco' }), 'researcher');
  assert.equal(inferRole(routing, table, { ...run, mode: 'normal' }), 'off-table');
  assert.equal(inferRole(routing, table, { ...run, mode: null }), 'off-table');
});

// ---- summarizeRuns

test('summarizeRuns: percentiles and averages over done runs only', () => {
  const mk = (ms, over = {}) => ({ agent: 'forge:scout', model: 'haiku', effort: 'low', mode: 'normal', done: true, ms, input: 10, cache_write: 20, cache_read: 30, output: ms / 10, tools: 2, ...over });
  const runs = [];
  for (let i = 1; i <= 10; i++) runs.push(mk(i * 1000));
  runs.push(mk(null, { done: false, ms: undefined, input: undefined, output: undefined, tools: undefined, cache_write: undefined, cache_read: undefined }));
  runs.push({ agent: 'Explore', done: false });
  runs.push({ agent: 'forge:implementer', model: 'sonnet', effort: 'high', mode: 'normal', done: true, big: true });
  runs.push({ agent: 'web-fetch', model: null, effort: null, mode: 'normal', done: true, ms: null, input: null });

  const rows = summarizeRuns(routing, table, runs);
  assert.deepEqual(rows.map((r) => r.role), ['scout', 'Explore', 'implementer', 'web-fetch']);
  const scout = rows[0];
  assert.equal(scout.runs, 11);
  assert.equal(scout.done, 10);
  assert.equal(scout.ms_median, 5000); // nearest rank: ceil(0.5 * 10) = 5th
  assert.equal(scout.ms_p90, 9000); // ceil(0.9 * 10) = 9th
  assert.equal(scout.input_avg, 60);
  assert.equal(scout.output_avg, 550); // mean of 100..1000
  assert.equal(scout.tools_avg, 2);
  assert.equal(scout.big, 0);
  assert.equal(scout.no_metrics, 0);

  const explore = rows[1];
  assert.equal(explore.runs, 1);
  assert.equal(explore.done, 0);
  assert.equal(explore.ms_median, null);
  assert.equal(explore.ms_p90, null);
  assert.equal(explore.input_avg, null);
  assert.equal(explore.output_avg, null);
  assert.equal(explore.tools_avg, null);
  assert.equal(explore.no_metrics, 0); // not finished: nothing is missing yet

  const impl = rows[2];
  assert.equal(impl.big, 1);
  assert.equal(impl.done, 1);
  assert.equal(impl.ms_median, null);
  assert.equal(impl.no_metrics, 0); // counted as big, not twice

  const fetch = rows[3];
  assert.equal(fetch.done, 1);
  assert.equal(fetch.no_metrics, 1);
  assert.equal(fetch.ms_median, null);
});

test('summarizeRuns: sorted by runs desc then role, averages rounded', () => {
  const mk = (agent, ms, output) => ({ agent, model: null, effort: null, mode: null, done: true, ms, input: 1, cache_write: 0, cache_read: 0, output, tools: 1 });
  const rows = summarizeRuns(routing, table, [mk('Zed', 1, 1), mk('Alpha', 1, 1), mk('Alpha', 3, 2), mk('Beta', 1, 1), mk('Beta', 1, 1)]);
  assert.deepEqual(rows.map((r) => [r.role, r.runs]), [['Alpha', 2], ['Beta', 2], ['Zed', 1]]);
  assert.equal(rows[0].output_avg, 2); // 1.5 rounds to 2
  assert.equal(summarizeRuns(routing, table, []).length, 0);
});
