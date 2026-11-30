import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolveBase, shq } from '../lib/finish.mjs';
import { git, gitRepo, runCli, write } from './helpers.mjs';
import { PROFILE, repo, commit, featureRepo, finish, ids, checkOf, cmds, noteIds, addOrigin } from './finish-helpers.mjs';

test('finish: a ready branch — ok checks, verify recorded in state, merge steps without push when there is no origin', () => {
  const dir = featureRepo();
  const r = finish(dir);
  assert.equal(r.code, 0, r.stderr);
  const j = r.json;
  assert.equal(j.ok, true);
  assert.equal(j.branch, 'feat/x');
  assert.equal(j.base, 'main');
  assert.equal(j.base_source, 'protected');
  assert.equal(j.flow, null);
  assert.deepEqual([j.ahead, j.behind], [1, 0]);
  assert.deepEqual(ids(r), ['branch', 'clean', 'verify', 'flow-unset']);
  assert.equal(checkOf(r, 'branch').message, 'feat/x: 1 коммит для вливания в main');
  assert.equal(checkOf(r, 'verify').level, 'ok');
  assert.equal(j.verify.ok, true);
  assert.match(j.verify.summary, /test: ok/);
  assert.deepEqual(cmds(r, 'merge'), ['git switch main', 'git merge feat/x', 'git branch -d feat/x']);
  assert.ok(j.steps.merge.every((s) => s.cwd === dir));
  assert.deepEqual(j.steps.pr, []);
  assert.deepEqual(noteIds(r, 'pr'), ['no-origin']);
  const state = JSON.parse(readFileSync(join(dir, '.forge', 'state.json'), 'utf8'));
  assert.equal(state.verify.ok, true);
  assert.equal(state.failures.verify_streak, 0);
  // read-only: still on the branch, nothing merged
  assert.equal(git(dir, 'branch', '--show-current'), 'feat/x');
  assert.equal(git(dir, 'rev-list', '--count', 'main'), '1');
});

test('finish: verify runs over the branch files (not the edit log) and the full test, not test_fast', () => {
  const profile = {
    commands: {
      test: 'echo full > .forge/test.txt',
      test_fast: 'echo fast > .forge/test.txt',
      lint: { run: 'printf "%s\\n" {files} > .forge/lint.txt' },
    },
    verify: { steps: ['lint', 'test'] },
    git: { protected_branches: ['main'] },
  };
  const dir = featureRepo(profile, { 'src/a.js': 'a\n', 'src/b.js': 'b\n' });
  const r = finish(dir);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.deepEqual(readFileSync(join(dir, '.forge', 'lint.txt'), 'utf8').trim().split('\n'), ['src/a.js', 'src/b.js']);
  assert.equal(readFileSync(join(dir, '.forge', 'test.txt'), 'utf8').trim(), 'full');
});

test('finish: detached HEAD fails and stops', () => {
  const dir = featureRepo();
  git(dir, 'switch', '-q', '--detach');
  const r = finish(dir);
  assert.equal(r.code, 1);
  assert.equal(r.json.ok, false);
  assert.deepEqual(ids(r), ['detached']);
  assert.equal(r.json.verify, null);
  assert.deepEqual(r.json.steps, { merge: [], pr: [] });
});

test('finish: on the base branch, and a branch with no commits ahead', () => {
  const dir = repo();
  let r = finish(dir);
  assert.equal(r.code, 1);
  assert.deepEqual(ids(r), ['on-base']);
  git(dir, 'switch', '-q', '-c', 'feat/empty');
  r = finish(dir);
  assert.equal(r.code, 1);
  assert.deepEqual(ids(r), ['no-commits']);
  assert.equal(r.json.ahead, 0);
  assert.equal(r.json.verify, null);
});

test('finish: uncommitted tracked change fails and verify is not run', () => {
  const dir = featureRepo();
  write(dir, 'src/a.js', 'changed\n');
  const r = finish(dir);
  assert.equal(r.code, 1);
  assert.equal(checkOf(r, 'dirty').level, 'fail');
  assert.equal(r.json.verify, null);
  assert.ok(!ids(r).includes('verify'));
  assert.ok(!existsSync(join(dir, '.forge', 'state.json')));
  // text mode: no commands until the ✗ are fixed
  const text = runCli(['finish'], { cwd: dir });
  assert.equal(text.code, 1);
  assert.match(text.stdout, /✗ в рабочем дереве есть незакоммиченные изменения/);
  assert.match(text.stdout, /Сначала исправь пункты с ✗/);
  assert.doesNotMatch(text.stdout, /git merge/);
});

test('finish: untracked files are a warning listing up to five names', () => {
  const dir = featureRepo();
  for (let i = 1; i <= 7; i++) write(dir, `new${i}.txt`, 'x');
  const r = finish(dir);
  assert.equal(r.code, 0);
  const c = checkOf(r, 'untracked');
  assert.equal(c.level, 'warn');
  assert.match(c.message, /new1\.txt, new2\.txt, new3\.txt, new4\.txt, new5\.txt и ещё 2$/);
});

test('finish: base moved ahead — behind warning with the count; rebase before push, merge after', () => {
  const dir = featureRepo();
  git(dir, 'switch', '-q', 'main');
  commit(dir, { 'm1.txt': '1' });
  commit(dir, { 'm2.txt': '2' });
  git(dir, 'switch', '-q', 'feat/x');
  let r = finish(dir);
  assert.equal(r.code, 0);
  assert.equal(r.json.behind, 2);
  let c = checkOf(r, 'behind');
  assert.equal(c.level, 'warn');
  assert.match(c.message, /в main 2 коммита, которых нет в feat\/x/);
  assert.match(c.message, /git rebase main/);
  addOrigin(dir);
  git(dir, 'push', '-q', '-u', 'origin', 'feat/x');
  r = finish(dir);
  c = checkOf(r, 'behind');
  assert.match(c.message, /git merge main/);
});

test('finish: a failing verify step fails the check and is recorded; --no-verify skips it', () => {
  const dir = featureRepo({ ...PROFILE, commands: { test: 'false' } });
  let r = finish(dir);
  assert.equal(r.code, 1);
  const c = checkOf(r, 'verify-failed');
  assert.equal(c.level, 'fail');
  assert.match(c.message, /«test»/);
  assert.equal(r.json.verify.ok, false);
  assert.equal(r.json.verify.failed_step, 'test');
  assert.equal(runCli(['state', 'get', 'verify.ok'], { cwd: dir }).stdout.trim(), 'false');
  r = finish(dir, ['--no-verify']);
  assert.equal(r.code, 0);
  assert.equal(checkOf(r, 'verify-skipped').level, 'warn');
  assert.equal(r.json.verify, null);
});

test('finish: empty verify.steps is a warning', () => {
  const dir = featureRepo({ git: { protected_branches: ['main'] } });
  const r = finish(dir);
  assert.equal(r.code, 0);
  assert.equal(checkOf(r, 'no-verify-steps').level, 'warn');
});

test('finish: --base — an existing branch is used, an unknown one fails', () => {
  const dir = featureRepo();
  git(dir, 'branch', 'develop', 'main');
  let r = finish(dir, ['--base', 'develop']);
  assert.equal(r.code, 0);
  assert.equal(r.json.base, 'develop');
  assert.equal(r.json.base_source, 'flag');
  r = finish(dir, ['--base=nope']);
  assert.equal(r.code, 1);
  assert.deepEqual(ids(r), ['no-base']);
  assert.match(checkOf(r, 'no-base').message, /«nope»/);
});

test('finish: no base found — no origin and no protected branch exists locally', () => {
  const dir = featureRepo({ ...PROFILE, git: { protected_branches: ['release/*', 'trunk'] } });
  let r = finish(dir);
  assert.equal(r.code, 1);
  assert.deepEqual(ids(r), ['no-base']);
  assert.match(checkOf(r, 'no-base').message, /--base <ветка>/);
  // origin/HEAD exists but its branch is not local: the message covers that case too
  addOrigin(dir);
  git(dir, 'switch', '-q', 'feat/x');
  git(dir, 'branch', '-q', '-m', 'main', 'old-main');
  r = finish(dir);
  assert.deepEqual(ids(r), ['no-base']);
  assert.match(checkOf(r, 'no-base').message, /ветка по умолчанию у origin неизвестна или её нет локально/);
});

test('resolveBase: --base, then origin/HEAD, then the first plain protected branch that exists', () => {
  const dir = featureRepo();
  git(dir, 'branch', 'trunk', 'main');
  const profile = { git: { protected_branches: ['release/*', '!x', 'nope', 'trunk', 'main'] } };
  assert.deepEqual(resolveBase(dir, profile), { base: 'trunk', source: 'protected' });
  assert.deepEqual(resolveBase(dir, profile, 'main'), { base: 'main', source: 'flag' });
  assert.equal(resolveBase(dir, profile, 'missing'), null);
  addOrigin(dir);
  assert.deepEqual(resolveBase(dir, profile), { base: 'main', source: 'origin' });
});

test('finish: usage errors and no profile', () => {
  const dir = featureRepo();
  for (const args of [['--bogus'], ['extra'], ['--base']]) {
    const r = runCli(['finish', ...args], { cwd: dir });
    assert.equal(r.code, 2, args.join(' '));
    assert.match(r.stderr, /forge finish \[--base <ветка>\] \[--no-verify\] \[--json\]/);
  }
  const bare = gitRepo();
  const r = runCli(['finish'], { cwd: bare });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /нет профиля — сначала forge init/);
});

test('shq: safe words stay bare, everything else is single-quoted', () => {
  assert.equal(shq('feat/x-1_2.3@a:b'), 'feat/x-1_2.3@a:b');
  assert.equal(shq('/tmp/my dir'), "'/tmp/my dir'");
  assert.equal(shq("it's"), "'it'\\''s'");
  assert.equal(shq('C:\\Users\\a'), "'C:\\Users\\a'");
});
