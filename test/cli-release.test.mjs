import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { git, gitRepo, write, writeProfile } from './helpers.mjs';
import { runCli, RELEASE_CHANGELOG, RELEASE_PROFILE, releaseRepo } from './cli-helpers.mjs';

// forge release: --check, preview and the version files (Russian texts).

test('release: every form says so when the release section is not configured', () => {
  const dir = gitRepo();
  writeProfile(dir, {});
  for (const args of [['release'], ['release', '--check'], ['release', 'minor', '--yes']]) {
    const r = runCli(args, { cwd: dir });
    assert.equal(r.code, 1, args.join(' '));
    assert.match(r.stdout, /✗ раздел release в профиле не настроен — forge init предложит его, если проект выпускается/);
  }
});

test('release --check: clean project passes, each problem kind is reported', () => {
  const dir = releaseRepo();
  const ok = runCli(['release', '--check'], { cwd: dir });
  assert.equal(ok.code, 0, ok.stdout);
  assert.equal(ok.stdout.trim(), '✓ Журнал изменений в порядке');
  assert.equal(runCli(['release', '--check', '--json'], { cwd: dir }).stdout.trim(), '[]');

  // version file out of step with the changelog
  write(dir, 'package.json', '{\n  "version": "0.0.9"\n}\n');
  const mismatch = runCli(['release', '--check', '--json'], { cwd: dir });
  assert.equal(mismatch.code, 1);
  const [issue] = JSON.parse(mismatch.stdout);
  assert.equal(issue.code, 'version-mismatch');
  assert.equal(issue.level, 'error');
  assert.equal(issue.path, 'package.json');
  assert.match(runCli(['release', '--check'], { cwd: dir }).stdout, /✗ package\.json: .*0\.0\.9.*0\.1\.0/);

  // unreadable version file
  write(dir, 'package.json', '{ "name": "x" }\n');
  assert.equal(JSON.parse(runCli(['release', '--check', '--json'], { cwd: dir }).stdout)[0].code, 'version-file-unreadable');

  // changelog error from checkChangelog
  write(dir, 'package.json', '{ "version": "0.1.0" }\n');
  write(dir, 'CHANGELOG.md', '# Changelog\n\n## [0.1.0] — 2026-01-01\n\n### Added\n- Первая версия\n');
  const noUnreleased = runCli(['release', '--check'], { cwd: dir });
  assert.equal(noUnreleased.code, 1);
  assert.match(noUnreleased.stdout, /✗ CHANGELOG\.md: .*\[no-unreleased\]/);

  // changelog file missing
  git(dir, 'rm', '-q', '-f', 'CHANGELOG.md');
  const missing = JSON.parse(runCli(['release', '--check', '--json'], { cwd: dir }).stdout);
  assert.ok(missing.some((i) => i.code === 'changelog-missing' && i.level === 'error' && i.path === 'CHANGELOG.md'));
});

test('release --check: a changelog warning and a missing tag are warnings, not failures', () => {
  const dir = releaseRepo({ tag: false });
  const noTag = runCli(['release', '--check'], { cwd: dir });
  assert.equal(noTag.code, 0);
  assert.match(noTag.stdout, /! .*тега v0\.1\.0 нет \[tag-missing\]/);

  git(dir, 'tag', '-a', 'v0.1.0', '-m', 'release 0.1.0');
  write(dir, 'CHANGELOG.md', `${RELEASE_CHANGELOG}\n## Прочее\n`);
  const warn = runCli(['release', '--check'], { cwd: dir });
  assert.equal(warn.code, 0);
  assert.match(warn.stdout, /! CHANGELOG\.md: .*\[bad-heading\]/);
});

test('release: preview heading uses the separator of the latest version heading', () => {
  const dir = releaseRepo({ changelog: '# Changelog\n\n## [Unreleased]\n\n### Added\n- Новая команда\n\n## [0.1.0] - 2026-01-01\n\n### Added\n- Первая версия\n' });
  const r = runCli(['release', '--date', '2026-03-04'], { cwd: dir });
  assert.match(r.stdout, /CHANGELOG\.md: \[Unreleased\] → \[0\.2\.0\] - 2026-03-04/);
  const j = JSON.parse(runCli(['release', '--json', '--date', '2026-03-04'], { cwd: dir }).stdout);
  assert.equal(j.files[0].to, '[0.2.0] - 2026-03-04');
});

test('release: preview suggests the level and lists every file, changing nothing', () => {
  const dir = releaseRepo();
  const r = runCli(['release', '--date', '2026-03-04'], { cwd: dir });
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /Уровень: minor \(есть Added\)/);
  assert.match(r.stdout, /0\.1\.0 → 0\.2\.0/);
  assert.match(r.stdout, /CHANGELOG\.md: \[Unreleased\] → \[0\.2\.0\] — 2026-03-04/);
  assert.match(r.stdout, /package\.json: 0\.1\.0 → 0\.2\.0/);
  assert.match(r.stdout, /README\.md: 0\.1\.0 → 0\.2\.0/);
  assert.match(r.stdout, /Тег: v0\.2\.0/);
  assert.match(r.stdout, /Коммит: chore\(release\): 0\.2\.0/);
  assert.match(r.stdout, /Выпустить: forge release minor --date 2026-03-04 --yes/);
  assert.equal(git(dir, 'status', '--porcelain'), '');

  const json = JSON.parse(runCli(['release', 'patch', '--json'], { cwd: dir }).stdout);
  assert.equal(json.level, 'patch');
  assert.equal(json.current, '0.1.0');
  assert.equal(json.next, '0.1.1');
  assert.equal(json.tag, 'v0.1.1');
  assert.equal(json.commit, 'chore(release): 0.1.1');
  assert.deepEqual(json.files.map((f) => f.path), ['CHANGELOG.md', 'package.json', 'README.md']);
  assert.deepEqual(json.files[1], { path: 'package.json', from: '0.1.0', to: '0.1.1' });
});

test('release: nothing to release when [Unreleased] is empty; bad arguments are usage errors', () => {
  const dir = releaseRepo({ changelog: '# Changelog\n\n## [Unreleased]\n\n## [0.1.0] — 2026-01-01\n\n### Added\n- Первая версия\n' });
  const r = runCli(['release'], { cwd: dir });
  assert.equal(r.code, 1);
  assert.match(r.stdout, /✗ в \[Unreleased\] пусто — выпускать нечего/);
  assert.equal(runCli(['release', 'minor', '--yes'], { cwd: dir }).code, 1);
  assert.equal(runCli(['release', 'huge'], { cwd: dir }).code, 2);
  assert.equal(runCli(['release', '--date', '2026-02-31'], { cwd: dir }).code, 2);
  assert.equal(runCli(['release', '--date'], { cwd: dir }).code, 2);
  assert.equal(runCli(['release', '--bogus'], { cwd: dir }).code, 2);
});

test('doctor: shows the changelog line only when release is configured', () => {
  const plain = gitRepo();
  writeProfile(plain, {});
  assert.doesNotMatch(runCli(['doctor'], { cwd: plain }).stdout, /Журнал изменений/);

  const dir = releaseRepo();
  assert.match(runCli(['doctor'], { cwd: dir }).stdout, /✓ Журнал изменений в порядке/);
  write(dir, 'package.json', '{ "version": "0.0.9" }\n');
  assert.match(runCli(['doctor'], { cwd: dir }).stdout, /✗ Журнал изменений: 1 замечание — forge release --check/);
  write(dir, 'package.json', '{ "version": "0.1.0" }\n');
  git(dir, 'tag', '-d', 'v0.1.0');
  assert.match(runCli(['doctor'], { cwd: dir }).stdout, /! Журнал изменений: 1 замечание — forge release --check/);
});

test('release: with no releases in the changelog and no tags, the current version comes from the version files', () => {
  const changelog = '# Changelog\n\n## [Unreleased]\n\n### Added\n- Новая команда\n';
  const dir = releaseRepo({ changelog, tag: false, profile: { release: { version_files: ['package.json'] } } });
  write(dir, 'package.json', '{\n  "name": "x",\n  "version": "2.4.0"\n}\n');
  git(dir, 'commit', '-q', '-am', 'chore: version');
  assert.equal(runCli(['release', '--check'], { cwd: dir }).code, 0);
  const r = runCli(['release'], { cwd: dir });
  assert.equal(r.code, 0, r.stdout);
  assert.match(r.stdout, /2\.4\.0 → 2\.5\.0/);
  assert.equal(JSON.parse(runCli(['release', 'patch', '--json'], { cwd: dir }).stdout).current, '2.4.0');
  const done = runCli(['release', 'minor', '--yes', '--date', '2026-03-04'], { cwd: dir });
  assert.equal(done.code, 0, done.stdout);
  assert.match(readFileSync(join(dir, 'package.json'), 'utf8'), /"version": "2\.5\.0"/);

  // no files, no tags, no releases: 0.0.0
  const bare = releaseRepo({ changelog, tag: false, profile: { release: {} } });
  assert.match(runCli(['release', 'patch'], { cwd: bare }).stdout, /0\.0\.0 → 0\.0\.1/);
});

test('release: a version file that differs from the current version is an error and refuses --yes', () => {
  const dir = releaseRepo();
  write(dir, 'package.json', '{\n  "name": "x",\n  "version": "0.1.5"\n}\n');
  git(dir, 'commit', '-q', '-am', 'chore: drift');
  const check = runCli(['release', '--check'], { cwd: dir });
  assert.equal(check.code, 1);
  assert.match(check.stdout, /✗ package\.json: .*0\.1\.5.*0\.1\.0 \[version-mismatch\]/);

  const head = git(dir, 'rev-parse', 'HEAD');
  const yes = runCli(['release', 'patch', '--yes'], { cwd: dir });
  assert.equal(yes.code, 1);
  assert.match(yes.stdout, /✗ package\.json: .*0\.1\.5.*0\.1\.0.*forge release --check/);
  assert.equal(git(dir, 'rev-parse', 'HEAD'), head);
  assert.equal(git(dir, 'tag', '--list', 'v0.1.*'), 'v0.1.0');
  assert.equal(readFileSync(join(dir, 'CHANGELOG.md'), 'utf8'), RELEASE_CHANGELOG);

  // a mismatch is an error whatever the source of the current version (here: a tag, no releases in the changelog)
  const noReleases = releaseRepo({ changelog: '# Changelog\n\n## [Unreleased]\n\n### Added\n- Новая команда\n' });
  write(noReleases, 'package.json', '{ "version": "0.3.0" }\n');
  git(noReleases, 'commit', '-q', '-am', 'chore: drift');
  assert.equal(runCli(['release', '--check'], { cwd: noReleases }).code, 1);
  assert.equal(runCli(['release', 'patch', '--yes'], { cwd: noReleases }).code, 1);

  // with several files and no other source, the highest wins and the lower one is the mismatch
  const files = releaseRepo({
    changelog: '# Changelog\n\n## [Unreleased]\n\n### Added\n- Новая команда\n',
    tag: false,
    profile: { release: { version_files: ['package.json', { path: 'README.md', pattern: 'version-(\\d+\\.\\d+\\.\\d+)-blue' }] } },
  });
  write(files, 'package.json', '{ "version": "2.0.0" }\n');
  git(files, 'commit', '-q', '-am', 'chore: drift');
  const mismatch = JSON.parse(runCli(['release', '--check', '--json'], { cwd: files }).stdout);
  assert.deepEqual(mismatch.map((i) => [i.code, i.path]), [['version-mismatch', 'README.md']]);
});

test('release: invalid release.* profile fields are errors for --check and refuse preview and --yes', () => {
  const dir = releaseRepo({ profile: { release: { tag_prefix: 5, version_files: ['package.json'] } } });
  const check = runCli(['release', '--check'], { cwd: dir });
  assert.equal(check.code, 1);
  assert.match(check.stdout, /✗ .*release\.tag_prefix.*\[profile-invalid\]/);
  assert.equal(JSON.parse(runCli(['release', '--check', '--json'], { cwd: dir }).stdout)[0].code, 'profile-invalid');
  const preview = runCli(['release'], { cwd: dir });
  assert.equal(preview.code, 1);
  assert.match(preview.stdout, /✗ профиль: release\.tag_prefix/);
  const head = git(dir, 'rev-parse', 'HEAD');
  const yes = runCli(['release', 'minor', '--yes'], { cwd: dir });
  assert.equal(yes.code, 1);
  assert.match(yes.stdout, /✗ профиль: release\.tag_prefix/);
  assert.equal(git(dir, 'rev-parse', 'HEAD'), head);

  // a wrong item of version_files is no longer dropped silently
  const files = releaseRepo({ profile: { release: { version_files: ['package.json', 7] } } });
  assert.match(runCli(['release', '--check'], { cwd: files }).stdout, /✗ .*release\.version_files\[1\]/);
  assert.equal(runCli(['release', 'patch', '--yes'], { cwd: files }).code, 1);

  // errors outside release.* do not stop a release
  const other = releaseRepo({ profile: { ...RELEASE_PROFILE, tdd: 'sometimes' } });
  assert.equal(runCli(['release', '--check'], { cwd: other }).code, 0);
});
