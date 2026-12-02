import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getLang, setLang } from '../lib/i18n.mjs';
import { DEFAULT_RELEASE_IGNORE, DEFAULT_TEST_PATHS, defaultProfile } from '../lib/profile.mjs';
import { NON_CODE_PATHS, TDD_CONFIG_PATHS, classifyEdits, tddReminder } from '../lib/tdd.mjs';

const ROOT = '/nonexistent/project';
const profile = (over = {}) => ({ ...defaultProfile(), tdd: 'required', ...over });

test('tdd: non-code globs are DEFAULT_RELEASE_IGNORE without the test globs', () => {
  assert.deepEqual(NON_CODE_PATHS, ['docs/**', '*.md', '**/*.md', '.forge/**']);
  for (const p of NON_CODE_PATHS) assert.ok(DEFAULT_RELEASE_IGNORE.includes(p));
});

test('tdd: classifyEdits sorts sources, tests and non-code with the default test paths', () => {
  const files = [
    'lib/a.mjs',
    'src/app.py',
    'package.json',
    'test/a.test.mjs',
    'tests/test_x.py',
    'src/__tests__/b.js',
    'lib/c.spec.ts',
    'pkg/x_test.go',
    'py/test_y.py',
    'docs/guide.md',
    'docs/img/shot.png',
    'README.md',
    'pkg/notes.md',
    '.forge/state.json',
    'test/README.md',
  ];
  const { sources, tests } = classifyEdits(files);
  assert.deepEqual(sources, ['lib/a.mjs', 'src/app.py'], 'package.json is configuration, not code');
  assert.deepEqual(tests, ['test/a.test.mjs', 'tests/test_x.py', 'src/__tests__/b.js', 'lib/c.spec.ts', 'pkg/x_test.go', 'py/test_y.py']);
});

test('tdd: configuration files are not code', () => {
  assert.deepEqual(TDD_CONFIG_PATHS, [
    '.github/**', '.claude/**', '**/*.json', '**/*.yml', '**/*.yaml', '**/*.toml', '**/*.lock',
    '**/*.ini', '**/*.cfg', '**/.gitignore', '**/.gitattributes', '**/.editorconfig',
  ]);
  for (const f of [
    '.github/workflows/test.yml', '.github/CODEOWNERS', '.claude/settings.json', 'package.json', 'config/routing.json',
    'Cargo.lock', 'pyproject.toml', 'sub/ci.yaml', 'tox.ini', 'setup.cfg', '.gitignore', 'pkg/.gitattributes', '.editorconfig',
  ]) {
    assert.deepEqual(classifyEdits([f]), { sources: [], tests: [] }, f);
    assert.equal(tddReminder(ROOT, profile(), [f]), null, f);
  }
  const reason = tddReminder(ROOT, profile(), ['src/a.js', 'package.json']);
  assert.match(reason, /\(src\/a\.js\)/);
  assert.doesNotMatch(reason, /package\.json/);
  // non-code wins over test_paths, as for markdown
  assert.deepEqual(classifyEdits(['test/fixtures/a.json'], ['test/**']), { sources: [], tests: [] });
  // similar names stay code
  assert.deepEqual(classifyEdits(['src/jsonish.js', 'src/a.json.js']).sources, ['src/jsonish.js', 'src/a.json.js']);
});

test('tdd: classifyEdits uses custom test_paths instead of the defaults', () => {
  const { sources, tests } = classifyEdits(['spec/a_spec.rb', 'test/a.test.mjs', 'lib/a.rb'], ['spec/**']);
  assert.deepEqual(tests, ['spec/a_spec.rb']);
  assert.deepEqual(sources, ['test/a.test.mjs', 'lib/a.rb'], 'default test globs no longer apply');
});

test('tdd: reminder only when tdd is required, a source changed and no test did', () => {
  const reason = tddReminder(ROOT, profile(), ['lib/a.mjs']);
  assert.match(reason, /^forge: в этой задаче менялся код \(lib\/a\.mjs\), а тесты — нет, хотя в профиле tdd: required\./);
  assert.match(reason, /Добавь или обнови тест, который покрывает изменение, и запусти его/);
  assert.match(reason, /объясни пользователю, почему этому изменению тест не нужен\.$/);

  assert.equal(tddReminder(ROOT, profile({ tdd: 'encouraged' }), ['lib/a.mjs']), null);
  assert.equal(tddReminder(ROOT, profile({ tdd: 'off' }), ['lib/a.mjs']), null);
  assert.equal(tddReminder(ROOT, defaultProfile(), ['lib/a.mjs']), null, 'the default is encouraged');
});

test('tdd: a test file in the window, only docs/markdown or nothing → null', () => {
  assert.equal(tddReminder(ROOT, profile(), ['lib/a.mjs', 'test/a.test.mjs']), null);
  assert.equal(tddReminder(ROOT, profile(), ['test/a.test.mjs']), null, 'tests only');
  assert.equal(tddReminder(ROOT, profile(), ['docs/guide.md', 'README.md', 'pkg/notes.md', '.forge/x.json']), null);
  assert.equal(tddReminder(ROOT, profile(), []), null);
  assert.equal(tddReminder(ROOT, profile({ test_paths: ['spec/**'] }), ['lib/a.rb', 'spec/a_spec.rb']), null);
  assert.match(tddReminder(ROOT, profile({ test_paths: ['spec/**'] }), ['lib/a.rb', 'test/a.test.mjs']), /lib\/a\.rb, test\/a\.test\.mjs/);
});

test('tdd: names up to three source files, the rest as «и ещё N»', () => {
  const three = tddReminder(ROOT, profile(), ['a.js', 'b.js', 'c.js', 'README.md']);
  assert.match(three, /\(a\.js, b\.js, c\.js\)/);
  const five = tddReminder(ROOT, profile(), ['a.js', 'b.js', 'c.js', 'd.js', 'e.js']);
  assert.match(five, /\(a\.js, b\.js, c\.js и ещё 2\)/);
  assert.doesNotMatch(five, /d\.js/);
  const long = tddReminder(ROOT, profile(), [`src/${'x'.repeat(300)}.js`]);
  assert.ok(long.length < 500, `length ${long.length}`);
});

test('tdd: never throws — bad input gives null', () => {
  assert.equal(tddReminder(ROOT, null, ['lib/a.mjs']), null);
  assert.equal(tddReminder(ROOT, undefined, undefined), null);
  assert.equal(tddReminder(ROOT, profile(), null), null);
  assert.equal(tddReminder(ROOT, profile({ test_paths: 'test/**' }), ['lib/a.mjs', 'test/a.test.mjs']), null, 'falls back to the defaults');
  assert.doesNotThrow(() => tddReminder(ROOT, profile({ test_paths: [null, 42] }), ['lib/a.mjs']));
  assert.ok(DEFAULT_TEST_PATHS.length > 0);
});

test('tdd: the reminder speaks English', () => {
  const before = getLang();
  setLang('en');
  try {
    const reason = tddReminder(ROOT, profile(), ['a.js', 'b.js', 'c.js', 'd.js']);
    assert.equal(
      reason,
      'forge: code changed in this task (a.js, b.js, c.js and 1 more), but no test did, and the profile has tdd: required. Add or update a test that covers the change and run it, or tell the user why this change needs no test.',
    );
  } finally {
    setLang(before);
  }
});
