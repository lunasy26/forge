import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { git, gitRepo, runCli, write, writeProfile } from './helpers.mjs';
import { edit, stop, state } from './hooks-helpers.mjs';

const RISKY = /^forge: в этой работе менялись рискованные пути \(db\/migrations\/001\.sql — risky_paths в профиле\), а ревью по ней не записано\./;
const TIER = /^forge: это работа уровня T3 \(рискованная\), менялся код \(lib\/a\.mjs\)/;
const TDD = /^forge: в этой задаче менялся код \(db\/migrations\/001\.sql\), а тесты — нет/;

/**
 * A git project on feature/x with lib/a.mjs committed, risky_paths for migrations and checks off. No AGENTS.md
 * and no release section, so the other reminders stay quiet. The first Stop is already done: the cursor exists.
 */
function reviewProject({ review, tdd, risky_paths = ['**/migrations/**'] } = {}) {
  const dir = gitRepo('feature/x');
  write(dir, 'lib/a.mjs', 'export {}\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  writeProfile(dir, { verify: { on_stop: 'off' }, risky_paths, ...(review ? { review } : {}), ...(tdd ? { tdd } : {}) });
  assert.equal(stop(dir).stdout, '', 'first stop only sets the cursor');
  return dir;
}

const forge = (dir, ...args) => {
  const r = runCli(args, { cwd: dir });
  assert.equal(r.code, 0, r.stderr);
  return r;
};
const logSize = (dir) => (existsSync(join(dir, '.forge', 'edits.jsonl')) ? readFileSync(join(dir, '.forge', 'edits.jsonl')).length : 0);

test('stop review: a risky edit without a review → block, once per work', () => {
  const dir = reviewProject();
  edit(dir, 'db/migrations/001.sql', 'create table a (id int);\n');
  const r = stop(dir);
  assert.equal(r.json.decision, 'block');
  assert.match(r.json.reason, RISKY);
  assert.match(r.json.reason, /Запусти \/forge:review/);
  assert.deepEqual(state(dir).review.reminded, ['feature/x']);
  assert.equal(state(dir).docs.offset, logSize(dir), 'the shared window cursor moved to the end');

  assert.equal(stop(dir, { stop_hook_active: true }).stdout, '', 'the same window → not repeated');
  edit(dir, 'db/migrations/002.sql', 'create table b (id int);\n');
  assert.equal(stop(dir).stdout, '', 'the same work was already reminded');

  forge(dir, 'state', 'set', 'task.slug', 'next');
  edit(dir, 'db/migrations/003.sql', 'create table c (id int);\n');
  assert.match(stop(dir).json.reason, /рискованные пути \(db\/migrations\/003\.sql/, 'a new task is new work');
  assert.deepEqual(state(dir).review.reminded, ['feature/x', 'feature/x#next']);
});

test('stop review: silent on an edit outside risky_paths, and without risky_paths at all', () => {
  const dir = reviewProject();
  edit(dir, 'lib/a.mjs', 'export const a = 1;\n');
  edit(dir, 'docs/migrations.md', 'x\n');
  assert.equal(stop(dir).stdout, '');
  assert.equal(state(dir).review, undefined, 'nothing remembered');

  const none = reviewProject({ risky_paths: [] });
  edit(none, 'db/migrations/001.sql', 'x\n');
  assert.equal(stop(none).stdout, '');
});

test('stop review: a review recorded by forge:review silences the reminder and is bound to this work', () => {
  const dir = reviewProject();
  edit(dir, 'db/migrations/001.sql', 'x\n');
  forge(dir, 'state', 'set', 'stage', 'review', 'review.done', 'true');
  assert.equal(stop(dir).stdout, '', 'reviewed in this turn → silent');
  assert.deepEqual(state(dir).review, { reminded: ['feature/x'] }, 'the flag became the work key');

  edit(dir, 'db/migrations/002.sql', 'x\n');
  assert.equal(stop(dir).stdout, '', 'fixes after the review are part of the reviewed work');

  // another branch is other work: the old review does not cover it
  git(dir, 'switch', '-q', '-c', 'feature/y');
  edit(dir, 'db/migrations/003.sql', 'x\n');
  assert.match(stop(dir).json.reason, /рискованные пути \(db\/migrations\/003\.sql/);
});

test('stop review: a review is bound even when the window is empty', () => {
  const dir = reviewProject();
  forge(dir, 'state', 'set', 'review.done', 'true');
  assert.equal(stop(dir).stdout, '');
  assert.deepEqual(state(dir).review, { reminded: ['feature/x'] });
  edit(dir, 'db/migrations/001.sql', 'x\n');
  assert.equal(stop(dir).stdout, '');
});

test('stop review: tier 3 asks for a review on code, not on the spec and plan', () => {
  const dir = reviewProject({ risky_paths: [] });
  forge(dir, 'state', 'set', 'tier', '3');
  edit(dir, '.forge/work/x/spec.md', '# spec\n');
  edit(dir, 'docs/plan.md', '# plan\n');
  assert.equal(stop(dir).stdout, '', 'only forge files and markdown');
  edit(dir, 'lib/a.mjs', 'export const a = 1;\n');
  assert.match(stop(dir).json.reason, TIER);
});

test('stop review: waits while a plan is being executed, then reminds about what it saw on the way', () => {
  const dir = reviewProject();
  write(dir, '.forge/work/x/plan.md', '- [x] T1 First\n- [ ] T2 Second\n- [ ] T3 Third\n');
  forge(dir, 'state', 'set', 'stage', 'execute', 'artifacts.plan', '.forge/work/x/plan.md');
  edit(dir, 'db/migrations/001.sql', 'x\n');
  assert.equal(stop(dir).stdout, '', 'T2 is still open');
  assert.deepEqual(state(dir).review, { pending: { files: ['db/migrations/001.sql'], done: 1, key: 'feature/x' } }, 'the finding waits, nothing remembered');

  write(dir, '.forge/work/x/plan.md', '- [x] T1 First\n- [x] T2 Second\n- [ ] T3 Third\n');
  edit(dir, 'lib/a.mjs', 'export const a = 1;\n');
  assert.equal(stop(dir).stdout, '', 'progress: still waiting');

  write(dir, '.forge/work/x/plan.md', '- [x] T1 First\n- [x] T2 Second\n- [x] T3 Third\n');
  edit(dir, 'lib/a.mjs', 'export const a = 2;\n');
  const r = stop(dir);
  assert.match(r.json.reason, /рискованные пути \(db\/migrations\/001\.sql — risky_paths/, 'the migration from the first turn is not lost');
  assert.deepEqual(state(dir).review, { reminded: ['feature/x'] });
});

test('stop review: a stage left over from an abandoned plan holds the reminder back for one stop only', () => {
  const dir = reviewProject();
  write(dir, '.forge/work/x/plan.md', '- [x] T1 First\n- [ ] T2 Second\n');
  forge(dir, 'state', 'set', 'stage', 'execute', 'artifacts.plan', '.forge/work/x/plan.md');
  edit(dir, 'db/migrations/001.sql', 'x\n');
  assert.equal(stop(dir).stdout, '');
  assert.match(stop(dir).json.reason, /рискованные пути \(db\/migrations\/001\.sql/, 'no progress, empty window: it reminds');
});

test('stop review: a recorded review covers what waited; the reminder off drops it; another branch drops it too', () => {
  const plan = '- [x] T1 First\n- [ ] T2 Second\n';
  const waiting = (dir) => {
    write(dir, '.forge/work/x/plan.md', plan);
    forge(dir, 'state', 'set', 'stage', 'execute', 'artifacts.plan', '.forge/work/x/plan.md');
    edit(dir, 'db/migrations/001.sql', 'x\n');
    assert.equal(stop(dir).stdout, '');
    assert.ok(state(dir).review.pending, 'waiting');
  };

  const reviewed = reviewProject();
  waiting(reviewed);
  forge(reviewed, 'state', 'set', 'stage', 'review', 'review.done', 'true');
  assert.equal(stop(reviewed).stdout, '');
  assert.deepEqual(state(reviewed).review, { reminded: ['feature/x'] });

  const off = reviewProject();
  waiting(off);
  writeProfile(off, { verify: { on_stop: 'off' }, risky_paths: ['**/migrations/**'], review: { remind: false } });
  assert.equal(stop(off).stdout, '');
  assert.deepEqual(state(off).review, {}, 'off: nothing waits');

  const moved = reviewProject();
  waiting(moved);
  forge(moved, 'state', 'reset');
  git(moved, 'switch', '-q', '-c', 'feature/y');
  edit(moved, 'lib/a.mjs', 'export const a = 1;\n');
  assert.equal(stop(moved).stdout, '', 'feature/x files are not reminded on feature/y');
  edit(moved, 'db/migrations/009.sql', 'x\n');
  assert.match(stop(moved).json.reason, /рискованные пути \(db\/migrations\/009\.sql — risky_paths/, 'feature/y keeps its own reminder');
});

test('stop review: a review recorded while the reminder is off is still bound to its own work', () => {
  const dir = reviewProject({ review: { remind: false } });
  forge(dir, 'state', 'set', 'stage', 'review', 'review.done', 'true');
  assert.equal(stop(dir).stdout, '');
  assert.deepEqual(state(dir).review, { reminded: ['feature/x'] }, 'the flag does not linger');

  writeProfile(dir, { verify: { on_stop: 'off' }, risky_paths: ['**/migrations/**'] });
  git(dir, 'switch', '-q', '-c', 'feature/y');
  edit(dir, 'db/migrations/001.sql', 'x\n');
  assert.match(stop(dir).json.reason, /рискованные пути/, 'the old review does not cover feature/y');
});

test('stop review: with the tdd reminder — one block with both reasons', () => {
  const dir = reviewProject({ tdd: 'required' });
  edit(dir, 'db/migrations/001.sql', 'x\n');
  const r = stop(dir);
  assert.equal(r.json.decision, 'block');
  const [tdd, review, ...rest] = r.json.reason.split('\n\n');
  assert.match(tdd, TDD);
  assert.match(review, RISKY);
  assert.deepEqual(rest, []);
});

test('stop review: review.remind false switches it off; with every reminder off the cursor is dropped', () => {
  const dir = reviewProject({ review: { remind: false } });
  edit(dir, 'db/migrations/001.sql', 'x\n');
  assert.equal(stop(dir).stdout, '');
  assert.equal(state(dir).review, undefined);
  assert.equal(state(dir).docs.offset, logSize(dir), 'docs reminder still on: the cursor stays');

  writeProfile(dir, { verify: { on_stop: 'off' }, risky_paths: ['**/migrations/**'], docs: { remind: false }, review: { remind: false } });
  edit(dir, 'db/migrations/002.sql', 'x\n');
  assert.equal(stop(dir).stdout, '');
  assert.equal(state(dir).docs, undefined, 'all reminders off: the cursor is dropped');
});

test('stop review: a failing check wins; the reminder comes after a pass', () => {
  const dir = reviewProject();
  writeProfile(dir, { risky_paths: ['**/migrations/**'], commands: { test: 'node check.mjs' }, verify: { steps: ['test'], on_stop: 'full' } });
  write(dir, 'check.mjs', "import { readFileSync } from 'node:fs';\nif (readFileSync('status.txt','utf8').trim() !== 'ok') { console.error('check failed'); process.exit(1); }\n");
  write(dir, 'status.txt', 'fail');
  edit(dir, 'db/migrations/001.sql', 'x\n');
  const blocked = stop(dir);
  assert.match(blocked.json.reason, /проверка перед завершением не прошла/);
  assert.doesNotMatch(blocked.json.reason, /risky_paths/);
  edit(dir, 'status.txt', 'ok');
  assert.match(stop(dir).json.reason, /рискованные пути \(db\/migrations\/001\.sql/);
});
