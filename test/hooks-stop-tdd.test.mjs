import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { git, gitRepo, write, writeProfile } from './helpers.mjs';
import { edit, stop, state } from './hooks-helpers.mjs';

const TDD_REASON = /^forge: в этой задаче менялся код \(lib\/a\.mjs\), а тесты — нет, хотя в профиле tdd: required\./;
const CHANGELOG_EMPTY = '# Changelog\n\n## [Unreleased]\n\n## [0.1.0] — 2026-01-01\n\n### Added\n\n- Первое.\n';

/**
 * A git project with lib/a.mjs and test/a.test.mjs committed and the given profile fields (tdd required by
 * default, checks off). No AGENTS.md, so the agent-docs reminder stays quiet. The first Stop is already done,
 * so the window cursor exists.
 */
function tddProject({ tdd = 'required', release, docs, test_paths, changelog = false } = {}) {
  const dir = gitRepo('feature/x');
  write(dir, 'lib/a.mjs', 'export {}\n');
  write(dir, 'test/a.test.mjs', '// test\n');
  if (changelog) write(dir, 'CHANGELOG.md', CHANGELOG_EMPTY);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  writeProfile(dir, {
    verify: { on_stop: 'off' },
    tdd,
    ...(test_paths ? { test_paths } : {}),
    ...(release ? { release } : {}),
    ...(docs ? { docs } : {}),
  });
  assert.equal(stop(dir).stdout, '', 'first stop only sets the cursor');
  return dir;
}

const logSize = (dir) => (existsSync(join(dir, '.forge', 'edits.jsonl')) ? readFileSync(join(dir, '.forge', 'edits.jsonl')).length : 0);

test('stop tdd: required, a source edit without a test → block, once per window', () => {
  const dir = tddProject();
  edit(dir, 'lib/a.mjs', 'export const a = 1;\n');
  const r = stop(dir);
  assert.equal(r.json.decision, 'block');
  assert.match(r.json.reason, TDD_REASON);
  assert.match(r.json.reason, /почему этому изменению тест не нужен\.$/);
  assert.equal(state(dir).docs.offset, logSize(dir), 'the window cursor is at the end of the log');
  assert.equal(state(dir).tdd, undefined, 'no memory of its own');

  assert.equal(stop(dir, { stop_hook_active: true }).stdout, '', 'the same window → not repeated');
  assert.equal(stop(dir).stdout, '', 'still nothing new');

  edit(dir, 'lib/b.mjs', 'export {}\n');
  assert.match(stop(dir).json.reason, /менялся код \(lib\/b\.mjs\)/, 'a new window with code and no test → again');
});

test('stop tdd: silent when a test changed in the same window or only docs changed', () => {
  const dir = tddProject();
  edit(dir, 'lib/a.mjs', 'export const a = 1;\n');
  edit(dir, 'test/a.test.mjs', '// test 2\n');
  assert.equal(stop(dir).stdout, '');

  const docsOnly = tddProject();
  edit(docsOnly, 'docs/guide.md', 'x\n');
  edit(docsOnly, 'README.md', 'x\n');
  assert.equal(stop(docsOnly).stdout, '');

  const custom = tddProject({ test_paths: ['checks/**'] });
  edit(custom, 'lib/a.mjs', 'export const a = 1;\n');
  edit(custom, 'checks/a.mjs', 'x\n');
  assert.equal(stop(custom).stdout, '', 'profile test_paths decide what a test is');
});

test('stop tdd: silent with tdd encouraged or off', () => {
  for (const tdd of ['encouraged', 'off']) {
    const dir = tddProject({ tdd });
    edit(dir, 'lib/a.mjs', 'export const a = 1;\n');
    assert.equal(stop(dir).stdout, '', tdd);
  }
});

test('stop tdd: with the release reminder — one block with both reasons', () => {
  const dir = tddProject({ release: {}, changelog: true });
  edit(dir, 'lib/a.mjs', 'export const a = 1;\n');
  const r = stop(dir);
  assert.equal(r.json.decision, 'block');
  const [release, tdd, ...rest] = r.json.reason.split('\n\n');
  assert.match(release, /^forge: в этой задаче менялся код \(lib\/a\.mjs\), а в CHANGELOG\.md в \[Unreleased\] пусто/);
  assert.match(tdd, TDD_REASON);
  assert.deepEqual(rest, []);
  assert.equal(stop(dir).stdout, '');
});

test('stop tdd: a failing check wins; the reminder comes after a pass', () => {
  const dir = tddProject();
  writeProfile(dir, { tdd: 'required', commands: { test: 'node check.mjs' }, verify: { steps: ['test'], on_stop: 'full' } });
  write(dir, 'check.mjs', "import { readFileSync } from 'node:fs';\nif (readFileSync('status.txt','utf8').trim() !== 'ok') { console.error('check failed'); process.exit(1); }\n");
  write(dir, 'status.txt', 'fail');
  edit(dir, 'lib/a.mjs', 'export const a = 1;\n');
  const blocked = stop(dir);
  assert.match(blocked.json.reason, /проверка перед завершением не прошла/);
  assert.doesNotMatch(blocked.json.reason, /tdd: required/);
  edit(dir, 'status.txt', 'ok');
  const r = stop(dir);
  assert.equal(r.json.decision, 'block');
  assert.match(r.json.reason, /^forge: в этой задаче менялся код \(lib\/a\.mjs, status\.txt\), а тесты — нет/);
});

test('stop tdd: counts as an active reminder for the window cursor', () => {
  // docs off, no release section, tdd required: the cursor exists and the window works (review is on by default)
  const dir = tddProject({ docs: { remind: false } });
  assert.equal(state(dir).docs.offset, logSize(dir), 'tdd required: the cursor is kept');
  edit(dir, 'lib/a.mjs', 'export const a = 1;\n');
  assert.match(stop(dir).json.reason, TDD_REASON);
  assert.equal(state(dir).docs.offset, logSize(dir));

  // the same with tdd encouraged: every reminder is off → the cursor is dropped as before
  writeProfile(dir, { verify: { on_stop: 'off' }, docs: { remind: false }, review: { remind: false }, tdd: 'encouraged' });
  edit(dir, 'lib/a.mjs', 'export const a = 2;\n');
  assert.equal(stop(dir).stdout, '');
  assert.equal(state(dir).docs, undefined, 'all reminders off: the cursor is dropped');

  // back to required: the first stop only sets the cursor again, then it reminds
  writeProfile(dir, { verify: { on_stop: 'off' }, docs: { remind: false }, review: { remind: false }, tdd: 'required' });
  edit(dir, 'lib/a.mjs', 'export const a = 3;\n');
  assert.equal(stop(dir).stdout, '', 'no cursor yet → only set it');
  assert.equal(state(dir).docs.offset, logSize(dir));
  edit(dir, 'lib/a.mjs', 'export const a = 4;\n');
  assert.match(stop(dir).json.reason, TDD_REASON);
});
