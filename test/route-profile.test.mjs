import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setLang } from '../lib/i18n.mjs';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkTable, compareStrength, effectiveTable, loadRouting, mergeTable, parseEntry, resolveRoute } from '../lib/route.mjs';
import { GIT_FLOWS, REVIEW_FIX, DEFAULT_PROTECTED_FILES, DEFAULT_RELEASE_IGNORE, DEFAULT_TEST_PATHS, defaultProfile, loadProfile } from '../lib/profile.mjs';
import { matchList } from '../lib/glob.mjs';
import { PLUGIN_ROOT, tempDir, write, writeProfile } from './helpers.mjs';

setLang('ru'); // assertions below check the Russian texts

const routing = loadRouting(PLUGIN_ROOT);

function frontmatter(file) {
  const text = readFileSync(file, 'utf8');
  const block = text.match(/^---\n([\s\S]*?)\n---/)[1];
  return Object.fromEntries(block.split('\n').map((l) => l.split(/:\s*/, 2)).filter((p) => p.length === 2));
}

test('built-in routing table satisfies every invariant', () => {
  assert.deepEqual(checkTable(routing, mergeTable(routing, {})), []);
});

test('route resolution and agent mapping', () => {
  const { table } = effectiveTable(routing, {});
  assert.deepEqual(resolveRoute(routing, table, 'normal', 'implementer'), {
    role: 'implementer', mode: 'normal', agent: 'forge:implementer', model: 'sonnet', effort: 'high',
  });
  assert.equal(resolveRoute(routing, table, 'eco', 'mechanic').agent, 'forge:implementer');
  assert.equal(resolveRoute(routing, table, 'normal', 'architect').agent, 'main');
  assert.throws(() => resolveRoute(routing, table, 'normal', 'wizard'), /неизвестная роль/);
});

test('profile overrides apply only when invariants hold', () => {
  const ok = effectiveTable(routing, { normal: { implementer: 'opus/medium' } });
  assert.deepEqual(ok.warnings, []);
  assert.equal(ok.table.normal.implementer, 'opus/medium');

  const weakReviewer = effectiveTable(routing, { normal: { reviewer: 'haiku/low' } });
  assert.match(weakReviewer.warnings.join(), /reviewer/);
  assert.equal(weakReviewer.table.normal.reviewer, 'opus/high');

  const fableEco = effectiveTable(routing, { eco: { debugger: 'fable/high' } });
  assert.match(fableEco.warnings.join(), /eco/);

  const typo = effectiveTable(routing, { normal: { scout: 'haiku' } });
  assert.ok(typo.warnings.length);
});

test('agent files exist, match the normal-mode table and respect tool limits', () => {
  for (const [role, { agent }] of Object.entries(routing.roles)) {
    if (!agent) continue;
    assert.ok(existsSync(join(PLUGIN_ROOT, 'agents', `${agent}.md`)), `${role} → agents/${agent}.md`);
  }
  for (const agent of ['scout', 'implementer', 'reviewer', 'debugger']) {
    const fm = frontmatter(join(PLUGIN_ROOT, 'agents', `${agent}.md`));
    assert.equal(fm.name, agent);
    assert.equal(`${fm.model}/${fm.effort}`, routing.modes.normal[agent], `${agent} frontmatter vs routing.json`);
  }
  const scoutTools = frontmatter(join(PLUGIN_ROOT, 'agents', 'scout.md')).tools;
  assert.doesNotMatch(scoutTools, /Edit|Write|Bash/);
  // scout only reads: the codebase, plus library docs and the web
  const scoutList = scoutTools.split(',').map((s) => s.trim());
  const readOnly = ['Read', 'Grep', 'Glob', 'WebFetch', 'WebSearch'];
  for (const tool of scoutList) assert.ok(readOnly.includes(tool), `scout must not get ${tool}`);
  for (const tool of ['WebFetch', 'WebSearch']) assert.ok(scoutList.includes(tool), `scout needs ${tool}`);
  const reviewerTools = frontmatter(join(PLUGIN_ROOT, 'agents', 'reviewer.md')).tools;
  assert.doesNotMatch(reviewerTools, /Edit|Write/);
});

test('profile: missing file gives defaults, broken JSON gives defaults plus an error', () => {
  const dir = tempDir();
  const missing = loadProfile(dir);
  assert.equal(missing.exists, false);
  assert.deepEqual(missing.profile.protected_files, DEFAULT_PROTECTED_FILES);

  write(dir, '.forge/profile.json', '{ not json');
  const broken = loadProfile(dir);
  assert.equal(broken.exists, true);
  assert.match(broken.errors[0], /JSON/);
  assert.deepEqual(broken.profile.git.protected_branches, ['main', 'master']);
});

test('profile: merge, validation and protected_files extending the defaults', () => {
  const dir = tempDir();
  writeProfile(dir, {
    commands: { test: 'npm test', lint: { run: 'eslint {files}', ext: ['.ts'] } },
    verify: { steps: ['lint', 'test', 'typecheck'], on_stop: 'full' },
    protected_files: ['config/secrets.json'],
    mode: 'eco',
  });
  const { profile, errors } = loadProfile(dir);
  assert.match(errors.join(), /typecheck/);
  assert.deepEqual(profile.verify.steps, ['lint', 'test']);
  assert.equal(profile.verify.on_stop, 'full');
  assert.equal(profile.mode, 'eco');
  assert.ok(profile.protected_files.includes('.env'));
  assert.ok(profile.protected_files.includes('config/secrets.json'));
});

test('profile.git.flow: default is null, merge and pr load, null is valid', () => {
  assert.equal(defaultProfile().git.flow, null);
  assert.deepEqual(GIT_FLOWS, ['merge', 'pr']);
  const none = loadProfile(tempDir());
  assert.equal(none.profile.git.flow, null);
  for (const flow of ['pr', 'merge']) {
    const dir = tempDir();
    writeProfile(dir, { git: { flow } });
    const { profile, errors } = loadProfile(dir);
    assert.deepEqual(errors, []);
    assert.equal(profile.git.flow, flow);
  }
  const dir = tempDir();
  writeProfile(dir, { git: { flow: null } });
  const { profile, errors } = loadProfile(dir);
  assert.deepEqual(errors, []);
  assert.equal(profile.git.flow, null);
});

test('profile.git.flow: an unknown value is an error and falls back to null', () => {
  for (const flow of ['rebase', 1, true]) {
    const dir = tempDir();
    writeProfile(dir, { git: { flow, protected_branches: ['dev'] } });
    const { profile, errors } = loadProfile(dir);
    assert.match(errors.join(), /git\.flow: одно из merge, pr/, String(flow));
    assert.equal(profile.git.flow, null);
    assert.deepEqual(profile.git.protected_branches, ['dev']);
  }
});

test('profile.review.fix: default is ask, every allowed value loads', () => {
  assert.deepEqual(REVIEW_FIX, ['ask', 'all', 'blocking']);
  assert.deepEqual(defaultProfile().review, { fix: 'ask', remind: true });
  assert.equal(loadProfile(tempDir()).profile.review.fix, 'ask');
  const empty = tempDir();
  writeProfile(empty, { review: {} });
  assert.deepEqual(loadProfile(empty).errors, []);
  assert.equal(loadProfile(empty).profile.review.fix, 'ask');
  for (const fix of REVIEW_FIX) {
    const dir = tempDir();
    writeProfile(dir, { review: { fix } });
    const { profile, errors } = loadProfile(dir);
    assert.deepEqual(errors, []);
    assert.equal(profile.review.fix, fix);
  }
});

test('profile.review.fix: a bad value or shape is an error and falls back to ask', () => {
  for (const review of [{ fix: 'nit' }, { fix: true }, { fix: null }]) {
    const dir = tempDir();
    writeProfile(dir, { review, mode: 'eco' });
    const { profile, errors } = loadProfile(dir);
    assert.match(errors.join(), /review\.fix: одно из ask, all, blocking/, JSON.stringify(review));
    assert.equal(profile.review.fix, 'ask');
    assert.equal(profile.mode, 'eco');
  }
  for (const review of ['all', ['all'], null]) {
    const dir = tempDir();
    writeProfile(dir, { review });
    const { profile, errors } = loadProfile(dir);
    assert.match(errors.join(), /review: ожидается объект/, JSON.stringify(review));
    assert.equal(profile.review.fix, 'ask');
  }
});

test('profile.review.remind: true by default, false loads, a non-boolean is an error and falls back to true', () => {
  assert.equal(loadProfile(tempDir()).profile.review.remind, true);
  const off = tempDir();
  writeProfile(off, { review: { remind: false } });
  assert.deepEqual(loadProfile(off).errors, []);
  assert.deepEqual(loadProfile(off).profile.review, { fix: 'ask', remind: false });
  const both = tempDir();
  writeProfile(both, { review: { fix: 'all', remind: false } });
  assert.deepEqual(loadProfile(both).profile.review, { fix: 'all', remind: false });
  for (const remind of ['no', 0, null]) {
    const dir = tempDir();
    writeProfile(dir, { review: { fix: 'blocking', remind } });
    const { profile, errors } = loadProfile(dir);
    assert.match(errors.join(), /review\.remind: true или false/, JSON.stringify(remind));
    assert.deepEqual(profile.review, { fix: 'blocking', remind: true });
  }
});

const RELEASE_DEFAULTS = {
  changelog: 'CHANGELOG.md',
  tag_prefix: 'v',
  version_files: [],
  remind: true,
  ignore: DEFAULT_RELEASE_IGNORE,
};

function releaseOf(release) {
  const dir = tempDir();
  writeProfile(dir, { release });
  return loadProfile(dir);
}

test('profile.release: absent section means the feature is off', () => {
  assert.equal('release' in defaultProfile(), false);
  const missing = loadProfile(tempDir());
  assert.ok(!missing.profile.release);
  const dir = tempDir();
  writeProfile(dir, { mode: 'eco' });
  const { profile, errors } = loadProfile(dir);
  assert.ok(!profile.release);
  assert.deepEqual(errors, []);
});

test('profile.release: an empty object turns it on with every default', () => {
  const { profile, errors } = releaseOf({});
  assert.deepEqual(errors, []);
  assert.deepEqual(profile.release, RELEASE_DEFAULTS);
  assert.notEqual(profile.release.ignore, DEFAULT_RELEASE_IGNORE, 'defaults are copied, not shared');
});

test('profile.release: a wrong type is an error and the field falls back to its default', () => {
  const cases = [
    ['changelog', 5, /release\.changelog/],
    ['changelog', '', /release\.changelog/],
    ['tag_prefix', 1, /release\.tag_prefix/],
    ['version_files', 'package.json', /release\.version_files/],
    ['remind', 'yes', /release\.remind/],
    ['ignore', 'docs/**', /release\.ignore/],
    ['ignore', [1], /release\.ignore/],
  ];
  for (const [field, value, re] of cases) {
    const { profile, errors } = releaseOf({ [field]: value });
    assert.equal(errors.length, 1, `${field}=${JSON.stringify(value)}: ${errors}`);
    assert.match(errors[0], re);
    assert.deepEqual(profile.release, RELEASE_DEFAULTS, field);
  }
  const notObject = releaseOf(true);
  assert.match(notObject.errors.join(), /release: /);
  assert.ok(!notObject.profile.release);
  assert.match(releaseOf([]).errors.join(), /release: /);
});

test('profile.release: valid scalar fields are taken over', () => {
  const { profile, errors } = releaseOf({ changelog: 'docs/CHANGES.md', tag_prefix: '', remind: false });
  assert.deepEqual(errors, []);
  assert.equal(profile.release.changelog, 'docs/CHANGES.md');
  assert.equal(profile.release.tag_prefix, '');
  assert.equal(profile.release.remind, false);
});

test('profile.release: version_files mixes plain paths and { path, pattern }', () => {
  const item = { path: 'src/version.txt', pattern: 'VERSION = "([^"]+)"' };
  const { profile, errors } = releaseOf({ version_files: ['package.json', item] });
  assert.deepEqual(errors, []);
  assert.deepEqual(profile.release.version_files, ['package.json', item]);
});

test('profile.release: a bad version_files item is reported and dropped, the rest stay', () => {
  const good = { path: 'a.txt', pattern: 'v(\\d+)' };
  const bad = [
    ['not a regex', { path: 'a.txt', pattern: '(unclosed' }, /release\.version_files\[1\]/],
    ['no capture group', { path: 'a.txt', pattern: 'v\\d+' }, /release\.version_files\[1\]/],
    ['two capture groups', { path: 'a.txt', pattern: '(\\d+)\\.(\\d+)' }, /release\.version_files\[1\]/],
    ['missing pattern', { path: 'a.txt' }, /release\.version_files\[1\]/],
    ['missing path', { pattern: '(\\d+)' }, /release\.version_files\[1\]/],
    ['empty path string', '', /release\.version_files\[1\]/],
    ['number', 7, /release\.version_files\[1\]/],
  ];
  for (const [name, item, re] of bad) {
    const { profile, errors } = releaseOf({ version_files: ['package.json', item, good] });
    assert.equal(errors.length, 1, `${name}: ${errors}`);
    assert.match(errors[0], re, name);
    assert.deepEqual(profile.release.version_files, ['package.json', good], name);
  }
});

test('profile.release: named groups and non-capturing groups count correctly', () => {
  const ok = { path: 'a.txt', pattern: '(?:v)(?<ver>\\d+)' };
  const { profile, errors } = releaseOf({ version_files: [ok] });
  assert.deepEqual(errors, []);
  assert.deepEqual(profile.release.version_files, [ok]);
  const escaped = { path: 'a.txt', pattern: '\\(\\d+\\)' };
  assert.match(releaseOf({ version_files: [escaped] }).errors.join(), /version_files\[0\]/);
});

test('profile.release: ignore is appended to the defaults and "!" removes', () => {
  const { profile, errors } = releaseOf({ ignore: ['scripts/**', '!docs/**', '!README.md'] });
  assert.deepEqual(errors, []);
  assert.deepEqual(profile.release.ignore, [...DEFAULT_RELEASE_IGNORE, 'scripts/**', '!docs/**', '!README.md']);
  const ignored = (p) => matchList(p, profile.release.ignore) !== null;
  assert.ok(ignored('scripts/build.sh'));
  assert.ok(ignored('test/a.test.mjs'));
  assert.ok(ignored('CHANGELOG.md'));
  assert.ok(ignored('.forge/profile.json'));
  assert.ok(!ignored('docs/guide.txt'), '"!docs/**" un-ignores docs');
  assert.ok(!ignored('README.md'), '"!README.md" un-ignores the readme');
  assert.ok(ignored('sub/NOTES.md'));
  assert.ok(!ignored('lib/profile.mjs'));
});

test('DEFAULT_RELEASE_IGNORE covers tests, docs, markdown and .forge', () => {
  const ignored = (p) => matchList(p, DEFAULT_RELEASE_IGNORE) !== null;
  for (const p of [
    'test/a.mjs', 'tests/a.py', 'pkg/__tests__/a.js', 'src/a.test.ts', 'src/a.spec.js',
    'pkg/x_test.go', 'py/test_y.py', 'test_z.py', 'docs/a.txt', 'README.md', 'sub/dir/NOTES.md', '.forge/state.json', 'CHANGELOG.md',
  ]) assert.ok(ignored(p), p);
  for (const p of ['lib/a.mjs', 'src/index.ts', 'package.json']) assert.ok(!ignored(p), p);
});

test('DEFAULT_TEST_PATHS matches test files of common stacks and nothing else', () => {
  const isTest = (p) => matchList(p, DEFAULT_TEST_PATHS) !== null;
  for (const p of [
    'src/a.test.ts', 'a.test.ts', 'pkg/x_test.go', 'tests/test_api.py', 'test_api.py', 'pkg/test_api.py',
    '__tests__/a.js', 'src/__tests__/a.js', 'src/a.spec.js', 'test/a.mjs', 'tests/a.py',
  ]) assert.ok(isTest(p), p);
  for (const p of ['src/a.ts', 'src/testing.go', 'lib/contest.py', 'README.md', 'src/latest.js']) assert.ok(!isTest(p), p);
});

test('test_paths: default, override, validation', () => {
  assert.deepEqual(defaultProfile().test_paths, DEFAULT_TEST_PATHS);
  assert.notEqual(defaultProfile().test_paths, DEFAULT_TEST_PATHS, 'defaults are copied, not shared');

  const dir = tempDir();
  assert.deepEqual(loadProfile(dir).profile.test_paths, DEFAULT_TEST_PATHS);

  writeProfile(dir, { test_paths: ['spec/**', '**/*Spec.kt'] });
  const ok = loadProfile(dir);
  assert.deepEqual(ok.profile.test_paths, ['spec/**', '**/*Spec.kt']);
  assert.deepEqual(ok.errors, []);

  for (const bad of ['spec/**', ['spec/**', 5], ['spec/**', ''], ['  '], { a: 1 }]) {
    writeProfile(dir, { test_paths: bad });
    const r = loadProfile(dir);
    assert.deepEqual(r.profile.test_paths, DEFAULT_TEST_PATHS, JSON.stringify(bad));
    assert.ok(r.errors.some((e) => e.startsWith('test_paths: массив непустых строк')), JSON.stringify(bad));
  }
});

test('senior routes to the implementer agent, strictly above implementer in every mode', () => {
  const { table } = effectiveTable(routing, {});
  assert.deepEqual(resolveRoute(routing, table, 'normal', 'senior'), {
    role: 'senior', mode: 'normal', agent: 'forge:implementer', model: 'opus', effort: 'high',
  });
  assert.equal(table.eco.senior, 'sonnet/high');
  assert.equal(table.max.senior, 'opus/xhigh');
  for (const mode of ['eco', 'normal', 'max']) {
    assert.ok(compareStrength(routing, parseEntry(table[mode].senior), parseEntry(table[mode].implementer)) > 0, mode);
  }
  assert.equal(effectiveTable(routing, { normal: { scout: 'haiku/medium' } }).table.normal.senior, 'opus/high');
});

test('researcher routes to the scout agent, strictly above scout in every mode', () => {
  const { table } = effectiveTable(routing, {});
  assert.deepEqual(resolveRoute(routing, table, 'normal', 'researcher'), {
    role: 'researcher', mode: 'normal', agent: 'forge:scout', model: 'sonnet', effort: 'medium',
  });
  assert.equal(table.eco.researcher, 'sonnet/low');
  assert.equal(table.max.researcher, 'opus/medium');
  for (const mode of ['eco', 'normal', 'max']) {
    assert.ok(compareStrength(routing, parseEntry(table[mode].researcher), parseEntry(table[mode].scout)) > 0, mode);
  }
});

test('overrides that make researcher weaker than scout are rejected', () => {
  const weak = effectiveTable(routing, { normal: { researcher: 'haiku/low', scout: 'sonnet/low' } });
  assert.match(weak.warnings.join(), /researcher .* слабее scout/);
  assert.equal(weak.table.normal.researcher, 'sonnet/medium');
  assert.deepEqual(effectiveTable(routing, { normal: { researcher: 'haiku/low' } }).warnings, []);
});

test('schema routingMode lists exactly the roles of routing.json', () => {
  const schema = JSON.parse(readFileSync(join(PLUGIN_ROOT, 'config', 'profile.schema.json'), 'utf8'));
  assert.deepEqual(Object.keys(schema.$defs.routingMode.properties).sort(), Object.keys(routing.roles).sort());
});

test('schema review.fix lists exactly REVIEW_FIX, with ask as the default', () => {
  const schema = JSON.parse(readFileSync(join(PLUGIN_ROOT, 'config', 'profile.schema.json'), 'utf8'));
  const fix = schema.properties.review.properties.fix;
  assert.deepEqual(fix.enum, REVIEW_FIX);
  assert.equal(fix.default, defaultProfile().review.fix);
});

test('overrides that break the senior ladder are rejected', () => {
  const flat = effectiveTable(routing, { normal: { senior: 'sonnet/medium' } });
  assert.match(flat.warnings.join(), /senior .* слабее implementer/);
  assert.equal(flat.table.normal.senior, 'opus/high');

  assert.match(effectiveTable(routing, { normal: { implementer: 'opus/xhigh' } }).warnings.join(), /routing\.normal\.senior/);
  assert.match(effectiveTable(routing, { normal: { senior: 'opus/xhigh' } }).warnings.join(), /reviewer .* слабее senior/);
  assert.match(
    effectiveTable(routing, { eco: { senior: 'opus/xhigh', reviewer: 'opus/xhigh' } }).warnings.join(),
    /debugger .* слабее senior/,
  );
});

test('overrides that make implementer equal to senior are kept', () => {
  for (const [mode, implementer] of [['normal', 'opus/high'], ['max', 'opus/xhigh'], ['eco', 'sonnet/high']]) {
    const res = effectiveTable(routing, { [mode]: { implementer } });
    assert.deepEqual(res.warnings, [], mode);
    assert.equal(res.table[mode].implementer, implementer, mode);
  }
});

test('equality boundaries of the senior ladder are valid', () => {
  assert.deepEqual(effectiveTable(routing, { normal: { senior: 'opus/high', reviewer: 'opus/high' } }).warnings, []);
  assert.deepEqual(effectiveTable(routing, { eco: { senior: 'opus/high', reviewer: 'opus/high' } }).warnings, []);
});

function secretsOf(secrets) {
  const dir = tempDir();
  writeProfile(dir, { secrets });
  return loadProfile(dir);
}

test('profile.secrets: on by default with no ignore patterns, fresh arrays per call', () => {
  assert.deepEqual(defaultProfile().secrets, { check: true, ignore: [] });
  assert.notEqual(defaultProfile().secrets.ignore, defaultProfile().secrets.ignore);
  assert.deepEqual(loadProfile(tempDir()).profile.secrets, { check: true, ignore: [] });
  const dir = tempDir();
  writeProfile(dir, { mode: 'eco' });
  const { profile, errors } = loadProfile(dir);
  assert.deepEqual(errors, []);
  assert.deepEqual(profile.secrets, { check: true, ignore: [] });
  assert.deepEqual(secretsOf({}).profile.secrets, { check: true, ignore: [] });
  assert.deepEqual(secretsOf({}).errors, []);
});

test('profile.secrets: valid fields are taken over', () => {
  const both = secretsOf({ check: false, ignore: ['fixtures/**', '!fixtures/keep.txt'] });
  assert.deepEqual(both.errors, []);
  assert.deepEqual(both.profile.secrets, { check: false, ignore: ['fixtures/**', '!fixtures/keep.txt'] });
  const onlyIgnore = secretsOf({ ignore: ['*.pem'] });
  assert.deepEqual(onlyIgnore.profile.secrets, { check: true, ignore: ['*.pem'] });
});

test('profile.secrets: a wrong type is an error and the field falls back to its default', () => {
  const badCheck = secretsOf({ check: 'yes', ignore: ['a/**'] });
  assert.equal(badCheck.errors.length, 1);
  assert.match(badCheck.errors[0], /secrets\.check/);
  assert.deepEqual(badCheck.profile.secrets, { check: true, ignore: ['a/**'] });

  for (const ignore of [[1], 'a/**']) {
    const bad = secretsOf({ check: false, ignore });
    assert.equal(bad.errors.length, 1, JSON.stringify(ignore));
    assert.match(bad.errors[0], /secrets\.ignore/);
    assert.deepEqual(bad.profile.secrets, { check: false, ignore: [] });
  }

  for (const value of ['no', true, []]) {
    const bad = secretsOf(value);
    assert.match(bad.errors.join(), /secrets: /);
    assert.deepEqual(bad.profile.secrets, { check: true, ignore: [] });
  }
});
