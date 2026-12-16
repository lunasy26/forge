// Stop reminder for risky work: files under risky_paths (or code in a tier 3 task) changed in this window of
// edits, and no review is recorded for this work. forge:review records one with `review.done true`; the Stop
// hook binds that flag to the current work's key (bindReview), so an old review never silences later work.
import { fitList } from './docs.mjs';
import { currentBranch, defaultBranch, headSha } from './git.mjs';
import { matchList } from './glob.mjs';
import { REVIEW_MSG as MSG } from './hook-messages.mjs';
import { t } from './i18n.mjs';
import { planProgress } from './plan.mjs';
import { NON_CODE_PATHS } from './tdd.mjs';

/** How many work keys state.review.reminded keeps (the most recent ones). */
export const REVIEW_REMINDED_MAX = 20;

/** forge's own files never call for a review, whatever risky_paths says. */
const FORGE_FILES = ['.forge/**'];

/**
 * What in the window calls for a review: { kind: 'risky', files } — files under profile.risky_paths, matched
 * regardless of letter case like protected_files; otherwise, at tier 3, { kind: 'tier', files } — code files
 * (outside NON_CODE_PATHS, so the spec and plan of forge:plan do not count). null when nothing does.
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

/** A plan is being executed: stage is execute and the plan (state.artifacts.plan) still has unchecked tasks. */
export function executing(root, state) {
  if (state?.stage !== 'execute') return false;
  const progress = planProgress(root, state.artifacts?.plan);
  return Boolean(progress && progress.done < progress.total);
}

/**
 * Key of the current work: the branch name; on the default branch (origin/HEAD, or main/master when origin is
 * unknown), a detached HEAD or outside git — `<branch|HEAD>@<HEAD's first 12 hex|none>`, so once per commit
 * there. An active task (state.task.slug) adds `#<slug>`. Up to three short git calls.
 */
export function reviewKey(root, state) {
  const branch = currentBranch(root);
  const main = defaultBranch(root);
  const isDefault = !branch || (main ? branch === main : ['main', 'master'].includes(branch));
  let key = branch;
  if (isDefault) {
    const sha = headSha(root);
    key = `${branch || 'HEAD'}@${sha ? sha.slice(0, 12) : 'none'}`;
  }
  const slug = state?.task?.slug;
  return typeof slug === 'string' && slug ? `${key}#${slug}` : key;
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
 * End-of-turn reminder over the files edited in this window (relative to root). Returns { reason, remember }
 * (remember — the key to add to state.review.reminded) or null: review.remind false, nothing calls for a
 * review (reviewTrigger), a plan still being executed (no memory then: the reminder waits for its end), or
 * this work already reminded or reviewed. git runs only when everything else says to remind.
 */
export function reviewReminder(root, profile, files, state) {
  if (profile?.review?.remind === false || !Array.isArray(files) || !files.length) return null;
  const hit = reviewTrigger(files, profile, state?.tier);
  if (!hit || executing(root, state)) return null;
  const key = reviewKey(root, state);
  if (reviewMemory(state).includes(key)) return null;
  return { reason: t(MSG, hit.kind, { files: fitList(hit.files, 100) }), remember: key };
}
