import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { git, gitRepo, write, writeProfile } from './helpers.mjs';
import { docsProject, edit, stop, state, PKG } from './hooks-helpers.mjs';

test('stop docs: first stop sets the cursor; changed scripts remind once', () => {
  const dir = gitRepo('feature/x');
  write(dir, 'AGENTS.md', '# Agents\n');
  write(dir, 'package.json', PKG);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  writeProfile(dir, { verify: { on_stop: 'off' } });
  edit(dir, 'package.json', { ...PKG, scripts: { test: 'node --test', lint: 'eslint .' } });
  assert.equal(stop(dir).stdout, '', 'no cursor yet: edits before it are not reminded about');
  assert.equal(state(dir).docs.offset, readFileSync(join(dir, '.forge', 'edits.jsonl')).length);

  edit(dir, 'package.json', { ...PKG, scripts: { test: 'node --test', build: 'tsc' } });
  const r = stop(dir);
  assert.equal(r.json.decision, 'block');
  assert.match(r.json.reason, /^forge: /);
  assert.match(r.json.reason, /package\.json \(scripts\)/);
  assert.match(r.json.reason, /AGENTS\.md/);
  assert.ok(r.json.reason.length <= 600);
  assert.equal(stop(dir, { stop_hook_active: true }).stdout, '', 'no new edits → no second reminder');
});

test('stop docs: package.json dependencies alone count only without git', () => {
  const deps = { ...PKG, dependencies: { a: '2.0.0', b: '1.0.0' } };
  const inGit = docsProject();
  edit(inGit, 'package.json', deps);
  assert.equal(stop(inGit).stdout, '', 'git: scripts unchanged → no reminder');

  const plain = docsProject({ useGit: false });
  edit(plain, 'package.json', deps);
  const r = stop(plain);
  assert.equal(r.json.decision, 'block');
  assert.match(r.json.reason, /package\.json/);
});

test('stop docs: an edit of the nearest agent file in the same window closes the change', () => {
  const ci = docsProject();
  edit(ci, '.github/workflows/x.yml', 'on: push\n');
  edit(ci, 'AGENTS.md', '# Agents\n\nCI: x.yml\n');
  assert.equal(stop(ci).stdout, '', 'root AGENTS.md closes everything');

  const nested = docsProject({ backend: true });
  edit(nested, 'backend/package.json', { ...PKG, scripts: { start: 'node .' } });
  edit(nested, 'backend/AGENTS.md', '# Backend\n\nnpm start\n');
  assert.equal(stop(nested).stdout, '', 'backend/AGENTS.md closes changes inside backend/');

  const outside = docsProject({ backend: true });
  edit(outside, 'package.json', { ...PKG, scripts: { start: 'node .' } });
  edit(outside, 'backend/AGENTS.md', '# Backend\n\nnpm start\n');
  const r = stop(outside);
  assert.equal(r.json.decision, 'block', 'backend/AGENTS.md does not cover the root package.json');
  assert.match(r.json.reason, /package\.json \(scripts\)/);
});

test('stop docs: a new top-level directory not mentioned in AGENTS.md', () => {
  const dir = docsProject();
  edit(dir, 'tools/gen.mjs', 'export {}\n');
  const r = stop(dir);
  assert.equal(r.json.decision, 'block');
  assert.match(r.json.reason, /новый каталог tools\//);

  const mentioned = docsProject({ agents: '# Agents\n\n`tools/` — генераторы\n' });
  edit(mentioned, 'tools/gen.mjs', 'export {}\n');
  assert.equal(stop(mentioned).stdout, '');

  const existing = docsProject();
  edit(existing, 'notes.md', 'root-level files never count\n');
  assert.equal(stop(existing).stdout, '');
});

test('stop docs: a failing check wins; the reminder comes after the fix', () => {
  const dir = docsProject({ commands: { test: 'node check.mjs' }, verify: { steps: ['test'], on_stop: 'full' } });
  write(dir, 'check.mjs', "import { readFileSync } from 'node:fs';\nif (readFileSync('status.txt','utf8').trim() !== 'ok') { console.error('check failed'); process.exit(1); }\n");
  write(dir, 'status.txt', 'fail');
  edit(dir, 'package.json', { ...PKG, scripts: { test: 'node check.mjs' } });
  const blocked = stop(dir);
  assert.equal(blocked.json.decision, 'block');
  assert.match(blocked.json.reason, /проверка перед завершением не прошла/);
  assert.doesNotMatch(blocked.json.reason, /AGENTS\.md/);

  edit(dir, 'status.txt', 'ok');
  const r = stop(dir, { stop_hook_active: true });
  assert.equal(r.json.decision, 'block');
  assert.match(r.json.reason, /package\.json \(scripts\)/);
  assert.equal(state(dir).verify.ok, true);
});

test('stop docs: the one-time "check failed" message and the reminder share one response', () => {
  const dir = docsProject({ commands: { test: 'node -e "process.exit(1)"' }, verify: { steps: ['test'], on_stop: 'full' } });
  edit(dir, 'package.json', { ...PKG, scripts: { x: 'y' } });
  assert.equal(stop(dir).json.decision, 'block');
  const r = stop(dir, { stop_hook_active: true });
  assert.match(r.json.systemMessage, /последняя проверка не прошла/);
  assert.equal(r.json.decision, 'block');
  assert.match(r.json.reason, /package\.json \(scripts\)/);
});

test('stop docs: no reminder when verification gives up; it comes after a later passing check', () => {
  const dir = docsProject({ commands: { test: 'node check.mjs' }, verify: { steps: ['test'], on_stop: 'full' } });
  write(dir, 'check.mjs', "import { readFileSync } from 'node:fs';\nif (readFileSync('status.txt','utf8').trim() !== 'ok') { console.error('check failed'); process.exit(1); }\n");
  write(dir, 'status.txt', 'fail');
  edit(dir, 'package.json', { ...PKG, scripts: { x: 'y' } });
  assert.equal(stop(dir).json.decision, 'block');
  edit(dir, 'a.txt', '2');
  assert.equal(stop(dir, { stop_hook_active: true }).json.decision, 'block');
  edit(dir, 'a.txt', '3');
  const docsOffset = state(dir).docs.offset;
  const gaveUp = stop(dir, { stop_hook_active: true });
  assert.match(gaveUp.json.systemMessage, /3 раз\(а\) подряд/);
  assert.equal(gaveUp.json.decision, undefined, 'giving up must not block');
  assert.equal(gaveUp.json.reason, undefined);
  assert.equal(gaveUp.json.gaveUp, undefined, 'internal marker is not printed');
  assert.equal(state(dir).docs.offset, docsOffset, 'docs cursor stays put');

  edit(dir, 'status.txt', 'ok');
  const r = stop(dir);
  assert.equal(r.json.decision, 'block');
  assert.match(r.json.reason, /package\.json \(scripts\)/);
});

test('stop docs: a caught-up log past 256 KiB is rotated and all three cursors reset', () => {
  const dir = docsProject();
  const log = join(dir, '.forge', 'edits.jsonl');
  writeFileSync(log, `${JSON.stringify({ t: 0, f: 'gone.txt' })}\n`.repeat(12000));
  const size = readFileSync(log).length;
  assert.ok(size >= 256 * 1024);
  const s = state(dir);
  s.verify = { ok: true, summary: 'ok', edits_offset: size, notified: false };
  s.lint_offset = size;
  s.docs.offset = size;
  writeFileSync(join(dir, '.forge', 'state.json'), JSON.stringify(s));

  assert.equal(stop(dir).stdout, '');
  assert.equal(readFileSync(log).length, 0, 'log truncated');
  const after = state(dir);
  assert.deepEqual([after.verify.edits_offset, after.lint_offset, after.docs.offset], [0, 0, 0]);
});

test('stop docs: remind false and projects without AGENTS.md stay silent', () => {
  const off = docsProject({ docs: { remind: false } });
  edit(off, 'package.json', { ...PKG, scripts: { x: 'y' } });
  assert.equal(stop(off).stdout, '');

  const none = docsProject();
  git(none, 'rm', '-q', 'AGENTS.md');
  edit(none, 'package.json', { ...PKG, scripts: { x: 'y' } });
  assert.equal(stop(none).stdout, '');
});

test('stop docs: a truncated log is read from the start, one reminder', () => {
  const dir = docsProject();
  edit(dir, 'package.json', { ...PKG, scripts: { x: 'y' } });
  const s = state(dir);
  s.docs.offset = 1e6;
  writeFileSync(join(dir, '.forge', 'state.json'), JSON.stringify(s));
  const r = stop(dir);
  assert.equal(r.json.decision, 'block');
  assert.match(r.json.reason, /package\.json \(scripts\)/);
  assert.equal(stop(dir).stdout, '');
});
