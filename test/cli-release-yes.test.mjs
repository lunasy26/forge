import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { configureRepo, git, gitPath, gitRepo, noHooksPath, tempDir, write, writeProfile } from './helpers.mjs';
import { runCli, RELEASE_CHANGELOG, RELEASE_PROFILE, releaseRepo } from './cli-helpers.mjs';

// forge release --yes: the release itself and its rollback (Russian texts).

test('release --yes: moves the changelog, bumps files, commits and tags without pushing', () => {
  const dir = releaseRepo();
  const before = git(dir, 'rev-parse', 'HEAD');
  const r = runCli(['release', 'minor', '--yes', '--date', '2026-03-04'], { cwd: dir });
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /Тег: v0\.2\.0/);
  assert.match(r.stdout, /Отправить: git push origin main && git push origin v0\.2\.0/);

  const changelog = readFileSync(join(dir, 'CHANGELOG.md'), 'utf8');
  assert.match(changelog, /## \[Unreleased\]\n\n## \[0\.2\.0\] — 2026-03-04\n\n### Added\n- Новая команда/);
  assert.match(readFileSync(join(dir, 'package.json'), 'utf8'), /^\{\n {2}"name": "x",\n {2}"version": "0\.2\.0"\n\}\n$/);
  assert.match(readFileSync(join(dir, 'README.md'), 'utf8'), /badge\/version-0\.2\.0-blue/);

  assert.equal(git(dir, 'log', '-1', '--format=%s'), 'chore(release): 0.2.0');
  assert.equal(git(dir, 'rev-parse', 'HEAD~1'), before);
  assert.equal(git(dir, 'status', '--porcelain'), '');
  assert.equal(git(dir, 'cat-file', '-t', 'v0.2.0'), 'tag', 'annotated tag');
  assert.equal(git(dir, 'rev-parse', 'v0.2.0^{commit}'), git(dir, 'rev-parse', 'HEAD'));
  assert.match(r.stdout, new RegExp(git(dir, 'rev-parse', '--short=7', 'HEAD')));
  assert.equal(git(dir, 'remote'), '', 'nothing was pushed (no remote exists)');
  assert.equal(runCli(['release', '--check'], { cwd: dir }).code, 0);
});

test('release --yes: an explicit version works, and a lower one is refused', () => {
  const dir = releaseRepo();
  const low = runCli(['release', '0.0.5', '--yes'], { cwd: dir });
  assert.equal(low.code, 1);
  assert.match(low.stdout, /✗ версия 0\.0\.5 не больше текущей 0\.1\.0/);
  assert.equal(git(dir, 'status', '--porcelain'), '');
  const ok = runCli(['release', '1.0.0', '--yes', '--date', '2026-03-04'], { cwd: dir });
  assert.equal(ok.code, 0, ok.stdout + ok.stderr);
  assert.equal(git(dir, 'tag', '--list', 'v1.0.0'), 'v1.0.0');
});

test('release --yes: refused on a dirty tree, an existing tag or without a level; nothing changes', () => {
  const dir = releaseRepo();
  const head = git(dir, 'rev-parse', 'HEAD');

  assert.equal(runCli(['release', '--yes'], { cwd: dir }).code, 2, 'missing level is a usage error');

  write(dir, 'README.md', '# X changed\n');
  const dirty = runCli(['release', 'minor', '--yes'], { cwd: dir });
  assert.equal(dirty.code, 1);
  assert.match(dirty.stdout, /✗ .*незакоммиченные изменения/);
  git(dir, 'checkout', '--', 'README.md');

  git(dir, 'tag', 'v0.2.0');
  const tagged = runCli(['release', 'minor', '--yes'], { cwd: dir });
  assert.equal(tagged.code, 1);
  assert.match(tagged.stdout, /✗ тег v0\.2\.0 уже существует/);

  assert.equal(git(dir, 'rev-parse', 'HEAD'), head);
  assert.equal(git(dir, 'status', '--porcelain'), '');
  assert.equal(readFileSync(join(dir, 'CHANGELOG.md'), 'utf8'), RELEASE_CHANGELOG);

  const bare = gitRepo();
  writeProfile(bare, RELEASE_PROFILE);
  const outside = runCli(['release', 'patch', '--yes'], { cwd: bare });
  assert.equal(outside.code, 1);
});

test('release --yes: a failing commit restores every changed file and leaves no tag', () => {
  const dir = releaseRepo();
  const hooks = join(dir, 'test-hooks');
  write(dir, 'test-hooks/pre-commit', '#!/bin/sh\necho "no commits today" >&2\nexit 1\n');
  chmodSync(join(hooks, 'pre-commit'), 0o755);
  git(dir, 'config', 'core.hooksPath', gitPath(hooks));
  git(dir, 'add', 'test-hooks');
  git(dir, 'config', 'core.hooksPath', noHooksPath());
  git(dir, 'commit', '-q', '-m', 'chore: hook');
  git(dir, 'config', 'core.hooksPath', gitPath(hooks));
  const head = git(dir, 'rev-parse', 'HEAD');

  const r = runCli(['release', 'minor', '--yes', '--date', '2026-03-04'], { cwd: dir });
  assert.equal(r.code, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /✗ git commit не удался/);
  assert.match(r.stdout, /Файлы возвращены в исходное состояние/);
  assert.equal(git(dir, 'rev-parse', 'HEAD'), head);
  assert.equal(git(dir, 'status', '--porcelain'), '', 'working tree and index are back to HEAD');
  assert.equal(readFileSync(join(dir, 'CHANGELOG.md'), 'utf8'), RELEASE_CHANGELOG);
  assert.match(readFileSync(join(dir, 'package.json'), 'utf8'), /"version": "0\.1\.0"/);
  assert.equal(git(dir, 'tag', '--list', 'v0.2.0'), '');
});

test('release --yes: refused in a repository without commits; nothing is written', () => {
  const dir = tempDir();
  git(dir, 'init', '-q', '-b', 'main');
  configureRepo(dir);
  writeProfile(dir, { release: { version_files: ['package.json'] } });
  write(dir, 'CHANGELOG.md', RELEASE_CHANGELOG);
  write(dir, 'package.json', '{ "version": "0.1.0" }\n');
  const r = runCli(['release', 'minor', '--yes'], { cwd: dir });
  assert.equal(r.code, 1);
  assert.match(r.stdout, /✗ .*нет коммитов/);
  assert.equal(readFileSync(join(dir, 'CHANGELOG.md'), 'utf8'), RELEASE_CHANGELOG);
  assert.equal(git(dir, 'tag', '--list'), '');
  assert.equal(runCli(['release', 'minor'], { cwd: dir }).code, 0, 'the preview still works');
});

test('release --yes: refused on a detached HEAD; a non-default branch is warned about', () => {
  const dir = releaseRepo();
  git(dir, 'checkout', '-q', '--detach');
  const head = git(dir, 'rev-parse', 'HEAD');
  const detached = runCli(['release', 'minor', '--yes'], { cwd: dir });
  assert.equal(detached.code, 1);
  assert.match(detached.stdout, /✗ HEAD отсоединён — переключись на ветку/);
  assert.equal(git(dir, 'rev-parse', 'HEAD'), head);
  assert.equal(git(dir, 'status', '--porcelain'), '');
  assert.equal(runCli(['release'], { cwd: dir }).code, 0, 'the preview works on a detached HEAD');

  // no origin/HEAD: main and master are the default branches
  git(dir, 'checkout', '-q', '-b', 'feat/x');
  const feature = runCli(['release', 'minor', '--yes', '--date', '2026-03-04'], { cwd: dir });
  assert.equal(feature.code, 0, feature.stdout);
  assert.match(feature.stdout, /! выпуск не с ветки main\/master \(сейчас feat\/x\)/);
  assert.match(feature.stdout, /Отправить: git push origin feat\/x && git push origin v0\.2\.0/);

  const master = releaseRepo();
  git(master, 'branch', '-m', 'master');
  const ok = runCli(['release', 'minor', '--yes', '--date', '2026-03-04'], { cwd: master });
  assert.equal(ok.code, 0, ok.stdout);
  assert.doesNotMatch(ok.stdout, /выпуск не с ветки/);
  assert.doesNotMatch(runCli(['release', 'patch', '--yes'], { cwd: releaseRepo() }).stdout, /выпуск не с ветки/);
});

test('release --yes: a failing tag after a successful commit undoes the commit and restores every file', () => {
  const dir = releaseRepo();
  // the tag step fails: signing is requested and the signer does not exist. gpg.format is pinned locally,
  // otherwise a developer's global ssh signer (gpg.format=ssh) would be called instead of `false`.
  git(dir, 'config', 'gpg.format', 'openpgp');
  git(dir, 'config', 'gpg.program', 'false');
  git(dir, 'config', 'tag.gpgSign', 'true');
  const head = git(dir, 'rev-parse', 'HEAD');
  const tags = git(dir, 'tag', '--list');
  const changelog = readFileSync(join(dir, 'CHANGELOG.md'), 'utf8');
  const pkg = readFileSync(join(dir, 'package.json'), 'utf8');
  const readme = readFileSync(join(dir, 'README.md'), 'utf8');

  const r = runCli(['release', 'minor', '--yes', '--date', '2026-03-04'], { cwd: dir });
  assert.equal(r.code, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /✗ git tag не удался/);
  assert.match(r.stdout, /Файлы возвращены в исходное состояние/);
  assert.equal(git(dir, 'rev-parse', 'HEAD'), head, 'the release commit is gone');
  assert.equal(git(dir, 'tag', '--list'), tags);
  assert.equal(git(dir, 'status', '--porcelain'), '', 'index and tree are back to HEAD');
  assert.equal(readFileSync(join(dir, 'CHANGELOG.md'), 'utf8'), changelog);
  assert.equal(readFileSync(join(dir, 'package.json'), 'utf8'), pkg);
  assert.equal(readFileSync(join(dir, 'README.md'), 'utf8'), readme);
});
