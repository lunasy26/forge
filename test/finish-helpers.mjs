// Shared fixtures for the finish*.test.mjs files (forge finish, Russian texts).
import assert from 'node:assert/strict';
import { appendFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { git, gitRepo, runCli, tempDir, write, writeProfile } from './helpers.mjs';

export const PROFILE = { commands: { test: 'true' }, verify: { steps: ['test'] }, git: { protected_branches: ['main'] } };
export const EMPTY_CHANGELOG = '# Changelog\n\n## [Unreleased]\n\n## [0.1.0] - 2026-01-01\n\n### Added\n- First version\n';

/** A repo on main with a profile; .forge/ is excluded so the tree stays clean (state.json lands there too). */
export function repo(profile = PROFILE) {
  const dir = gitRepo();
  writeProfile(dir, profile);
  appendFileSync(join(dir, '.git', 'info', 'exclude'), '.forge/\n');
  return dir;
}

export function commit(dir, files, message = 'change') {
  for (const [rel, content] of Object.entries(files)) write(dir, rel, content);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', message);
}

/** A repo with feat/x one commit ahead of main. */
export function featureRepo(profile = PROFILE, files = { 'src/a.js': 'a\n' }) {
  const dir = repo(profile);
  git(dir, 'switch', '-q', '-c', 'feat/x');
  commit(dir, files, 'feat: a');
  return dir;
}

export function finish(dir, args = []) {
  const r = runCli(['finish', '--json', ...args], { cwd: dir });
  return { ...r, json: r.stdout.trim() ? JSON.parse(r.stdout) : null };
}

export const ids = (r) => r.json.checks.map((c) => c.id);
export const checkOf = (r, id) => r.json.checks.find((c) => c.id === id);
export const cmds = (r, flow) => r.json.steps[flow].map((s) => s.cmd);
export const noteIds = (r, flow) => r.json.notes.filter((n) => n.flow === flow).map((n) => n.id);

/** Run printed steps in order: they are plain `git <word>…` commands (no quoting needed in these fixtures). */
export function runSteps(steps) {
  for (const { cmd, cwd } of steps) {
    const words = cmd.split(' ');
    assert.equal(words[0], 'git', cmd);
    git(cwd, ...words.slice(1));
  }
}

/** The path of a `git -C <path> …` step, unquoted (shq) — compared via realpath, not as a string. */
export function dashCPath(cmd) {
  const m = /^git -C ('(?:[^']|'\\'')*'|\S+) /.exec(cmd);
  assert.ok(m, cmd);
  const arg = m[1];
  return arg.startsWith("'") ? arg.slice(1, -1).replace(/'\\''/g, "'") : arg;
}

export const samePath = (a, b) => realpathSync.native(a).toLowerCase() === realpathSync.native(b).toLowerCase();

/** A bare repository as origin, with main pushed and origin/HEAD set. */
export function addOrigin(dir) {
  const bare = tempDir('forge-origin-');
  git(bare, 'init', '-q', '--bare', '-b', 'main');
  git(dir, 'remote', 'add', 'origin', bare);
  git(dir, 'push', '-q', 'origin', 'main');
  git(dir, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  return bare;
}
