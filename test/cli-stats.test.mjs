import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gitRepo, writeProfile } from './helpers.mjs';
import { runCli } from './cli-helpers.mjs';
import { appendAgentRecord } from '../lib/agents.mjs';

// Russian texts of `forge stats`; English ones live in cli-stats-en.test.mjs.

const DAY = 24 * 60 * 60 * 1000;

function dispatch(id, agent, model, effort, t, extra = {}) {
  return { e: 'dispatch', t, id, agent, model, effort, resolved: null, mode: 'normal', bg: true, desc: 'x', ...extra };
}
function stop(id, agent, t, extra = {}) {
  return { e: 'stop', t, id, agent, start: 0, end: 42000, ms: 42000, model: null, input: 1200, cache_write: 0, cache_read: 11100, output: 800, tools: 7, turns: 4, ...extra };
}

/** A project with a scout run, a researcher run, an unrouted scout run and (optionally) an old implementer run. */
function statsRepo({ old = false } = {}) {
  const dir = gitRepo();
  writeProfile(dir, {});
  const now = Date.now();
  appendAgentRecord(dir, dispatch('a1', 'forge:scout', 'haiku', 'low', now - 1000));
  appendAgentRecord(dir, stop('a1', 'forge:scout', now - 500));
  appendAgentRecord(dir, dispatch('a2', 'forge:scout', 'sonnet', 'medium', now - 900));
  appendAgentRecord(dir, stop('a2', 'forge:scout', now - 400, { ms: 185000 }));
  appendAgentRecord(dir, dispatch('a3', 'forge:scout', null, null, now - 800));
  appendAgentRecord(dir, stop('a3', 'forge:scout', now - 300));
  if (old) {
    appendAgentRecord(dir, dispatch('o1', 'forge:implementer', 'sonnet', 'high', now - 10 * DAY));
    appendAgentRecord(dir, stop('o1', 'forge:implementer', now - 10 * DAY + 1000));
  }
  return dir;
}

test('stats: no records -> one line, exit 0', () => {
  const dir = gitRepo();
  writeProfile(dir, {});
  const r = runCli(['stats'], { cwd: dir });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /Запусков субагентов пока нет/);
  assert.equal(r.stdout.trim().split('\n').length, 1);
});

test('stats: table per role, unrouted hint, durations and tokens', () => {
  const dir = statsRepo();
  const r = runCli(['stats'], { cwd: dir });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /Запусков субагентов: 3/);
  assert.match(r.stdout, /^роль\s+запуски\s+медиана\s+p90\s+вход, ср\.\s+выход, ср\.\s+инструм\., ср\.$/m);
  assert.doesNotMatch(r.stdout, /вызовов, ср\./);
  assert.match(r.stdout, /^запуски: завершено\/всего; время — медиана и p90, токены \(вход с кэшем\) и вызовы инструментов — средние по завершённым запускам\.$/m);
  assert.match(r.stdout, /^scout\s+1\/1\s+42с\s+42с\s+12\.3k\s+800\s+7$/m);
  assert.match(r.stdout, /^researcher\s+1\/1\s+3м 05с\s+3м 05с/m);
  assert.match(r.stdout, /^без forge route\s+1\/1\s+42с/m);
  assert.match(r.stdout, /без `forge route`.*агент работал на своей модели по умолчанию\.$/m);
  assert.doesNotMatch(r.stdout, /effort/);
  assert.doesNotMatch(r.stdout, /вне таблицы/);
});

test('stats: a run without a stop record shows runs, — for the rest; off-table label', () => {
  const dir = gitRepo();
  writeProfile(dir, {});
  appendAgentRecord(dir, dispatch('b1', 'forge:reviewer', 'haiku', 'low', Date.now()));
  const r = runCli(['stats'], { cwd: dir });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /^вне таблицы\s+0\/1\s+—\s+—\s+—\s+—\s+—$/m);
  assert.doesNotMatch(r.stdout, /без `forge route`/);
});

test('stats: a foreground call without a stop line is finished, with a note on the missing metrics', () => {
  const dir = gitRepo();
  writeProfile(dir, {});
  appendAgentRecord(dir, dispatch('f1', 'web-fetch', null, null, Date.now(), { bg: false }));
  appendAgentRecord(dir, dispatch('f2', 'web-fetch', 'sonnet', null, Date.now(), { bg: false }));
  const r = runCli(['stats'], { cwd: dir });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /^web-fetch\s+2\/2\s+—\s+—\s+—\s+—\s+—$/m);
  assert.match(r.stdout, /^Завершённых запусков без токенов и времени: 2 — по ним не пришло событие остановки субагента или его транскрипт не прочитан \(так бывает у вызовов агента не в фоне\)\.$/m);
  const json = JSON.parse(runCli(['stats', '--json'], { cwd: dir }).stdout);
  assert.equal(json.roles[0].no_metrics, 2);
});

test('stats: bare stop lines from older versions are not counted as runs', () => {
  const dir = gitRepo();
  writeProfile(dir, {});
  const now = Date.now();
  appendAgentRecord(dir, dispatch('a1', 'forge:scout', 'haiku', 'low', now - 1000));
  appendAgentRecord(dir, stop('a1', 'forge:scout', now - 500));
  for (const id of ['n1', 'n2', 'n3']) appendAgentRecord(dir, { e: 'stop', t: now, id, agent: null });
  const r = runCli(['stats'], { cwd: dir });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /Запусков субагентов: 1,/);
  assert.doesNotMatch(r.stdout, /нет записи вызова/);
  assert.doesNotMatch(r.stdout, /без токенов и времени/);
});

test('stats: a stop without a dispatch record is "no call record", not unrouted', () => {
  const dir = gitRepo();
  writeProfile(dir, {});
  appendAgentRecord(dir, stop('d1', 'forge:implementer', Date.now()));
  appendAgentRecord(dir, stop('d2', 'Explore', Date.now()));
  const r = runCli(['stats'], { cwd: dir });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /^нет записи вызова\s+1\/1\s+42с/m);
  assert.match(r.stdout, /^Explore\s+1\/1/m);
  assert.doesNotMatch(r.stdout, /без forge route/);
  assert.match(r.stdout, /Запуски «нет записи вызова» имеют строку остановки, но записи самого вызова агента нет/);
  const json = JSON.parse(runCli(['stats', '--json'], { cwd: dir }).stdout);
  assert.deepEqual(json.roles.map((x) => x.role).sort(), ['Explore', 'unknown']);
});

test('stats: token counts that round to 1000.0k print as 1.0M', () => {
  const now = Date.now();
  const inputOf = (n) => {
    const d = gitRepo();
    writeProfile(d, {});
    appendAgentRecord(d, dispatch('x', 'forge:scout', 'haiku', 'low', now));
    appendAgentRecord(d, stop('x', 'forge:scout', now, { input: n, cache_read: 0, cache_write: 0 }));
    return /^scout\s+1\/1\s+\S+\s+\S+\s+(\S+)/m.exec(runCli(['stats'], { cwd: d }).stdout)[1];
  };
  assert.equal(inputOf(999949), '999.9k');
  assert.equal(inputOf(999950), '1.0M');
  assert.equal(inputOf(999999), '1.0M');
  assert.equal(inputOf(1000000), '1.0M');
  assert.equal(inputOf(999), '999');
  assert.equal(inputOf(1000), '1.0k');
});

test('stats: big transcripts are noted', () => {
  const dir = gitRepo();
  writeProfile(dir, {});
  appendAgentRecord(dir, dispatch('c1', 'forge:scout', 'haiku', 'low', Date.now()));
  appendAgentRecord(dir, { e: 'stop', t: Date.now(), id: 'c1', agent: 'forge:scout', big: true });
  const r = runCli(['stats'], { cwd: dir });
  assert.match(r.stdout, /20 МБ/);
});

test('stats --json: since, runs and roles', () => {
  const dir = statsRepo();
  const r = runCli(['stats', '--json'], { cwd: dir });
  assert.equal(r.code, 0, r.stderr);
  const data = JSON.parse(r.stdout);
  assert.equal(data.since, null);
  assert.equal(data.runs, 3);
  assert.deepEqual(data.roles.map((x) => x.role).sort(), ['researcher', 'scout', 'unrouted']);
  const scout = data.roles.find((x) => x.role === 'scout');
  assert.equal(scout.ms_median, 42000);
  assert.equal(scout.input_avg, 12300);
});

test('stats --since: old runs are excluded, both spellings', () => {
  const dir = statsRepo({ old: true });
  assert.equal(JSON.parse(runCli(['stats', '--json'], { cwd: dir }).stdout).runs, 4);
  for (const args of [['--since', '1d'], ['--since=1d'], ['--since', '24h']]) {
    const r = runCli(['stats', '--json', ...args], { cwd: dir });
    assert.equal(r.code, 0, r.stderr);
    const data = JSON.parse(r.stdout);
    assert.equal(data.runs, 3, args.join(' '));
    assert.equal(data.since, args[1] ?? args[0].split('=')[1]);
    assert.ok(!data.roles.some((x) => x.role === 'implementer'));
  }
  const text = runCli(['stats', '--since', '1d'], { cwd: dir });
  assert.match(text.stdout, /за 1d/);
  assert.equal(JSON.parse(runCli(['stats', '--json', '--since', '30d'], { cwd: dir }).stdout).runs, 4);
});

test('stats --since: invalid values exit 2', () => {
  const dir = statsRepo();
  for (const args of [['--since', '7'], ['--since', 'week'], ['--since', '0d'], ['--since', '-1d'], ['--since'], ['--since='], ['--since', '7m']]) {
    const r = runCli(['stats', ...args], { cwd: dir });
    assert.equal(r.code, 2, args.join(' '));
    assert.match(r.stderr, /^forge: .*--since/);
    assert.equal(r.stdout, '');
  }
});

test('stats --since: an empty value does not say "got «»"', () => {
  for (const args of [['--since='], ['--since']]) {
    const r = runCli(['stats', ...args], { cwd: statsRepo() });
    assert.equal(r.code, 2);
    assert.doesNotMatch(r.stderr, /получено/);
    assert.match(r.stderr, /7d или 12h\s*$/);
  }
  const bad = runCli(['stats', '--since', 'soon'], { cwd: statsRepo() });
  assert.match(bad.stderr, /\(получено «soon»\)/);
});

test('stats: unknown argument exits 2', () => {
  const r = runCli(['stats', '--bogus'], { cwd: statsRepo() });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /неизвестный аргумент «--bogus»/);
  assert.match(r.stderr, /forge stats \[--since <N>d\|<N>h\] \[--json\]/);
});

test('help lists forge stats', () => {
  const r = runCli(['help'], { cwd: gitRepo() });
  assert.match(r.stdout, /forge stats \[--since <N>d\|<N>h\] \[--json\]\s+статистика субагентов/);
});

test('stats: escape sequences and control characters in an agent name never reach the terminal', () => {
  const dir = gitRepo();
  writeProfile(dir, {});
  const now = Date.now();
  const evil = 'Evil\x1b[2J\x1b]0;pwned\x07\rname';
  appendAgentRecord(dir, dispatch('e1', evil, null, null, now - 1000));
  appendAgentRecord(dir, stop('e1', evil, now - 500));
  const res = runCli(['stats'], { cwd: dir });
  assert.equal(res.code, 0);
  assert.doesNotMatch(res.stdout, /[\x00-\x08\x0b-\x1f\x7f]/); // only \n and \t may remain
  assert.match(res.stdout, /Evil\]0;pwnedname/);
});

test('stats: bidi overrides, zero-width and line-separator characters in an agent name are dropped', () => {
  const dir = gitRepo();
  writeProfile(dir, {});
  const now = Date.now();
  const evil = 'ab‮dc⁦x⁩​‏﻿  ­z';
  appendAgentRecord(dir, dispatch('b1', evil, null, null, now - 1000));
  appendAgentRecord(dir, stop('b1', evil, now - 500));
  const res = runCli(['stats'], { cwd: dir });
  assert.equal(res.code, 0);
  assert.doesNotMatch(res.stdout, /[\p{Cf}\p{Zl}\p{Zp}]/u);
  assert.match(res.stdout, /abdcxz/);
});
