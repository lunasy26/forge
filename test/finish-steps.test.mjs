import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { analyzeFinish } from '../lib/finish.mjs';
import { loadProfile } from '../lib/profile.mjs';
import { configureRepo, git, gitRepo, runCli, tempDir, write, writeProfile } from './helpers.mjs';
import { PROFILE, EMPTY_CHANGELOG, repo, commit, featureRepo, finish, ids, checkOf, cmds, noteIds, runSteps, dashCPath, samePath, addOrigin } from './finish-helpers.mjs';

test('finish: with origin — push and remote delete steps, protected base note, pr steps, not-github note', () => {
  const dir = featureRepo();
  addOrigin(dir);
  git(dir, 'push', '-q', '-u', 'origin', 'feat/x');
  const r = finish(dir);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.json.base_source, 'origin');
  assert.deepEqual(cmds(r, 'merge'), [
    'git switch main',
    'git merge feat/x',
    'git push origin main',
    'git push origin --delete feat/x',
    'git branch -d feat/x',
  ]);
  assert.deepEqual(noteIds(r, 'merge'), ['base-protected']);
  assert.deepEqual(cmds(r, 'pr'), ['git push -u origin feat/x', 'gh pr create --base main --head feat/x --fill']);
  assert.ok(noteIds(r, 'pr').includes('not-github'));
});

test('analyzeFinish: gh missing is a pr note; a GitHub origin is not flagged; no remote delete without upstream', () => {
  const dir = featureRepo();
  git(dir, 'remote', 'add', 'origin', 'git@github.com:example/project.git');
  const { profile } = loadProfile(dir);
  const r = analyzeFinish(dir, profile, { verify: false, hasGh: false });
  assert.equal(r.ok, true);
  assert.deepEqual(r.notes.filter((n) => n.flow === 'pr').map((n) => n.id), ['no-gh']);
  assert.deepEqual(r.steps.merge.map((s) => s.cmd), ['git switch main', 'git merge feat/x', 'git push origin main', 'git branch -d feat/x']);
  const withGh = analyzeFinish(dir, profile, { verify: false, hasGh: true });
  assert.deepEqual(withGh.notes.filter((n) => n.flow === 'pr'), []);
});

test('finish: base checked out in another worktree — merge there, no local delete, dirty base noted', () => {
  const main = repo();
  const wt = join(tempDir('forge-wt-'), 'feat');
  git(main, 'worktree', 'add', '-q', wt, '-b', 'feat/x');
  commit(wt, { 'src/a.js': 'a\n' }, 'feat: a');
  let r = finish(wt);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.equal(r.json.base, 'main');
  // git prints C:/… on Windows and macOS temp dirs are symlinks: compare the -C path by realpath
  const [step] = cmds(r, 'merge');
  assert.equal(cmds(r, 'merge').length, 1);
  assert.match(step, / merge feat\/x$/);
  assert.ok(samePath(dashCPath(step), main), step);
  assert.ok(r.json.steps.merge.every((s) => s.cwd === wt));
  assert.deepEqual(noteIds(r, 'merge'), ['branch-in-worktree']);
  const deleteHint = /(git -C .+ branch -d feat\/x)$/.exec(r.json.notes[0].message);
  assert.ok(deleteHint, r.json.notes[0].message);
  assert.ok(samePath(dashCPath(deleteHint[1]), main), deleteHint[1]);
  write(main, 'tracked.txt', 'x');
  git(main, 'add', 'tracked.txt');
  r = finish(wt);
  assert.deepEqual(noteIds(r, 'merge'), ['base-worktree-dirty', 'branch-in-worktree']);
});

test('finish: an upstream behind the branch — remote delete comes before git branch -d, and the steps run in order', () => {
  const dir = featureRepo();
  const bare = addOrigin(dir);
  git(dir, 'push', '-q', '-u', 'origin', 'feat/x');
  commit(dir, { 'src/b.js': 'b\n' }, 'feat: b'); // not pushed: origin/feat/x is behind
  const r = finish(dir, ['--no-verify']);
  assert.equal(r.code, 0, r.stderr);
  const steps = cmds(r, 'merge');
  assert.deepEqual(steps, [
    'git switch main',
    'git merge feat/x',
    'git push origin main',
    'git push origin --delete feat/x',
    'git branch -d feat/x',
  ]);
  runSteps(r.json.steps.merge);
  assert.equal(git(dir, 'branch', '--list', 'feat/x'), '');
  assert.equal(git(bare, 'branch', '--list', 'feat/x'), '');
  assert.equal(git(bare, 'rev-parse', 'main'), git(dir, 'rev-parse', 'main'));
});

test('finish: the remote delete uses the tracked remote and branch name', () => {
  const dir = featureRepo();
  addOrigin(dir);
  const fork = tempDir('forge-fork-');
  git(fork, 'init', '-q', '--bare', '-b', 'main');
  git(dir, 'remote', 'add', 'fork', fork);
  git(dir, 'push', '-q', 'fork', 'feat/x:work/renamed');
  git(dir, 'branch', '-q', '-u', 'fork/work/renamed', 'feat/x');
  const r = finish(dir, ['--no-verify']);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(cmds(r, 'merge'), [
    'git switch main',
    'git merge feat/x',
    'git push origin main',
    'git push fork --delete work/renamed',
    'git branch -d feat/x',
  ]);
  runSteps(r.json.steps.merge);
  assert.equal(git(fork, 'branch', '--list', 'work/renamed'), '');
});

test('finish: a local base behind its fetched upstream — base-stale warning; after updating the base, behind shows', () => {
  const dir = featureRepo();
  const bare = addOrigin(dir);
  git(dir, 'branch', '-q', '-u', 'origin/main', 'main');
  const other = join(tempDir('forge-other-'), 'clone');
  git(dir, 'clone', '-q', bare, other);
  configureRepo(other);
  commit(other, { 'upstream.txt': 'u\n' }, 'upstream change');
  git(other, 'push', '-q', 'origin', 'main');
  git(dir, 'fetch', '-q');

  let r = finish(dir, ['--no-verify']);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.json.behind, 0);
  const c = checkOf(r, 'base-stale');
  assert.equal(c.level, 'warn');
  assert.match(c.message, /^локальная main отстаёт от origin\/main на 1 коммит: /);
  assert.match(c.message, /git pull --ff-only на main/);
  assert.ok(!ids(r).includes('behind'));

  git(dir, 'fetch', '-q', 'origin', 'main:main');
  r = finish(dir, ['--no-verify']);
  assert.ok(!ids(r).includes('base-stale'));
  assert.equal(r.json.behind, 1);
  assert.equal(checkOf(r, 'behind').level, 'warn');
});

test('finish: a package with its own profile inside a repository — paths are relative to the package', () => {
  const dir = gitRepo();
  appendFileSync(join(dir, '.git', 'info', 'exclude'), '.forge/\n');
  const pkg = join(dir, 'pkg');
  const profile = {
    commands: { test: 'true', lint: { run: 'printf "%s\\n" {files} > .forge/lint.txt' } },
    verify: { steps: ['lint', 'test'] },
    git: { protected_branches: ['main'] },
    release: { remind: false },
  };
  writeProfile(pkg, profile);
  commit(dir, { 'pkg/CHANGELOG.md': EMPTY_CHANGELOG, 'pkg/README.md': '# pkg\n' }, 'init pkg');
  git(dir, 'switch', '-q', '-c', 'feat/x');
  // only a changelog edit inside the package and a code change outside it
  commit(dir, { 'pkg/CHANGELOG.md': `${EMPTY_CHANGELOG}\n`, 'other/a.js': 'a\n' });
  let r = finish(pkg);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.ok(!ids(r).includes('unreleased-empty'), JSON.stringify(r.json.checks));
  assert.deepEqual(readFileSync(join(pkg, '.forge', 'lint.txt'), 'utf8').trim().split('\n'), ['CHANGELOG.md']);

  commit(dir, { 'pkg/src/b.js': 'b\n' });
  write(dir, 'pkg/new.txt', 'x');
  write(dir, 'outside.txt', 'x');
  r = finish(pkg);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.match(checkOf(r, 'unreleased-empty').message, /\(src\/b\.js\)/);
  assert.match(checkOf(r, 'untracked').message, /: new\.txt$/);
  assert.deepEqual(readFileSync(join(pkg, '.forge', 'lint.txt'), 'utf8').trim().split('\n'), ['CHANGELOG.md', 'src/b.js']);
});

test('finish: git.flow pr — text shows only the pr flow; flow unset — warning and both lists', () => {
  const dir = featureRepo({ ...PROFILE, git: { protected_branches: ['main'], flow: 'pr' } });
  addOrigin(dir);
  let r = runCli(['finish'], { cwd: dir });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /^forge finish: feat\/x → main \(origin\/HEAD\), впереди 1, позади 0$/m);
  assert.match(r.stdout, /Способ: pr \(git\.flow\)/);
  assert.match(r.stdout, /1\. git push -u origin feat\/x/);
  assert.match(r.stdout, /2\. gh pr create --base main --head feat\/x --fill/);
  assert.doesNotMatch(r.stdout, /git switch main/);
  assert.doesNotMatch(r.stdout, /способ вливания не выбран/);

  const plain = featureRepo();
  r = runCli(['finish'], { cwd: plain });
  assert.equal(r.code, 0);
  assert.match(r.stdout, /! способ вливания не выбран \(git\.flow\)/);
  assert.match(r.stdout, /merge — слить локально:\n {2}1\. git switch main/);
  assert.match(r.stdout, /pr — pull request:\n {2}! нет удалённого репозитория origin/);
});

test('finish: unreleased-empty warns about code changes with an empty [Unreleased], not about docs-only branches', () => {
  const profile = { ...PROFILE, release: { remind: false } };
  const code = repo(profile);
  commit(code, { 'CHANGELOG.md': EMPTY_CHANGELOG }, 'docs: changelog');
  git(code, 'switch', '-q', '-c', 'feat/x');
  commit(code, { 'src/a.js': 'a\n' });
  let r = finish(code);
  assert.equal(r.code, 0);
  const c = checkOf(r, 'unreleased-empty');
  assert.equal(c.level, 'warn');
  assert.match(c.message, /src\/a\.js/);
  assert.match(c.message, /CHANGELOG\.md/);

  const docs = repo(profile);
  commit(docs, { 'CHANGELOG.md': EMPTY_CHANGELOG }, 'docs: changelog');
  git(docs, 'switch', '-q', '-c', 'docs/x');
  commit(docs, { 'docs/x.md': '# x\n' });
  r = finish(docs);
  assert.equal(r.code, 0);
  assert.ok(!ids(r).includes('unreleased-empty'));
});
