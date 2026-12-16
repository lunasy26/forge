import { defineCatalog } from './i18n.mjs';

// Catalogs of the hooks that run through runHook (session-start, post-batch, stop). They live in lib/ so the
// catalog parity test, which loads every lib module, covers them. The fail-closed guard hooks keep their
// BROKEN text inline on purpose: it must render when lib/ itself fails to load.

/** SessionStart context lines. */
export const SESSION_START_MSG = defineCatalog({
  en: {
    noProfile: 'forge: no profile in this project: git and secret guards work by default, no auto-checks. Set up: /forge:init.',
    noSteps: 'not set',
    summary: 'forge: mode {mode}, tier T{tier}. Verify: {steps} (on stop: {onStop}). Model and effort for a subagent: forge route <role>.',
    inherited: 'Profile from the main checkout {path}: this worktree has none; state and plans are its own.',
    plan: ', plan {plan}',
    task: 'Active task: {slug}, stage {stage}{plan}.',
    resume: 'Where to pick up: {parts}.',
    nextTask: 'next task {id} "{title}" ({done}/{total} done)',
    nextTaskId: 'next task {id} ({done}/{total} done)',
    allDone: 'all {total} plan tasks are checked',
    hintSpec: 'continue with forge:plan',
    hintPlan: "show the plan to the user and, after their go-ahead, continue with forge:execute",
    hintExecute: 'continue with forge:execute',
    hintReview: 'continue with forge:review',
    hintFinish: 'continue with forge:finish',
    lastFailed: 'Last check failed: {summary}.',
    profileErrors: 'The profile has errors ({count}): forge doctor.',
    routingIgnored: 'Routing overrides from the profile were ignored ({count}): forge doctor.',
    noAgents: 'forge: no AGENTS.md: /forge:docs can create one.',
    noImport: 'forge: CLAUDE.md does not import AGENTS.md: forge docs.',
    superpowers: 'Superpowers is enabled: it conflicts with forge, disable it.',
  },
  ru: {
    noProfile: 'forge: в проекте нет профиля — охрана git и секретов работает по умолчанию, автопроверок нет. Настроить: /forge:init.',
    noSteps: 'не задана',
    summary: 'forge: режим {mode}, уровень T{tier}. Проверка: {steps} (при завершении: {onStop}). Модель и effort для субагента: forge route <role>.',
    inherited: 'Профиль из основного checkout {path}: в этом worktree своего нет, state и планы — свои.',
    plan: ', план {plan}',
    task: 'Активная задача: {slug}, стадия {stage}{plan}.',
    resume: 'Где продолжить: {parts}.',
    nextTask: 'следующая задача {id} «{title}» (выполнено {done}/{total})',
    nextTaskId: 'следующая задача {id} (выполнено {done}/{total})',
    allDone: 'все задачи плана отмечены ({total})',
    hintSpec: 'продолжай скиллом forge:plan',
    hintPlan: 'покажи план пользователю и после согласия продолжай скиллом forge:execute',
    hintExecute: 'продолжай скиллом forge:execute',
    hintReview: 'продолжай скиллом forge:review',
    hintFinish: 'продолжай скиллом forge:finish',
    lastFailed: 'Последняя проверка не прошла: {summary}.',
    profileErrors: 'В профиле ошибки ({count}) — forge doctor.',
    routingIgnored: 'Переопределения routing из профиля проигнорированы ({count}) — forge doctor.',
    noAgents: 'forge: нет AGENTS.md — /forge:docs поможет завести.',
    noImport: 'forge: CLAUDE.md не подключает AGENTS.md — forge docs.',
    superpowers: 'Включён Superpowers: он конфликтует с forge — отключи его.',
  },
});

/** PostToolBatch: lint and format failures. */
export const POST_BATCH_MSG = defineCatalog({
  en: { lint: 'forge: after your edits {report}\n\nFix this before the next steps.' },
  ru: { lint: 'forge: после правок {report}\n\nИсправь это до следующих шагов.' },
});

/** Stop: verification before the turn ends. */
export const STOP_MSG = defineCatalog({
  en: {
    lastFailed: 'forge: the last check failed ({summary}).',
    gaveUp: 'forge: the check has failed {streak} times in a row, so auto-verify is letting the session go. Step: {step}. Run forge verify to see the error.',
    escalate: "\n\nThis is failure #{streak} in a row. Don't patch blindly: hand the task to the debugger role (forge route debugger) together with this log.",
    blocked: "forge: the check before finishing failed.\n{report}\n\nFix it and finish again. If it cannot be fixed, tell the user honestly that the check fails.{escalate}",
  },
  ru: {
    lastFailed: 'forge: последняя проверка не прошла ({summary}).',
    gaveUp: 'forge: проверка падает {streak} раз(а) подряд, автопроверка отпустила сессию. Шаг: {step}. Запусти forge verify, чтобы увидеть ошибку.',
    escalate: '\n\nЭто {streak}-е падение подряд. Не латай вслепую: передай задачу роли debugger (forge route debugger) вместе с этим логом.',
    blocked: 'forge: проверка перед завершением не прошла.\n{report}\n\nИсправь и заверши работу снова. Если исправить нельзя — честно сообщи пользователю, что проверка падает.{escalate}',
  },
});

/** Stop: the tdd reminder (lib/tdd.mjs) — source changed in the window, tests did not, tdd is "required". */
export const TDD_MSG = defineCatalog({
  en: {
    reminder:
      'forge: code changed in this task ({files}), but no test did, and the profile has tdd: required. Add or update a test that covers the change and run it, or tell the user why this change needs no test.',
    more: '{list} and {rest} more',
  },
  ru: {
    reminder:
      'forge: в этой задаче менялся код ({files}), а тесты — нет, хотя в профиле tdd: required. Добавь или обнови тест, который покрывает изменение, и запусти его — или объясни пользователю, почему этому изменению тест не нужен.',
    more: '{list} и ещё {rest}',
  },
});

/** Stop: the review reminder (lib/review.mjs) — risky paths, or code in a tier 3 task, changed without a recorded review. */
export const REVIEW_MSG = defineCatalog({
  en: {
    risky:
      'forge: this work changed risky paths ({files} — risky_paths in the profile), and no review is recorded for it. Run /forge:review: for risky paths it adds the security pass. Or tell the user why this change needs no review.',
    tier:
      'forge: this is tier 3 (risky) work, code changed ({files}), and no review is recorded for it. Run /forge:review: at tier 3 it adds the security pass. Or tell the user why this change needs no review.',
  },
  ru: {
    risky:
      'forge: в этой работе менялись рискованные пути ({files} — risky_paths в профиле), а ревью по ней не записано. Запусти /forge:review: для рискованных путей он добавляет проход по безопасности. Или объясни пользователю, почему этому изменению ревью не нужно.',
    tier:
      'forge: это работа уровня T3 (рискованная), менялся код ({files}), а ревью по ней не записано. Запусти /forge:review: на T3 он добавляет проход по безопасности. Или объясни пользователю, почему этому изменению ревью не нужно.',
  },
});

/** Shared by PostToolBatch and Stop: profile commands were skipped because there is no shell (Windows without Git Bash). */
export const SHELL_MISSING_MSG = defineCatalog({
  en: { notice: 'forge: format, lint and the final check are skipped, there is nothing to run them with. {message}' },
  ru: { notice: 'forge: форматирование, линтер и итоговая проверка пропущены — нечем запускать команды. {message}' },
});
