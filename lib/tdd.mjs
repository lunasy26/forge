// Stop reminder for `tdd: "required"`: code changed in this window of edits, but no test did.
import { matchList } from './glob.mjs';
import { TDD_MSG as MSG } from './hook-messages.mjs';
import { t } from './i18n.mjs';
import { DEFAULT_RELEASE_IGNORE, DEFAULT_TEST_PATHS } from './profile.mjs';

/**
 * Edits that are neither code nor tests: the entries of DEFAULT_RELEASE_IGNORE that are not test globs
 * (docs/**, *.md, **\/*.md, .forge/**). Derived, so the two lists cannot drift apart.
 */
export const NON_CODE_PATHS = DEFAULT_RELEASE_IGNORE.filter((p) => !DEFAULT_TEST_PATHS.includes(p));

/**
 * Configuration that is neither code nor a test: CI and editor settings, JSON/YAML/TOML/INI manifests and
 * lock files, dotfiles. Edits to them alone never ask for a test.
 */
export const TDD_CONFIG_PATHS = [
  '.github/**',
  '.claude/**',
  '**/*.json',
  '**/*.yml',
  '**/*.yaml',
  '**/*.toml',
  '**/*.lock',
  '**/*.ini',
  '**/*.cfg',
  '**/.gitignore',
  '**/.gitattributes',
  '**/.editorconfig',
];

const NON_CODE_ALL = [...NON_CODE_PATHS, ...TDD_CONFIG_PATHS];

/** How many source files the reason names before "and N more". */
export const TDD_LIST_MAX = 3;
const ITEM_MAX = 120;

/**
 * Sort the edited files (relative to root) into { sources, tests }. Non-code (NON_CODE_PATHS and
 * TDD_CONFIG_PATHS) wins over tests, so a markdown note or a JSON fixture under test/ never counts as a
 * test; tests are profile.test_paths (DEFAULT_TEST_PATHS when unset).
 */
export function classifyEdits(files, testPaths = DEFAULT_TEST_PATHS) {
  const sources = [];
  const tests = [];
  for (const f of files || []) {
    if (typeof f !== 'string' || !f) continue;
    if (matchList(f, NON_CODE_ALL)) continue;
    if (matchList(f, testPaths)) tests.push(f);
    else sources.push(f);
  }
  return { sources, tests };
}

function listFiles(files) {
  const cut = files.map((s) => (s.length > ITEM_MAX ? `${s.slice(0, ITEM_MAX - 1)}…` : s));
  const shown = cut.slice(0, TDD_LIST_MAX).join(', ');
  const rest = cut.length - TDD_LIST_MAX;
  return rest > 0 ? t(MSG, 'more', { list: shown, rest }) : shown;
}

/**
 * End-of-turn reminder over the files edited in this window (relative to root): with profile.tdd "required",
 * at least one source file changed and no test file did. Returns the reason or null. No memory: the shared
 * window cursor moves on every Stop, so the same edits are never seen twice. Never throws (errors → null).
 */
export function tddReminder(root, profile, files) {
  try {
    if (profile?.tdd !== 'required' || !Array.isArray(files) || !files.length) return null;
    const testPaths = Array.isArray(profile.test_paths) ? profile.test_paths : DEFAULT_TEST_PATHS;
    const { sources, tests } = classifyEdits(files, testPaths);
    if (!sources.length || tests.length) return null;
    return t(MSG, 'reminder', { files: listFiles(sources) });
  } catch {
    return null;
  }
}
