import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultProfile } from '../lib/profile.mjs';
import { defaultState } from '../lib/state.mjs';
import {
  REVIEW_PENDING_MAX,
  REVIEW_REMINDED_MAX,
  bindReview,
  rememberReview,
  reviewKey,
  reviewMemory,
  reviewPending,
  reviewReminder,
  reviewTrigger,
  waitingForPlan,
} from '../lib/review.mjs';
import { git, gitRepo, tempDir, write } from './helpers.mjs';

const RISKY = ['**/migrations/**', '.github/workflows/**'];
const profile = (over = {}) => ({ ...defaultProfile(), risky_paths: RISKY, ...over });
const state = (over = {}) => ({ ...defaultState(), ...over });
const PLAN_OPEN = '- [x] T1 First\n  depends: -\n- [ ] T2 Second\n  depends: T1\n';
const PLAN_DONE = '- [x] T1 First\n- [x] T2 Second\n';

test('review: reviewTrigger picks files under risky_paths, regardless of letter case', () => {
  const files = ['lib/a.mjs', 'db/migrations/001.sql', '.GitHub/Workflows/ci.yml', 'README.md'];
  assert.deepEqual(reviewTrigger(files, profile(), 1), { kind: 'risky', files: ['db/migrations/001.sql', '.GitHub/Workflows/ci.yml'] });
  assert.equal(reviewTrigger(['lib/a.mjs', 'README.md'], profile(), 1), null, 'nothing risky at tier 1');
  assert.equal(reviewTrigger(['db/migrations/001.sql'], profile({ risky_paths: [] }), 1), null, 'no risky_paths');
  assert.equal(
    reviewTrigger(['db/migrations/001.sql'], profile({ risky_paths: ['**/migrations/**', '!db/migrations/**'] }), 1),
    null,
    'a "!" pattern unmarks, last match wins',
  );
});

test('review: forge files never count, even under a catch-all risky_paths', () => {
  const all = profile({ risky_paths: ['**'] });
  assert.equal(reviewTrigger(['.forge/work/x/spec.md', '.forge/state.json', '.Forge/edits.jsonl'], all, 1), null);
  assert.equal(reviewTrigger(['.forge/work/x/review.md'], all, 3), null);
  assert.deepEqual(reviewTrigger(['.forge/state.json', 'lib/a.mjs'], all, 1), { kind: 'risky', files: ['lib/a.mjs'] });
});

test('review: at tier 3 any code counts, docs and markdown do not; risky files win', () => {
  const p = profile({ risky_paths: [] });
  assert.deepEqual(reviewTrigger(['lib/a.mjs', 'docs/x.md', 'package.json'], p, 3), { kind: 'tier', files: ['lib/a.mjs', 'package.json'] });
  assert.equal(reviewTrigger(['docs/guide.md', 'README.md', 'pkg/notes.md', 'docs/img/a.png'], p, 3), null, 'docs only');
  assert.equal(reviewTrigger(['lib/a.mjs'], p, 2), null, 'tier 2 is not enough');
  assert.equal(reviewTrigger(['lib/a.mjs'], p, '3'), null, 'tier must be the number 3');
  assert.deepEqual(reviewTrigger(['lib/a.mjs', 'db/migrations/1.sql'], profile(), 3), { kind: 'risky', files: ['db/migrations/1.sql'] });
  assert.equal(reviewTrigger(null, profile(), 3), null);
  assert.equal(reviewTrigger(['', 42, 'docs/a.md'], profile(), 3), null, 'junk entries are skipped');
});

test('review: waitingForPlan — stage execute, unchecked tasks, and progress since the last wait', () => {
  const dir = tempDir();
  write(dir, 'plan.md', PLAN_OPEN);
  write(dir, 'done.md', PLAN_DONE);
  const executing = state({ stage: 'execute', artifacts: { plan: 'plan.md' } });
  assert.equal(waitingForPlan(dir, executing, null), 1, 'the first wait: one task checked');
  assert.equal(waitingForPlan(dir, executing, { files: ['a'], done: 0 }), 1, 'progress since the last wait');
  assert.equal(waitingForPlan(dir, executing, { files: ['a'], done: 1 }), null, 'no progress: a stale stage stops waiting');
  assert.equal(waitingForPlan(dir, state({ stage: 'execute', artifacts: { plan: 'done.md' } }), null), null, 'every task checked');
  assert.equal(waitingForPlan(dir, state({ stage: 'review', artifacts: { plan: 'plan.md' } }), null), null, 'not executing');
  assert.equal(waitingForPlan(dir, state({ stage: 'execute', artifacts: { plan: 'missing.md' } }), null), null, 'no plan file');
  assert.equal(waitingForPlan(dir, state({ stage: 'execute' }), null), null, 'no plan in state');
});

test('review: reviewPending cleans state.review.pending', () => {
  assert.deepEqual(reviewPending(state({ review: { pending: { files: ['a', 1, ''], done: 2, key: 'feature/x' } } })), { files: ['a'], done: 2, key: 'feature/x' });
  assert.deepEqual(reviewPending(state({ review: { pending: { files: ['a'], key: 7 } } })), { files: ['a'], done: -1, key: null });
  assert.equal(reviewPending(state({ review: { pending: { files: [] } } })), null);
  assert.equal(reviewPending(state({ review: { pending: ['a'] } })), null);
  assert.equal(reviewPending(state()), null);
});

test('review: reviewKey — branch, task, the default branch and detached HEAD per commit', () => {
  const dir = gitRepo('feature/x');
  assert.equal(reviewKey(dir, state()), 'feature/x');
  assert.equal(reviewKey(dir, state({ task: { slug: 'auth' } })), 'feature/x#auth');

  const main = gitRepo('main');
  const sha = git(main, 'rev-parse', 'HEAD').slice(0, 12);
  assert.equal(reviewKey(main, state()), `main@${sha}`);
  assert.equal(reviewKey(main, state({ task: { slug: 'auth' } })), 'main#auth', 'a task names the work: no commit');
  git(main, 'commit', '-q', '--allow-empty', '-m', 'next');
  assert.notEqual(reviewKey(main, state()), `main@${sha}`, 'without a task a new commit is new work');
  assert.equal(reviewKey(main, state({ task: { slug: 'auth' } })), 'main#auth', 'with a task a commit is not');

  git(main, 'checkout', '-q', '--detach');
  assert.match(reviewKey(main, state()), /^HEAD@[0-9a-f]{12}$/);
  assert.equal(reviewKey(main, state({ task: { slug: 'auth' } })), 'HEAD#auth');

  assert.equal(reviewKey(tempDir(), state()), 'HEAD@none', 'outside git');
  assert.equal(reviewKey(tempDir(), state({ task: { slug: 'auth' } })), 'HEAD#auth');
});

test('review: memory is a list of strings capped at REVIEW_REMINDED_MAX, newest last', () => {
  assert.deepEqual(reviewMemory(state({ review: { reminded: ['a', 1, null, 'b'] } })), ['a', 'b']);
  assert.deepEqual(reviewMemory(state({ review: { reminded: 'a' } })), []);
  assert.deepEqual(reviewMemory(state()), []);
  assert.deepEqual(rememberReview(['a', 'b'], 'a'), ['b', 'a']);
  const many = Array.from({ length: REVIEW_REMINDED_MAX }, (_, i) => `k${i}`);
  const next = rememberReview(many, 'new');
  assert.equal(next.length, REVIEW_REMINDED_MAX);
  assert.equal(next.at(-1), 'new');
  assert.equal(next[0], 'k1');
});

test('review: bindReview adds the current work to the memory only when a review is recorded', () => {
  const dir = gitRepo('feature/x');
  assert.equal(bindReview(dir, state()), null);
  assert.equal(bindReview(dir, state({ review: { done: 'yes' } })), null, 'only true counts');
  assert.deepEqual(bindReview(dir, state({ review: { done: true } })), ['feature/x']);
  assert.deepEqual(bindReview(dir, state({ review: { done: true, reminded: ['feature/x', 'old'] }, task: { slug: 's' } })), ['feature/x', 'old', 'feature/x#s']);
});

test('review: reviewReminder — the reason, the key to remember, and when it stays silent', () => {
  const dir = gitRepo('feature/x');
  const hit = reviewReminder(dir, profile(), ['lib/a.mjs', 'db/migrations/001.sql'], state());
  assert.equal(hit.remember, 'feature/x');
  assert.match(hit.reason, /^forge: в этой работе менялись рискованные пути \(db\/migrations\/001\.sql — risky_paths в профиле\), а ревью по ней не записано\./);
  assert.match(hit.reason, /\/forge:review/);
  assert.match(hit.reason, /почему этому изменению ревью не нужно\.$/);

  const tier = reviewReminder(dir, profile({ risky_paths: [] }), ['lib/a.mjs'], state({ tier: 3 }));
  assert.match(tier.reason, /^forge: это работа уровня T3 \(рискованная\), менялся код \(lib\/a\.mjs\)/);

  assert.equal(hit.pending, null);

  const files = ['db/migrations/001.sql'];
  assert.equal(reviewReminder(dir, profile({ review: { fix: 'ask', remind: false } }), files, state()), null, 'switched off');
  assert.equal(reviewReminder(dir, profile(), files, state({ review: { reminded: ['feature/x'] } })), null, 'already reminded or reviewed');
  assert.notEqual(reviewReminder(dir, profile(), files, state({ review: { reminded: ['feature/x'] }, task: { slug: 'next' } })), null, 'a new task is new work');
  assert.equal(reviewReminder(dir, profile(), [], state()), null, 'empty window');

  assert.equal(reviewReminder(dir, profile(), ['lib/a.mjs'], state()), null, 'nothing risky, nothing pending: no change');
});

test('review: while a plan is executed the finding waits in pending and comes back with the next window', () => {
  const dir = gitRepo('feature/x');
  const files = ['db/migrations/001.sql', 'lib/a.mjs'];
  write(dir, 'plan.md', PLAN_OPEN);
  const executing = state({ stage: 'execute', artifacts: { plan: 'plan.md' } });
  const wait = reviewReminder(dir, profile(), files, executing);
  assert.deepEqual(wait, { pending: { files: ['db/migrations/001.sql'], done: 1, key: 'feature/x' } }, 'only the risky files wait, under this work');

  // no progress since the wait (an abandoned plan): the reminder comes with the waiting files
  const stale = reviewReminder(dir, profile(), ['lib/b.mjs'], { ...executing, review: wait });
  assert.match(stale.reason, /рискованные пути \(db\/migrations\/001\.sql — risky_paths/);
  assert.equal(stale.pending, null);
  assert.equal(stale.remember, 'feature/x');

  // the plan finished: an empty window still brings the waiting files
  write(dir, 'plan.md', PLAN_DONE);
  const due = reviewReminder(dir, profile(), [], { ...executing, review: { pending: { files: ['db/migrations/001.sql'], done: 1, key: 'feature/x' } } });
  assert.match(due.reason, /db\/migrations\/001\.sql/);

  // progress since the wait: it keeps waiting and adds the new risky files
  write(dir, 'plan.md', '- [x] T1 a\n- [x] T2 b\n- [ ] T3 c\n');
  const more = reviewReminder(dir, profile(), ['db/migrations/002.sql'], { ...executing, review: wait });
  assert.deepEqual(more, { pending: { files: ['db/migrations/001.sql', 'db/migrations/002.sql'], done: 2, key: 'feature/x' } });

  // already reminded or reviewed: the waiting files are dropped
  const known = reviewReminder(dir, profile(), [], state({ review: { reminded: ['feature/x'], pending: { files: ['db/migrations/001.sql'], done: 1, key: 'feature/x' } } }));
  assert.deepEqual(known, { pending: null });
  // risky_paths no longer match the waiting files: dropped too
  const gone = reviewReminder(dir, profile({ risky_paths: [] }), [], state({ review: { pending: { files: ['db/migrations/001.sql'], done: 1, key: 'feature/x' } } }));
  assert.deepEqual(gone, { pending: null });
});

test('review: files waiting for other work (another branch or task) are dropped, not reminded here', () => {
  const dir = gitRepo('feature/y');
  const other = { pending: { files: ['db/migrations/001.sql'], done: 1, key: 'feature/x' } };
  assert.deepEqual(reviewReminder(dir, profile(), [], state({ review: other })), { pending: null });
  assert.deepEqual(reviewReminder(dir, profile(), ['lib/a.mjs'], state({ review: other })), { pending: null }, 'nothing of its own');
  const own = reviewReminder(dir, profile(), ['db/migrations/009.sql'], state({ review: other }));
  assert.match(own.reason, /рискованные пути \(db\/migrations\/009\.sql — risky_paths/, 'only this work\'s files');
  assert.equal(own.remember, 'feature/y');
  const keyless = { pending: { files: ['db/migrations/001.sql'], done: 1 } };
  assert.deepEqual(reviewReminder(dir, profile(), [], state({ review: keyless })), { pending: null }, 'no key: whose work is unknown');
});

test('review: pending keeps at most REVIEW_PENDING_MAX files', () => {
  const dir = gitRepo('feature/x');
  write(dir, 'plan.md', PLAN_OPEN);
  const files = Array.from({ length: REVIEW_PENDING_MAX + 5 }, (_, i) => `db/migrations/${i}.sql`);
  const wait = reviewReminder(dir, profile(), files, state({ stage: 'execute', artifacts: { plan: 'plan.md' } }));
  assert.equal(wait.pending.files.length, REVIEW_PENDING_MAX);
  assert.equal(wait.pending.files[0], 'db/migrations/0.sql');
});

test('review: a long list of files is cut with "and N more"', () => {
  const dir = gitRepo('feature/x');
  const files = Array.from({ length: 12 }, (_, i) => `db/migrations/${String(i).padStart(3, '0')}_create_table.sql`);
  const { reason } = reviewReminder(dir, profile(), files, state());
  assert.match(reason, /db\/migrations\/000_create_table\.sql, .* и ещё \d+ — risky_paths/);
});
