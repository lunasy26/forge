// Stop reminder for risky work: files under risky_paths (or code in a tier 3 task) changed, and no review is
// recorded for this work. forge:review records one with `review.done true`; the Stop hook binds that flag to
// the current work's key (bindReview), so an old review never silences later work. While a plan is being
// executed the reminder waits, and what it found waits in state.review.pending, so the window cursor moving
// on loses nothing.
import { fitList } from './docs.mjs';
import { currentBranch, defaultBranch, headSha } from './git.mjs';
import { matchList } from './glob.mjs';
import { REVIEW_MSG as MSG } from './hook-messages.mjs';
import { t } from './i18n.mjs';
import { planProgress } from './plan.mjs';
import { NON_CODE_PATHS } from './tdd.mjs';

/** How many work keys state.review.reminded keeps (the most recent ones). */
export const REVIEW_REMINDED_MAX = 20;

/** How many files state.review.pending keeps (the first ones found). */
export const REVIEW_PENDING_MAX = 50;

/** forge's own files never call for a review, whatever risky_paths says. */
const FORGE_FILES = ['.forge/**'];

/**
 * What calls for a review: { kind: 'risky', files } — files under profile.risky_paths, matched regardless of
 * letter case like protected_files; otherwise, at tier 3, { kind: 'tier', files } — code files (outside
 * NON_CODE_PATHS, so the spec and plan of forge:plan do not count). null when nothing does.
 */
export function reviewTrigger(files, profile, tier) {
  const list = (Array.isArray(files) ? files : []).filter(
    (f) => typeof f === 'string' && f && !matchList(f, FORGE_FILES, { nocase: true }),
  );
  const risky = Array.isArray(profile?.risky_paths) ? profile.risky_paths.filter((p) => typeof p === 'string') : [];
  if (risky.length) {
    const hit = list.filter((f) => matchList(f, risky, { nocase: true }));
    if (hit.length) return { kind: 'risky', files: hit };
  }
  if (tier === 3) {
    const code = list.filter((f) => !matchList(f, NON_CODE_PATHS));
    if (code.length) return { kind: 'tier', files: code };
  }
  return null;
}

/**
 * state.review.pending cleaned: { files: [strings], done: checked tasks at the last wait, key: the work they
 * belong to (null when missing) } or null.
 */
export function reviewPending(state) {
  const p = state?.review?.pending;
  if (!p || typeof p !== 'object' || Array.isArray(p)) return null;
  const files = Array.isArray(p.files) ? p.files.filter((f) => typeof f === 'string' && f) : [];
  if (!files.length) return null;
  return { files, done: Number.isInteger(p.done) ? p.done : -1, key: typeof p.key === 'string' ? p.key : null };
}

/**
 * The reminder waits for a plan being executed: stage execute, unchecked tasks left in state.artifacts.plan,
 * and more tasks checked than at the last wait (none yet → it waits). A stage left over from an abandoned
 * plan makes no progress, so it holds the reminder back for one stop at most. Returns the number of checked
 * tasks to remember, or null when the reminder should not wait.
 */
export function waitingForPlan(root, state, pending) {
  if (state?.stage !== 'execute') return null;
  const progress = planProgress(root, state.artifacts?.plan);
  if (!progress || progress.done >= progress.total) return null;
  if (pending && progress.done <= pending.done) return null;
  return progress.done;
}

/**
 * Key of the current work. With an active task (state.task.slug): `<branch|HEAD>#<slug>`. Otherwise the
 * branch name; on the default branch (origin/HEAD, or main/master when origin is unknown), a detached HEAD or
 * outside git — `<branch|HEAD>@<HEAD's first 12 hex|none>`, so once per commit there. Up to three short git
 * calls (one with a task).
 */
export function reviewKey(root, state) {
  const branch = currentBranch(root);
  const slug = state?.task?.slug;
  if (typeof slug === 'string' && slug) return `${branch || 'HEAD'}#${slug}`;
  const main = defaultBranch(root);
  const isDefault = !branch || (main ? branch === main : ['main', 'master'].includes(branch));
  if (!isDefault) return branch;
  const sha = headSha(root);
  return `${branch || 'HEAD'}@${sha ? sha.slice(0, 12) : 'none'}`;
}

/** state.review.reminded cleaned: a list of strings. */
export function reviewMemory(state) {
  const list = state?.review?.reminded;
  return Array.isArray(list) ? list.filter((k) => typeof k === 'string') : [];
}

/** The memory after adding `key`: the key moves to the end, the list keeps the newest REVIEW_REMINDED_MAX. */
export function rememberReview(list, key) {
  return [...list.filter((k) => k !== key), key].slice(-REVIEW_REMINDED_MAX);
}

/**
 * A review recorded by forge:review (state.review.done === true) bound to the current work: the memory with
 * this work's key added. null when no review is waiting to be bound.
 */
export function bindReview(root, state) {
  if (state?.review?.done !== true) return null;
  return rememberReview(reviewMemory(state), reviewKey(root, state));
}

/**
 * End-of-turn reminder over the files edited in this window (relative to root) together with what waited for
 * a plan (state.review.pending; dropped when it belongs to other work — another branch or task). Returns null
 * when state.review needs no change, otherwise { pending, reason?, remember? }: pending — the new
 * state.review.pending (null: drop it); reason and remember (the key to add to state.review.reminded) — when
 * it reminds. It stays quiet when review.remind is false, nothing calls for a review (reviewTrigger), a plan
 * is being executed (waitingForPlan: what it found waits in pending under this work's key), or this work is
 * already reminded or reviewed. git runs only when something waits or calls for a review.
 */
export function reviewReminder(root, profile, files, state) {
  if (profile?.review?.remind === false) return null;
  const stored = reviewPending(state);
  let key = null;
  const workKey = () => key ?? (key = reviewKey(root, state));
  const pending = stored && stored.key === workKey() ? stored : null;
  const window = Array.isArray(files) ? files : [];
  const all = pending ? [...new Set([...pending.files, ...window])] : window;
  const drop = stored ? { pending: null } : null;
  if (!all.length) return drop;
  const hit = reviewTrigger(all, profile, state?.tier);
  if (!hit) return drop;
  const done = waitingForPlan(root, state, pending);
  if (done !== null) return { pending: { files: hit.files.slice(0, REVIEW_PENDING_MAX), done, key: workKey() } };
  if (reviewMemory(state).includes(workKey())) return drop;
  return { pending: null, reason: t(MSG, hit.kind, { files: fitList(hit.files, 100) }), remember: workKey() };
}
