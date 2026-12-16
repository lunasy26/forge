import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gitRepo, runCli as run, writeProfile } from './helpers.mjs';
import { appendAgentRecord } from '../lib/agents.mjs';

// English `forge stats` output; the Russian one is in cli-stats.test.mjs.
const runCli = (args, opts = {}) => run(args, { ...opts, env: { FORGE_LANG: 'en', ...opts.env } });
const CYRILLIC = /\p{Script=Cyrillic}/u;

test('stats: empty', () => {
  const dir = gitRepo();
  writeProfile(dir, {});
  const r = runCli(['stats'], { cwd: dir });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /No subagent runs recorded yet/);
  assert.doesNotMatch(r.stdout, CYRILLIC);
});

test('stats: table, unrouted hint and period', () => {
  const dir = gitRepo();
  writeProfile(dir, {});
  const now = Date.now();
  const d = (id, model, effort) => ({ e: 'dispatch', t: now - 100, id, agent: 'forge:scout', model, effort, resolved: null, mode: 'normal', bg: true, desc: '' });
  const s = (id, ms) => ({ e: 'stop', t: now, id, agent: 'forge:scout', ms, input: 1000, cache_write: 0, cache_read: 0, output: 500, tools: 3, turns: 2 });
  appendAgentRecord(dir, d('a', 'haiku', 'low'));
  appendAgentRecord(dir, s('a', 65000));
  appendAgentRecord(dir, d('b', null, null));
  appendAgentRecord(dir, s('b', 9000));
  appendAgentRecord(dir, d('c', 'opus', 'max'));
  const r = runCli(['stats', '--since', '2h'], { cwd: dir });
  assert.equal(r.code, 0, r.stderr);
  assert.doesNotMatch(r.stdout, CYRILLIC);
  assert.match(r.stdout, /Subagent runs: 3, last 2h/);
  assert.match(r.stdout, /^role\s+runs\s+median\s+p90\s+avg input\s+avg output\s+avg tools$/m);
  assert.match(r.stdout, /^runs: finished\/total; time is the median and p90, tokens \(input with cache\) and tool calls are averages over finished runs\.$/m);
  assert.match(r.stdout, /^scout\s+1\/1\s+1m 05s\s+1m 05s\s+1\.0k\s+500\s+3$/m);
  assert.match(r.stdout, /^without forge route\s+1\/1\s+9s/m);
  assert.match(r.stdout, /^off the table\s+0\/1\s+—/m);
  assert.match(r.stdout, /without `forge route`.*so they ran on the agent's default model\.$/m);
});

test('stats: a finished foreground call without metrics gets an English note', () => {
  const dir = gitRepo();
  writeProfile(dir, {});
  appendAgentRecord(dir, { e: 'dispatch', t: Date.now(), id: 'f1', agent: 'web-fetch', model: null, effort: null, resolved: null, mode: 'normal', bg: false, desc: '' });
  const r = runCli(['stats'], { cwd: dir });
  assert.equal(r.code, 0, r.stderr);
  assert.doesNotMatch(r.stdout, CYRILLIC);
  assert.match(r.stdout, /^web-fetch\s+1\/1\s+—/m);
  assert.match(r.stdout, /^1 finished run\(s\) have no tokens or time: no subagent stop event or readable transcript came for them \(this happens with agent calls that do not run in the background\)\.$/m);
});

test('stats: a stop without a dispatch record is "no call record"', () => {
  const dir = gitRepo();
  writeProfile(dir, {});
  appendAgentRecord(dir, { e: 'stop', t: Date.now(), id: 'z', agent: 'forge:scout', ms: 5000, input: 1, cache_write: 0, cache_read: 0, output: 2, tools: 1, turns: 1 });
  const r = runCli(['stats'], { cwd: dir });
  assert.equal(r.code, 0, r.stderr);
  assert.doesNotMatch(r.stdout, CYRILLIC);
  assert.match(r.stdout, /^no call record\s+1\/1\s+5s/m);
  assert.doesNotMatch(r.stdout, /without forge route/);
  assert.match(r.stdout, /^Runs "no call record" have a stop line but no record of the Agent call \(the call failed or was interrupted, or the record was rotated away\), so their role is unknown\.$/m);
});

test('stats --since: an empty value does not say "got"', () => {
  for (const args of [['--since='], ['--since']]) {
    const r = runCli(['stats', ...args], { cwd: gitRepo() });
    assert.equal(r.code, 2);
    assert.doesNotMatch(r.stderr, /got/);
    assert.match(r.stderr, /e\.g\. 7d or 12h\s*$/);
  }
  assert.match(runCli(['stats', '--since', 'soon'], { cwd: gitRepo() }).stderr, /\(got "soon"\)/);
});

test('stats --since: invalid value is an English error', () => {
  const r = runCli(['stats', '--since', 'soon'], { cwd: gitRepo() });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /^forge: --since takes/);
  assert.doesNotMatch(r.stderr, CYRILLIC);
});

test('help lists forge stats', () => {
  const r = runCli(['help'], { cwd: gitRepo() });
  assert.match(r.stdout, /forge stats \[--since <N>d\|<N>h\] \[--json\]\s+subagent statistics/);
});
