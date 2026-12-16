// Stop: if code changed since the last verification, verify before letting the turn end;
// then, once per window of edits, remind to re-check the agent files if commands or structure changed,
// to fill [Unreleased] of the changelog if code changed while it is empty, (tdd: required) to add a test
// if code changed while no test did, and to run forge:review when risky paths (or code at tier 3) changed
// without a recorded review — one block for all of them.
import { verifyAndRecord } from '../lib/cli.mjs';
import { docsReminder } from '../lib/docs.mjs';
import { editsSize, filesSince, maybeRotate } from '../lib/edits.mjs';
import { STOP_MSG as MSG } from '../lib/hook-messages.mjs';
import { t, transcriptLang } from '../lib/i18n.mjs';
import { initLang } from '../lib/lang.mjs';
import { loadProfile } from '../lib/profile.mjs';
import { releaseMemory, releaseReminder, rememberRelease } from '../lib/release.mjs';
import { bindReview, rememberReview, reviewMemory, reviewReminder } from '../lib/review.mjs';
import { loadState, updateState } from '../lib/state.mjs';
import { tddReminder } from '../lib/tdd.mjs';
import { logError, runHook } from '../lib/util.mjs';
import { failureReport, shellMissingNotice } from '../lib/verify.mjs';

/** After this many consecutive failures the hook stops blocking and tells the user instead. */
export const GIVE_UP_AFTER = 3;

/**
 * Verification on Stop: null, { systemMessage }, { decision: 'block', reason } or, when it gives up after
 * GIVE_UP_AFTER failures, { systemMessage, gaveUp: true } (the marker is internal and never printed).
 */
function verifyOnStop(input, root, profile) {
  const state = loadState(root);
  const size = editsSize(root);
  const offset = state.verify?.edits_offset ?? 0;
  const hasNewEdits = size > offset || (offset > size && size > 0);

  if (!hasNewEdits) {
    // Nothing new to check. If the last check failed and the user hasn't been told, tell them once.
    if (state.verify && state.verify.ok === false && !state.verify.notified) {
      updateState(root, (s) => {
        s.verify.notified = true;
      });
      return { systemMessage: t(MSG, 'lastFailed', { summary: state.verify.summary }) };
    }
    return null;
  }

  const { result, streak } = verifyAndRecord(root, profile, { fast: profile.verify.on_stop === 'fast' });
  if (result.ok) return null;
  // No shell (Windows without Git Bash): nothing the model can fix — no block, no debugger, no streak; tell the user once.
  if (result.shellMissing) {
    const notice = shellMissingNotice(root);
    return notice ? { systemMessage: notice } : null;
  }

  if (input.stop_hook_active && streak >= GIVE_UP_AFTER) {
    updateState(root, (s) => {
      s.verify.notified = true;
    });
    return {
      gaveUp: true,
      systemMessage: t(MSG, 'gaveUp', { streak, step: result.failed.step }),
    };
  }

  const escalate = streak >= 2 ? t(MSG, 'escalate', { streak }) : '';
  return {
    decision: 'block',
    reason: t(MSG, 'blocked', { report: failureReport(result), escalate }),
  };
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * The agent-docs part over the shared window: the reason or null; docs memory lives in state.docs.reminded
 * (see docsReminder) and is saved even when nothing is reminded (forgotten entries).
 */
function docsPart(root, profile, files, memory) {
  const { reason, reminded } = docsReminder(root, profile, files, memory);
  const keep = Object.keys(reminded.scripts).length || reminded.dirs.length ? reminded : undefined;
  if (JSON.stringify(keep) !== JSON.stringify(memory)) {
    updateState(root, (s) => {
      if (!isObject(s.docs)) s.docs = {};
      if (keep) s.docs.reminded = keep;
      else delete s.docs.reminded;
    });
  }
  return reason;
}

/** The release part over the shared window: the reason or null; the fired key goes to state.release.reminded. */
function releasePart(root, profile, files, state) {
  const hit = releaseReminder(root, profile, files, state);
  if (!hit) return null;
  updateState(root, (s) => {
    s.release = { ...(isObject(s.release) ? s.release : {}), reminded: rememberRelease(releaseMemory(s), hit.remember) };
  });
  return hit.reason;
}

/**
 * The review part over the shared window: the reason or null. Runs even when the window is empty, since files
 * that waited for a plan (state.review.pending) may be due; the fired key goes to state.review.reminded.
 */
function reviewPart(root, profile, files) {
  const res = reviewReminder(root, profile, files, loadState(root));
  if (!res) return null;
  updateState(root, (s) => {
    const review = isObject(s.review) ? { ...s.review } : {};
    if (res.pending) review.pending = res.pending;
    else delete review.pending;
    if (res.remember) review.reminded = rememberReview(reviewMemory(s), res.remember);
    s.review = review;
  });
  return res.reason || null;
}

/**
 * A review recorded by forge:review (state.review.done) is bound to the current work whatever the reminder
 * switches say: a flag left while the reminder was off must not cover other work once it is on again. What
 * waited for a plan belongs to the reviewed work, and with the reminder off nothing waits.
 */
function settleReview(root, enabled) {
  const state = loadState(root);
  const bound = bindReview(root, state);
  if (!bound && (enabled || !isObject(state.review) || state.review.pending === undefined)) return;
  updateState(root, (s) => {
    const { done, pending, ...rest } = isObject(s.review) ? s.review : {};
    s.review = bound ? { ...rest, reminded: bound } : rest;
  });
}

/**
 * Reminders over one shared window of edits: the edits since state.docs.offset (the one window cursor, kept
 * under its historical key so verifyAndRecord rotates it too). The cursor always moves to the end of the log.
 * No cursor yet (first stop after an update) → only set it. A cursor past the end (log truncated) or negative
 * → read from 0. The agent-docs, release, tdd and review reminders read the same files; each one's error is
 * logged and does not cost the others. The tdd reminder keeps no memory: the cursor has already moved past
 * these files, so it fires at most once per window. Returns the joined reason or null.
 */
function remindersOnStop(root, profile, { docs, release, tdd, review }) {
  const state = loadState(root);
  const size = editsSize(root);
  const prev = isObject(state.docs) ? state.docs : {};
  const offset = prev.offset;
  const files = Number.isInteger(offset) ? filesSince(root, offset < 0 || offset > size ? 0 : offset) : [];
  const next = updateState(root, (s) => {
    s.docs = { ...(isObject(s.docs) ? s.docs : {}), offset: size };
  });
  if (maybeRotate(root, [next.verify?.edits_offset, next.lint_offset, next.docs.offset])) {
    updateState(root, (s) => {
      if (s.verify) s.verify.edits_offset = 0;
      s.lint_offset = 0;
      s.docs.offset = 0;
    });
  }
  let reviewReason = null;
  if (review) {
    try {
      reviewReason = reviewPart(root, profile, files);
    } catch (err) {
      logError(root, 'stop:review', err);
    }
  }
  if (!files.length) return reviewReason;
  const reasons = [];
  if (docs) {
    try {
      reasons.push(docsPart(root, profile, files, prev.reminded));
    } catch (err) {
      logError(root, 'stop:docs', err);
    }
  }
  if (release) {
    try {
      reasons.push(releasePart(root, profile, files, state));
    } catch (err) {
      logError(root, 'stop:release', err);
    }
  }
  if (tdd) {
    try {
      reasons.push(tddReminder(root, profile, files));
    } catch (err) {
      logError(root, 'stop:tdd', err);
    }
  }
  reasons.push(reviewReason);
  return reasons.filter(Boolean).join('\n\n') || null;
}

/** All reminders are off: drop the window cursor so a stale one never holds the log's rotation. */
function dropWindowCursor(root) {
  const state = loadState(root);
  const next = state.docs === undefined ? state : updateState(root, (s) => {
    delete s.docs;
  });
  if (maybeRotate(root, [next.verify?.edits_offset, next.lint_offset])) {
    updateState(root, (s) => {
      if (s.verify) s.verify.edits_offset = 0;
      s.lint_offset = 0;
    });
  }
}

/** Remember the language of the user's latest detectable message for the CLI (state.lang). Cheap; never throws. */
function rememberLang(root, input) {
  try {
    const detected = transcriptLang(input.transcript_path);
    if (detected && detected !== loadState(root).lang) {
      updateState(root, (s) => {
        s.lang = detected;
      });
    }
  } catch (err) {
    logError(root, 'stop:lang', err);
  }
}

runHook('stop', async (input, root) => {
  initLang(root, input);
  const { exists, profile } = loadProfile(root);
  if (!exists) return null;
  rememberLang(root, input);

  // Subagents or workflows still running may keep editing: verify when they are done.
  const busy = (input.background_tasks || []).some(
    (task) => ['subagent', 'workflow'].includes(task.type) && !['completed', 'failed', 'killed', 'stopped'].includes(task.status),
  );
  if (busy) return null;

  let verified = null;
  if (profile.verify.on_stop !== 'off' && profile.verify.steps.length) {
    verified = verifyOnStop(input, root, profile);
    if (verified?.decision === 'block') return verified; // a failing check wins; the window cursor stays
    // Giving up must release the session: no reminder block now, the cursor stays for a later passing check.
    if (verified?.gaveUp) return { systemMessage: verified.systemMessage };
  }

  // Reminders must never cost the verify result: an error is logged and the turn ends as verify decided.
  try {
    settleReview(root, profile.review.remind !== false);
  } catch (err) {
    logError(root, 'stop:review-bind', err);
  }
  const on = {
    docs: profile.docs.remind !== false,
    release: Boolean(profile.release) && profile.release.remind !== false,
    tdd: profile.tdd === 'required',
    review: profile.review.remind !== false,
  };
  let reason = null;
  try {
    if (on.docs || on.release || on.tdd || on.review) reason = remindersOnStop(root, profile, on);
    else dropWindowCursor(root);
  } catch (err) {
    logError(root, 'stop:reminders', err);
  }
  if (!reason) return verified;
  return { ...verified, decision: 'block', reason };
});
