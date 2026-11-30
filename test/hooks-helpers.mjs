// Shared fixtures for the hooks-*.test.mjs files.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { git, gitRepo, runHookScript, tempDir, write, writeProfile } from './helpers.mjs';

export const edit = (dir, rel, content = 'x') => {
  const file = write(dir, rel, content);
  return runHookScript('post-edit', { cwd: dir, tool_name: 'Write', tool_input: { file_path: file } }, { projectDir: dir });
};
export const stop = (dir, extra = {}) =>
  runHookScript('stop', { cwd: dir, hook_event_name: 'Stop', stop_hook_active: false, ...extra }, { projectDir: dir });
export const state = (dir) => JSON.parse(readFileSync(join(dir, '.forge', 'state.json'), 'utf8'));

export const PKG = { name: 'demo', scripts: { test: 'node --test' }, dependencies: { a: '1.0.0' } };

/**
 * A project with a root AGENTS.md, a committed package.json and (optionally) backend/ — in git unless `git: false`.
 * The first Stop is already done, so the docs cursor exists.
 */
export function docsProject({ useGit = true, docs, verify = { on_stop: 'off' }, commands, agents = '# Agents\n', backend = false } = {}) {
  const dir = useGit ? gitRepo('feature/x') : tempDir();
  write(dir, 'AGENTS.md', agents);
  write(dir, 'CLAUDE.md', '@AGENTS.md\n');
  write(dir, 'package.json', PKG);
  if (backend) {
    write(dir, 'backend/AGENTS.md', '# Backend\n');
    write(dir, 'backend/package.json', PKG);
  }
  if (useGit) {
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'base');
  }
  writeProfile(dir, { ...(commands ? { commands } : {}), verify, ...(docs ? { docs } : {}) });
  assert.equal(stop(dir).stdout, '', 'first stop only sets the cursor');
  return dir;
}
