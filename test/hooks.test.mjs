import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { emptyConfigDir, git, gitPath, gitRepo, OUTER_TMPDIR, PLUGIN_ROOT, runHookScript, tempDir, write, writeProfile } from './helpers.mjs';
import { edit, stop, state } from './hooks-helpers.mjs';

/** A project whose "test" step passes or fails depending on the content of status.txt. */
function projectWithCheck({ on_stop = 'full', lint = false } = {}) {
  const dir = gitRepo('feature/x');
  write(dir, 'status.txt', 'fail');
  write(dir, 'check.mjs', "import { readFileSync } from 'node:fs';\nconst s = readFileSync('status.txt','utf8').trim();\nif (s !== 'ok') { console.error('check failed: ' + s); process.exit(1); }\n");
  write(dir, 'lint.mjs', "import { readFileSync } from 'node:fs';\nfor (const f of process.argv.slice(2)) if (readFileSync(f,'utf8').includes('BAD')) { console.error(f + ': BAD found'); process.exit(1); }\n");
  const commands = { test: 'node check.mjs' };
  if (lint) commands.lint = 'node lint.mjs {files}';
  writeProfile(dir, { commands, verify: { steps: ['test'], on_stop } });
  return dir;
}


test('session-start: silent outside a repo, one hint in a repo without profile', () => {
  const plain = tempDir();
  assert.equal(runHookScript('session-start', { cwd: plain, source: 'startup' }, { projectDir: plain }).stdout, '');

  const repo = gitRepo();
  const r = runHookScript('session-start', { cwd: repo, source: 'startup' }, { projectDir: repo });
  const ctx = r.json.hookSpecificOutput.additionalContext;
  assert.match(ctx, /\/forge:init/);
  assert.ok(ctx.length <= 600);
});

test('session-start: profile summary under 600 chars, Superpowers warning', () => {
  const dir = projectWithCheck();
  const configDir = emptyConfigDir();
  write(configDir, 'settings.json', { enabledPlugins: { 'superpowers@claude-plugins-official': true } });
  const r = runHookScript('session-start', { cwd: dir, source: 'resume' }, { projectDir: dir, configDir });
  const ctx = r.json.hookSpecificOutput.additionalContext;
  assert.match(ctx, /режим normal/);
  assert.match(ctx, /Superpowers/);
  assert.ok(ctx.length <= 600, `length ${ctx.length}`);
});

const PLAN_MD = '- [x] T1 Разобрать план\n  depends: -\n\n- [ ] T2 Подключить хук\n  depends: T3\n\n- [ ] T3 Написать тесты\n  depends: T1\n';
const withTask = (dir, state) =>
  write(dir, '.forge/state.json', { version: 1, tier: 2, task: { slug: 'resume' }, artifacts: { plan: '.forge/work/resume/plan.md' }, ...state });
const sessionCtx = (dir, source, opts = {}) =>
  runHookScript('session-start', { cwd: dir, source }, { projectDir: dir, ...opts }).json.hookSpecificOutput.additionalContext;

test('session-start: after compact, resume or fork — next ready task from the plan and the skill for the stage', () => {
  const dir = projectWithCheck();
  write(dir, '.forge/work/resume/plan.md', PLAN_MD);
  withTask(dir, { stage: 'execute' });
  const line = 'Где продолжить: следующая задача T3 «Написать тесты» (выполнено 1/3); продолжай скиллом forge:execute.';
  for (const source of ['compact', 'resume', 'fork']) {
    const ctx = sessionCtx(dir, source);
    assert.ok(ctx.split('\n').includes(line), ctx);
    assert.match(ctx, /Активная задача: resume, стадия execute, план \.forge\/work\/resume\/plan\.md\.\n/);
  }
  for (const source of ['startup', 'clear']) {
    const ctx = sessionCtx(dir, source);
    assert.match(ctx, /Активная задача: resume/);
    assert.doesNotMatch(ctx, /Где продолжить/);
  }

  withTask(dir, { stage: 'plan' });
  assert.match(sessionCtx(dir, 'compact'), /\(выполнено 1\/3\); покажи план пользователю и после согласия продолжай скиллом forge:execute\./);

  write(dir, '.forge/work/resume/plan.md', '- [x] T1 a\n- [x] T2 b\n');
  withTask(dir, { stage: 'review' });
  assert.match(sessionCtx(dir, 'compact'), /: все задачи плана отмечены \(2\); продолжай скиллом forge:review\./);
});

test('session-start: without a readable plan only the stage hint, without a hint no line', () => {
  const dir = projectWithCheck();
  withTask(dir, { stage: 'spec', artifacts: {} });
  assert.match(sessionCtx(dir, 'compact'), /\nГде продолжить: продолжай скиллом forge:plan\./);

  withTask(dir, { stage: 'execute' }); // the plan file does not exist
  assert.match(sessionCtx(dir, 'compact'), /\nГде продолжить: продолжай скиллом forge:execute\./);

  withTask(dir, { stage: 'finish' });
  assert.match(sessionCtx(dir, 'compact'), /\nГде продолжить: продолжай скиллом forge:finish\./);

  withTask(dir, { stage: null });
  assert.doesNotMatch(sessionCtx(dir, 'compact'), /Где продолжить/);

  write(dir, '.forge/state.json', { version: 1, stage: 'execute', artifacts: { plan: '.forge/work/resume/plan.md' } });
  assert.doesNotMatch(sessionCtx(dir, 'compact'), /Где продолжить/); // no active task
});

test('session-start: the resume line fits in 600 chars with everything else switched on', () => {
  const dir = gitRepo('feature/x');
  writeProfile(dir, { verify: { steps: ['test'] }, routing: { normal: { senior: 'sonnet/medium' } } });
  const slug = 'a-rather-long-feature-slug-for-the-budget';
  write(dir, `.forge/work/${slug}/plan.md`, `- [ ] T12 ${'Очень длинный заголовок задачи '.repeat(8)}\n`);
  write(dir, '.forge/state.json', { version: 1, tier: 2, stage: 'execute', task: { slug }, artifacts: { plan: `.forge/work/${slug}/plan.md` }, verify: { ok: false, summary: 'test: 3 failing' } });
  const configDir = emptyConfigDir();
  write(configDir, 'settings.json', { enabledPlugins: { 'superpowers@claude-plugins-official': true } });
  const ctx = sessionCtx(dir, 'compact', { configDir });
  assert.ok(ctx.length <= 600, `length ${ctx.length}`);
  assert.match(ctx, /следующая задача T12 «Очень длинный[^»]*…» \(выполнено 0\/1\); продолжай скиллом forge:execute\./);
});

test('session-start: mentions ignored routing overrides, silent for a valid profile', () => {
  const bad = gitRepo('feature/x');
  writeProfile(bad, { routing: { normal: { senior: 'sonnet/medium' } } });
  const ctx = runHookScript('session-start', { cwd: bad, source: 'startup' }, { projectDir: bad })
    .json.hookSpecificOutput.additionalContext;
  assert.match(ctx, /routing/);
  assert.ok(ctx.length <= 600, `length ${ctx.length}`);

  const good = gitRepo('feature/y');
  writeProfile(good, { routing: { normal: { implementer: 'opus/high' } } });
  const ok = runHookScript('session-start', { cwd: good, source: 'startup' }, { projectDir: good })
    .json.hookSpecificOutput.additionalContext;
  assert.doesNotMatch(ok, /routing/);
});

test('session-start: one docs line for a missing or unlinked AGENTS.md, only with a profile', () => {
  const ctxOf = (dir, opts = {}) =>
    runHookScript('session-start', { cwd: dir, source: 'startup' }, { projectDir: dir, ...opts }).json.hookSpecificOutput
      .additionalContext;

  const missing = gitRepo('feature/x');
  writeProfile(missing, {});
  const m = ctxOf(missing);
  assert.match(m, /нет AGENTS\.md — \/forge:docs/);
  assert.ok(m.length <= 600, `length ${m.length}`);

  const unlinked = gitRepo('feature/x');
  writeProfile(unlinked, {});
  write(unlinked, 'AGENTS.md', '# Project\n');
  write(unlinked, 'CLAUDE.md', '# Notes\n');
  const u = ctxOf(unlinked);
  assert.match(u, /CLAUDE\.md не подключает AGENTS\.md — forge docs/);
  assert.doesNotMatch(u, /нет AGENTS\.md/);

  const ok = gitRepo('feature/x');
  writeProfile(ok, {});
  write(ok, 'AGENTS.md', '# Project\n');
  write(ok, 'CLAUDE.md', '@AGENTS.md\n');
  assert.doesNotMatch(ctxOf(ok), /AGENTS\.md/);

  const noProfile = gitRepo('feature/x');
  assert.doesNotMatch(ctxOf(noProfile), /AGENTS\.md/);

  const configDir = emptyConfigDir();
  write(configDir, 'settings.json', { enabledPlugins: { 'superpowers@claude-plugins-official': true } });
  const both = ctxOf(missing, { configDir });
  assert.ok(both.indexOf('AGENTS.md') < both.indexOf('Superpowers'), 'docs line comes before the Superpowers line');
  assert.ok(both.length <= 600, `length ${both.length}`);
});

test('pre-bash: deny JSON for a protected push, silence for ordinary commands', () => {
  const repo = gitRepo('main');
  const deny = runHookScript('pre-bash', { cwd: repo, tool_name: 'Bash', tool_input: { command: 'git push' } }, { projectDir: repo });
  assert.equal(deny.json.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(deny.json.hookSpecificOutput.permissionDecisionReason, /main/);
  const ok = runHookScript('pre-bash', { cwd: repo, tool_name: 'Bash', tool_input: { command: 'ls -la && git status' } }, { projectDir: repo });
  assert.equal(ok.stdout, '');
  assert.equal(ok.code, 0);
});

test('pre-bash: the PowerShell tool is guarded with PowerShell rules', () => {
  const repo = gitRepo('feature/x');
  const run = (command) => runHookScript('pre-bash', { cwd: repo, tool_name: 'PowerShell', tool_input: { command } }, { projectDir: repo });
  const deny = run('git push origin main');
  assert.equal(deny.code, 0);
  assert.equal(deny.json.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(deny.json.hookSpecificOutput.permissionDecisionReason, /main/);
  assert.equal(run('iex "git push --force"').json.hookSpecificOutput.permissionDecision, 'deny');
  assert.equal(run('powershell -EncodedCommand ZQBjAGgAbwA=').json.hookSpecificOutput.permissionDecision, 'ask');
  assert.equal(run('Get-ChildItem x | Remove-Item -Recurse').json.hookSpecificOutput.permissionDecision, 'ask');
  for (const command of ['git status; Get-ChildItem -Recurse', 'Remove-Item .\\build -Recurse -Force', 'echo "git push --force"']) {
    const ok = run(command);
    assert.equal(ok.stdout, '', command);
    assert.equal(ok.code, 0, command);
  }
  // hooks.json routes both shell tools to this hook
  const config = JSON.parse(readFileSync(join(PLUGIN_ROOT, 'hooks', 'hooks.json'), 'utf8'));
  const entry = config.hooks.PreToolUse.find((h) => h.hooks[0].command.includes('pre-bash.mjs'));
  assert.deepEqual(entry.matcher.split('|').sort(), ['Bash', 'PowerShell']);
  // a PowerShell-only spelling is not read as Bash, and a Bash-only one not as PowerShell
  assert.equal(
    runHookScript('pre-bash', { cwd: repo, tool_name: 'Bash', tool_input: { command: 'iex "git push --force"' } }, { projectDir: repo }).stdout,
    '',
  );
});

test('pre-bash: a staged secret asks before git commit, secrets.check: false turns it off', () => {
  const token = 'gh' + 'p_' + 'A1b2'.repeat(9); // built at run time: no token literal in a source file
  const repo = gitRepo('feature/x');
  write(repo, 'src/config.js', `export const token = '${token}';\n`);
  git(repo, 'add', 'src/config.js');
  const run = (command, tool_name = 'Bash') => runHookScript('pre-bash', { cwd: repo, tool_name, tool_input: { command } }, { projectDir: repo });
  // without a profile the defaults apply: the check is on
  for (const tool of ['Bash', 'PowerShell']) {
    const r = run('git commit -m x', tool);
    assert.equal(r.code, 0, tool);
    assert.equal(r.json?.hookSpecificOutput.permissionDecision, 'ask', tool);
    assert.match(r.json.hookSpecificOutput.permissionDecisionReason, /src\/config\.js:1 — токен GitHub/, tool);
    assert.ok(!r.stdout.includes(token), tool);
  }
  assert.equal(run('git add .env').json?.hookSpecificOutput.permissionDecision, 'ask');
  assert.equal(run('git status').stdout, '');
  writeProfile(repo, { secrets: { ignore: ['src/**'] } });
  assert.equal(run('git commit -m x').stdout, '', 'ignored path');
  writeProfile(repo, { secrets: { check: false } });
  const off = run('git commit -m x');
  assert.equal(off.code, 0);
  assert.equal(off.stdout, '');
  assert.equal(run('git add .env').stdout, '');
});

test('pre-bash: the secrets check of a commit in another repository follows that repository\'s profile', () => {
  const token = 'gh' + 'p_' + 'A1b2'.repeat(9); // built at run time: no token literal in a source file
  const other = gitRepo('feature/x');
  write(other, 'src/config.js', `export const token = '${token}';\n`);
  git(other, 'add', 'src/config.js');
  const session = gitRepo('feature/y');
  const run = (command) =>
    runHookScript('pre-bash', { cwd: session, tool_name: 'Bash', tool_input: { command } }, { projectDir: session }).json?.hookSpecificOutput.permissionDecision ?? 'allow';
  const commit = `git -C '${gitPath(other)}' commit -m x`;
  assert.equal(run(commit), 'ask', 'defaults in both');
  writeProfile(session, { secrets: { check: false } });
  assert.equal(run(commit), 'ask', 'the session turned its own check off, not the other repository\'s');
  writeProfile(other, { secrets: { ignore: ['src/**'] } });
  assert.equal(run(commit), 'allow', 'the other repository ignores src/');
  assert.equal(run(`cd '${gitPath(other)}' && git add .env`), 'ask');
});

test('pre-edit: protected file denied, profile can unprotect', () => {
  const repo = gitRepo();
  const env = runHookScript('pre-edit', { cwd: repo, tool_name: 'Edit', tool_input: { file_path: join(repo, '.env') } }, { projectDir: repo });
  assert.equal(env.json.hookSpecificOutput.permissionDecision, 'deny');
  writeProfile(repo, { protected_files: ['!.env'] });
  const allowed = runHookScript('pre-edit', { cwd: repo, tool_name: 'Edit', tool_input: { file_path: join(repo, '.env') } }, { projectDir: repo });
  assert.equal(allowed.stdout, '');
});

test('pre-bash: a push into another repository follows that repository\'s profile', () => {
  const session = tempDir(); // a session folder outside any repository: the default protection
  const open = gitRepo('main');
  writeProfile(open, { git: { protected_branches: [] } });
  const closed = gitRepo('main');
  const run = (command, cwd = session) =>
    runHookScript('pre-bash', { cwd, tool_name: 'Bash', tool_input: { command } }, { projectDir: cwd }).json?.hookSpecificOutput.permissionDecision ?? 'allow';
  const o = `'${gitPath(open)}'`;
  const c = `'${gitPath(closed)}'`;
  for (const command of [`cd ${o} && git push origin main`, `git -C ${o} push origin main`, `cd ${o} && git push`]) {
    assert.equal(run(command), 'allow', command);
  }
  for (const command of [`cd ${c} && git push origin main`, `git -C ${c} push`, 'cd "$REPO" && git push origin main', 'git push origin main']) {
    assert.equal(run(command), 'deny', command);
  }
  // an open session project does not open another repository
  assert.equal(run(`git -C ${c} push origin main`, open), 'deny');
  assert.equal(run('git push origin main', open), 'allow');
  // a profile in a subdirectory of the same repository, or in a folder outside git, does not count
  writeProfile(join(closed, 'sub'), { git: { protected_branches: [] } });
  const loose = tempDir();
  writeProfile(loose, { git: { protected_branches: [] } });
  for (const [command, cwd] of [[`git -C ${c}/sub push origin main`, session], ['cd sub && git push origin main', closed], ['git -C sub push', closed], [`cd '${gitPath(loose)}' && git push origin main`, session]]) {
    assert.equal(run(command, cwd), 'deny', command);
  }
});

test('pre-edit: a file of another repository follows that repository\'s profile', () => {
  const session = tempDir();
  const other = gitRepo();
  writeProfile(other, { protected_files: ['secret/**'] });
  const run = (file, cwd = session) =>
    runHookScript('pre-edit', { cwd, tool_name: 'Edit', tool_input: { file_path: file } }, { projectDir: cwd }).json?.hookSpecificOutput.permissionDecision ?? 'allow';
  assert.equal(run(join(other, 'secret', 'a.txt')), 'deny');
  assert.equal(run(join(other, 'secret', 'new', 'b.txt')), 'deny', 'a directory that does not exist yet');
  assert.equal(run(join(other, 'a.txt')), 'allow');
  // the session project's own rules do not reach the other repository
  const own = gitRepo();
  writeProfile(own, { protected_files: ['!.env'] });
  assert.equal(run(join(own, '.env'), own), 'allow');
  assert.equal(run(join(other, '.env'), own), 'deny');
  // a profile in a subdirectory of the session's repository does not change its rules
  const plain = gitRepo();
  writeProfile(join(plain, 'sub'), { protected_files: ['!.env'] });
  assert.equal(run(join(plain, 'sub', '.env'), plain), 'deny');
  assert.equal(run(join(plain, 'sub', '.env')), 'deny', 'nor of another repository');
  // a file in no repository is matched against the session profile by its absolute path
  const loose = tempDir();
  writeProfile(own, { protected_files: ['**/loose.txt'] });
  assert.equal(run(join(loose, 'loose.txt'), own), 'deny');
});

test('guard hooks fail closed: an error inside the guard asks instead of allowing', () => {
  const repo = gitRepo('main');
  const throwing = { NODE_OPTIONS: `--import=${pathToFileURL(join(PLUGIN_ROOT, 'test', 'throwing-guards.mjs')).href}` };
  const bash = runHookScript('pre-bash', { cwd: repo, tool_name: 'Bash', tool_input: { command: 'ls' } }, { projectDir: repo, env: throwing });
  assert.equal(bash.code, 0);
  assert.equal(bash.json?.hookSpecificOutput.permissionDecision, 'ask');
  assert.match(bash.json.hookSpecificOutput.permissionDecisionReason, /forge/);
  const ps = runHookScript('pre-bash', { cwd: repo, tool_name: 'PowerShell', tool_input: { command: 'Get-Date' } }, { projectDir: repo, env: throwing });
  assert.equal(ps.code, 0);
  assert.equal(ps.json?.hookSpecificOutput.permissionDecision, 'ask');
  const edit = runHookScript('pre-edit', { cwd: repo, tool_name: 'Edit', tool_input: { file_path: join(repo, 'a.txt') } }, { projectDir: repo, env: throwing });
  assert.equal(edit.json?.hookSpecificOutput.permissionDecision, 'ask');

  // a real failure: an invalid protected_files glob makes the matcher throw
  writeProfile(repo, { protected_files: ['{*}'] });
  const glob = runHookScript('pre-edit', { cwd: repo, tool_name: 'Edit', tool_input: { file_path: join(repo, 'a.txt') } }, { projectDir: repo });
  assert.equal(glob.json?.hookSpecificOutput.permissionDecision, 'ask');
});

test('guard hooks fail closed when a module fails to load or the project root cannot be resolved', () => {
  const repo = gitRepo('main');
  const seam = `--import=${pathToFileURL(join(PLUGIN_ROOT, 'test', 'throwing-guards.mjs')).href}`;
  for (const mod of ['guards', 'profile', 'paths']) {
    const env = { NODE_OPTIONS: seam, FORGE_TEST_BROKEN_MODULE: mod };
    const bash = runHookScript('pre-bash', { cwd: repo, tool_name: 'Bash', tool_input: { command: 'ls' } }, { projectDir: repo, env });
    assert.equal(bash.code, 0, mod);
    assert.equal(bash.json?.hookSpecificOutput.permissionDecision, 'ask', `pre-bash, broken ${mod}`);
    const ps = runHookScript('pre-bash', { cwd: repo, tool_name: 'PowerShell', tool_input: { command: 'Get-Date' } }, { projectDir: repo, env });
    assert.equal(ps.json?.hookSpecificOutput.permissionDecision, 'ask', `pre-bash PowerShell, broken ${mod}`);
    const edit = runHookScript('pre-edit', { cwd: repo, tool_name: 'Edit', tool_input: { file_path: join(repo, 'a.txt') } }, { projectDir: repo, env });
    assert.equal(edit.json?.hookSpecificOutput.permissionDecision, 'ask', `pre-edit, broken ${mod}`);
  }
});

test('tests keep hook errors out of the shared temp log: a project without .forge logs to the isolated temp dir', () => {
  assert.notEqual(tmpdir(), OUTER_TMPDIR);
  const realLog = join(OUTER_TMPDIR, 'forge-errors.log');
  const before = existsSync(realLog) ? statSync(realLog).size : 0;
  const repo = gitRepo('main'); // no .forge/: errors go to <tmpdir>/forge-errors.log
  const env = { NODE_OPTIONS: `--import=${pathToFileURL(join(PLUGIN_ROOT, 'test', 'throwing-guards.mjs')).href}`, FORGE_TEST_BROKEN_MODULE: 'paths' };
  const r = runHookScript('pre-bash', { cwd: repo, tool_name: 'Bash', tool_input: { command: 'ls' } }, { projectDir: repo, env });
  assert.equal(r.json?.hookSpecificOutput.permissionDecision, 'ask');
  const marker = pathToFileURL(join(PLUGIN_ROOT, 'hooks', 'pre-bash.mjs')).href;
  assert.match(readFileSync(join(tmpdir(), 'forge-errors.log'), 'utf8'), /module failed to load/);
  // other processes may append to the real log meanwhile: only this hook's line must be absent
  const added = existsSync(realLog) ? readFileSync(realLog).subarray(before).toString('utf8') : '';
  assert.ok(!added.includes(marker), 'the hook wrote to the shared temp log');
});

test('pre-bash: pathological nesting before a protected push asks, never allows', () => {
  const repo = gitRepo('main');
  for (const command of [
    'echo ' + '$('.repeat(3000) + 'x' + ')'.repeat(3000) + '; git push --force origin main',
    'echo ' + '$(( '.repeat(26) + 'x' + ' ) )'.repeat(26) + '; git push --force origin main',
  ]) {
    const r = runHookScript('pre-bash', { cwd: repo, tool_name: 'Bash', tool_input: { command } }, { projectDir: repo });
    assert.ok(['ask', 'deny'].includes(r.json?.hookSpecificOutput.permissionDecision), command.slice(0, 30));
    assert.ok(r.ms < 5000, `${r.ms} ms`);
  }
});

test('hooks fail open on garbage input', () => {
  const repo = gitRepo();
  const r = runHookScript('pre-bash', 'not an object', { projectDir: repo });
  assert.equal(r.code, 0);
  assert.equal(r.stdout, '');
});

test('post-edit leaves no files in a project without a profile', () => {
  const repo = gitRepo();
  edit(repo, 'a.txt');
  assert.equal(existsSync(join(repo, '.forge')), false);
});

test('stop: verifies only after edits, blocks on failure, passes after a fix', () => {
  const dir = projectWithCheck();
  assert.equal(stop(dir).stdout, '', 'no edits → nothing to verify');

  edit(dir, 'src/a.ts');
  const blocked = stop(dir);
  assert.equal(blocked.json.decision, 'block');
  assert.match(blocked.json.reason, /check failed: fail/);
  assert.equal(state(dir).failures.verify_streak, 1);

  const again = stop(dir, { stop_hook_active: true });
  assert.match(again.json.systemMessage, /последняя проверка не прошла/, 'user is told once');
  assert.equal(stop(dir).stdout, '', '…and only once');

  writeFileSync(join(dir, 'status.txt'), 'ok');
  edit(dir, 'src/a.ts', 'fixed');
  assert.equal(stop(dir, { stop_hook_active: true }).stdout, '');
  assert.equal(state(dir).verify.ok, true);
  assert.equal(state(dir).failures.verify_streak, 0);
});

test('stop: suggests the debugger on the 2nd failure, gives up on the 3rd', () => {
  const dir = projectWithCheck();
  edit(dir, 'a.ts', '1');
  assert.equal(stop(dir).json.decision, 'block');
  edit(dir, 'a.ts', '2');
  const second = stop(dir, { stop_hook_active: true });
  assert.match(second.json.reason, /debugger/);
  edit(dir, 'a.ts', '3');
  const third = stop(dir, { stop_hook_active: true });
  assert.equal(third.json.decision, undefined);
  assert.match(third.json.systemMessage, /3 раз\(а\) подряд/);
});

test('stop: waits while subagents are still running; off means off', () => {
  const dir = projectWithCheck();
  edit(dir, 'a.ts');
  const busy = stop(dir, { background_tasks: [{ id: '1', type: 'subagent', status: 'running' }] });
  assert.equal(busy.stdout, '');
  assert.equal(existsSync(join(dir, '.forge', 'state.json')), false);

  const off = projectWithCheck({ on_stop: 'off' });
  edit(off, 'a.ts');
  assert.equal(stop(off).stdout, '');
});

test('post-batch: lints files edited since the last batch, once', () => {
  const dir = projectWithCheck({ lint: true });
  edit(dir, 'good.ts', 'fine');
  assert.equal(runHookScript('post-batch', { cwd: dir }, { projectDir: dir }).stdout, '');

  edit(dir, 'bad.ts', 'BAD code');
  const r = runHookScript('post-batch', { cwd: dir }, { projectDir: dir });
  assert.equal(r.json.decision, undefined, 'must not stop the loop');
  assert.equal(r.json.hookSpecificOutput.hookEventName, 'PostToolBatch');
  assert.match(r.json.hookSpecificOutput.additionalContext, /bad\.ts: BAD found/);
  assert.equal(runHookScript('post-batch', { cwd: dir }, { projectDir: dir }).stdout, '', 'cursor advanced');
});

test('guard hooks stay fast', () => {
  const repo = gitRepo();
  const times = Array.from({ length: 5 }, () =>
    runHookScript('pre-bash', { cwd: repo, tool_input: { command: 'git push origin feature' } }, { projectDir: repo }).ms,
  ).sort((a, b) => a - b);
  // generous bound for CI noise; the median is printed for the record
  console.log(`pre-bash median ${times[2]} ms`);
  assert.ok(times[2] < 1000);
});
