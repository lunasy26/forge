import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { forgePath } from './paths.mjs';

/**
 * Subagent log (.forge/log/agents.jsonl: .forge/log/ is already excluded from git by forge init). Two hook events are joined by agent id:
 * `dispatch` (PostToolUse of the Agent tool) and `stop` (SubagentStop, with metrics read
 * from the subagent transcript). Nothing here prints to the user; prompts are never stored.
 */
export const AGENTS_LOG_LIMIT = 1024 * 1024; // rotate at 1 MB
export const TRANSCRIPT_LIMIT = 20 * 1024 * 1024; // don't parse bigger transcripts

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

export function agentsLogPath(root) {
  return forgePath(root, 'log', 'agents.jsonl');
}

function rotatedPath(root) {
  return forgePath(root, 'log', 'agents.1.jsonl');
}

/** Dispatch record for an Agent/Task tool call, or null when the event is not a subagent launch. */
export function dispatchRecord(input, { mode = null, now = Date.now() } = {}) {
  if (!input || (input.tool_name !== 'Agent' && input.tool_name !== 'Task')) return null;
  const resp = input.tool_response || {};
  const id = resp.agentId || resp.agent_id;
  if (!id || typeof id !== 'string') return null;
  const ti = input.tool_input || {};
  return {
    e: 'dispatch',
    t: now,
    id,
    agent: ti.subagent_type || 'general-purpose',
    model: ti.model ?? null,
    effort: ti.effort ?? null,
    resolved: resp.resolvedModel ?? null,
    mode,
    bg: resp.isAsync === true,
    desc: String(ti.description || '').slice(0, 80),
  };
}

/** Metrics from a subagent transcript (JSONL). Never throws. */
export function transcriptMetrics(path, { limit = TRANSCRIPT_LIMIT } = {}) {
  let text;
  try {
    if (statSync(path).size > limit) return { big: true };
    text = readFileSync(path, 'utf8');
  } catch {
    return null;
  }
  let start = null;
  let end = null;
  let model = null;
  // one response is written as several lines with the same message id: keep the per-field maximum
  const usages = new Map();
  const tools = new Set();
  for (const raw of text.split('\n')) {
    if (!raw.trim()) continue;
    let rec;
    try {
      rec = JSON.parse(raw);
    } catch {
      continue;
    }
    if (!rec || typeof rec !== 'object') continue;
    const ts = typeof rec.timestamp === 'string' ? Date.parse(rec.timestamp) : NaN;
    if (Number.isFinite(ts)) {
      if (start === null || ts < start) start = ts;
      if (end === null || ts > end) end = ts;
    }
    if (rec.type !== 'assistant' || !rec.message || typeof rec.message !== 'object') continue;
    const msg = rec.message;
    // `<synthetic>` and the like mark messages forge-side or API errors, not a model that ran
    if (typeof msg.model === 'string' && !msg.model.startsWith('<')) model = msg.model;
    if (msg.id) {
      const u = msg.usage || {};
      const cur = usages.get(msg.id) || { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 };
      cur.input = Math.max(cur.input, Number(u.input_tokens) || 0);
      cur.cacheWrite = Math.max(cur.cacheWrite, Number(u.cache_creation_input_tokens) || 0);
      cur.cacheRead = Math.max(cur.cacheRead, Number(u.cache_read_input_tokens) || 0);
      cur.output = Math.max(cur.output, Number(u.output_tokens) || 0);
      usages.set(msg.id, cur);
    }
    if (Array.isArray(msg.content)) {
      for (const block of msg.content) {
        if (block && block.type === 'tool_use' && block.id) tools.add(block.id);
      }
    }
  }
  let input = 0;
  let cacheWrite = 0;
  let cacheRead = 0;
  let output = 0;
  for (const u of usages.values()) {
    input += u.input;
    cacheWrite += u.cacheWrite;
    cacheRead += u.cacheRead;
    output += u.output;
  }
  return {
    start,
    end,
    ms: start !== null && end !== null ? end - start : null,
    model,
    input,
    cache_write: cacheWrite,
    cache_read: cacheRead,
    output,
    tools: tools.size,
    turns: usages.size,
  };
}

/**
 * Stop record for SubagentStop, or null when there is nothing to record: no agent id, or neither an
 * agent type nor transcript metrics. SubagentStop also arrives that bare for runs that no Agent call
 * started; such a line would only add an anonymous run to `forge stats`.
 */
export function stopRecord(input, { now = Date.now(), limit } = {}) {
  if (!input || typeof input.agent_id !== 'string' || !input.agent_id) return null;
  const rec = { e: 'stop', t: now, id: input.agent_id, agent: input.agent_type || null };
  let metrics = null;
  if (typeof input.agent_transcript_path === 'string' && input.agent_transcript_path) {
    metrics = transcriptMetrics(input.agent_transcript_path, limit === undefined ? {} : { limit });
    if (metrics) Object.assign(rec, metrics);
  }
  return rec.agent || metrics ? rec : null;
}

/**
 * Move agents.jsonl to agents.1.jsonl (overwriting it) when it is at least `limit` bytes. The file is first
 * renamed to a private name and measured there: a parallel hook that saw the same big file may already have
 * rotated it and started a fresh one, and renaming that small file over agents.1.jsonl would lose the
 * history. A file that turns out small is put back. Never throws.
 */
export function rotateAgentsLog(root, { limit = AGENTS_LOG_LIMIT, now = Date.now() } = {}) {
  const path = agentsLogPath(root);
  recoverOrphans(dirname(path), path, now);
  const tmp = join(dirname(path), `agents.${process.pid}.${randomBytes(4).toString('hex')}.rot`);
  try {
    renameSync(path, tmp);
  } catch {
    return; // no log, or a parallel hook took it first
  }
  let big = false;
  try {
    big = statSync(tmp).size >= limit;
  } catch {
    return; // another hook recovered it already
  }
  if (big) {
    try {
      renameSync(tmp, rotatedPath(root));
      return;
    } catch {
      // e.g. agents.1.jsonl held open on Windows: put the log back, the next append retries
    }
  }
  restoreLog(tmp, path);
}

const ORPHAN_RE = /^agents\.\d+\.[0-9a-f]+\.rot$/;
const ORPHAN_AGE_MS = 60 * 1000;

/**
 * Put a moved-aside log back. Rename when the log doesn't exist yet: a write already in flight to
 * the moved file then survives. Otherwise append and delete. A failure leaves the file for
 * recoverOrphans; it never throws.
 */
function restoreLog(tmp, path) {
  try {
    if (!existsSync(path)) {
      renameSync(tmp, path);
      return;
    }
  } catch {
    // someone created the log meanwhile: append instead
  }
  try {
    appendFileSync(path, readFileSync(tmp));
    unlinkSync(tmp);
  } catch {
    // left for the next rotation
  }
}

/** Merge back .rot files left by a rotation that crashed or failed; skip fresh ones, still in use. */
function recoverOrphans(dir, path, now) {
  let names;
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of names) {
    if (!ORPHAN_RE.test(name)) continue;
    const file = join(dir, name);
    try {
      if (now - statSync(file).mtimeMs < ORPHAN_AGE_MS) continue;
    } catch {
      continue;
    }
    restoreLog(file, path);
  }
}

/** Append one JSON line; rotate once agents.jsonl is large. */
export function appendAgentRecord(root, rec, { limit = AGENTS_LOG_LIMIT } = {}) {
  const path = agentsLogPath(root);
  mkdirSync(dirname(path), { recursive: true });
  try {
    if (statSync(path).size >= limit) rotateAgentsLog(root, { limit });
  } catch {
    // no log yet
  }
  appendFileSync(path, JSON.stringify(rec) + '\n');
}

function readLines(path) {
  if (!existsSync(path)) return [];
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return [];
  }
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const rec = JSON.parse(line);
      if (rec && typeof rec === 'object' && typeof rec.id === 'string') out.push(rec);
    } catch {
      // skip a torn line
    }
  }
  return out;
}

/** A stop line with no agent and no metrics, as older versions wrote them: it tells nothing about a run. */
function bareStop(s) {
  return !s.agent && !s.big && !isNum(s.ms) && !isNum(s.input);
}

/**
 * Join dispatch and stop records by agent id into runs, oldest first. A foreground call (`bg: false`)
 * counts as finished without a stop line: its PostToolUse fires only after the subagent has returned,
 * and some foreground agents get no SubagentStop at all.
 */
export function readAgentRuns(root, { since = 0 } = {}) {
  const dispatches = new Map();
  const stops = new Map();
  for (const rec of [...readLines(rotatedPath(root)), ...readLines(agentsLogPath(root))]) {
    if (rec.e === 'dispatch') dispatches.set(rec.id, rec);
    else if (rec.e === 'stop') stops.set(rec.id, rec);
  }
  const runs = [];
  for (const id of new Set([...dispatches.keys(), ...stops.keys()])) {
    const d = dispatches.get(id);
    const s = stops.get(id);
    if (!d && bareStop(s)) continue;
    const t = d?.t ?? s?.t;
    if (typeof t !== 'number' || t < since) continue;
    runs.push({
      id,
      dispatched: !!d,
      agent: s?.agent || d?.agent || null,
      model: d?.model ?? null,
      effort: d?.effort ?? null,
      mode: d?.mode ?? null,
      resolved: d?.resolved ?? null,
      bg: d?.bg === true,
      desc: d ? (d.desc ?? null) : null,
      t,
      done: !!s || d?.bg === false,
      ms: s?.ms ?? null,
      input: s?.input ?? null,
      cache_write: s?.cache_write ?? null,
      cache_read: s?.cache_read ?? null,
      output: s?.output ?? null,
      tools: s?.tools ?? null,
      turns: s?.turns ?? null,
      big: s?.big === true,
    });
  }
  return runs.sort((a, b) => a.t - b.t);
}

/** 'forge:scout' -> 'scout'; other names are unchanged. */
export function agentName(name) {
  return typeof name === 'string' && name.startsWith('forge:') ? name.slice('forge:'.length) : name;
}

/**
 * Which routing role a run most likely played: the agent plus the model/effort it was called with,
 * matched against the effective table row of the run's mode. A run without a dispatch record
 * (`dispatched === false`: the Agent call failed or was interrupted, or the record is gone) is
 * 'unknown': its model is not known, so it cannot be called unrouted. No model on a dispatched run
 * means the call skipped `forge route`. No effort alone does not: the Agent tool offers no effort parameter to some main
 * models (seen live with haiku), so such a call is matched by model only.
 */
export function inferRole(routing, table, run) {
  const name = agentName(run.agent);
  if (!name) return 'unknown'; // never match a role that has no agent (null === null)
  const candidates = Object.keys(routing.roles).filter((r) => routing.roles[r].agent === name);
  if (!candidates.length) return name;
  if (run.dispatched === false) return 'unknown';
  if (!run.model) return 'unrouted';
  const row = table[run.mode || 'normal'] || {};
  const matches = (r) => (run.effort ? row[r] === `${run.model}/${run.effort}` : String(row[r] || '').split('/')[0] === run.model);
  const hits = candidates.filter(matches);
  return hits.length ? hits.join('|') : 'off-table';
}

/** Nearest-rank percentile of an ascending array. */
function percentile(sorted, p) {
  if (!sorted.length) return null;
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)];
}

function average(values) {
  return values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : null;
}

/** Per-role statistics, busiest role first. */
export function summarizeRuns(routing, table, runs) {
  const groups = new Map();
  for (const run of runs) {
    const role = inferRole(routing, table, run);
    if (!groups.has(role)) groups.set(role, []);
    groups.get(role).push(run);
  }
  const rows = [];
  for (const [role, list] of groups) {
    const done = list.filter((r) => r.done);
    const ms = done.map((r) => r.ms).filter(isNum).sort((a, b) => a - b);
    const input = done
      .filter((r) => isNum(r.input))
      .map((r) => r.input + (r.cache_write || 0) + (r.cache_read || 0));
    rows.push({
      role,
      runs: list.length,
      done: done.length,
      ms_median: percentile(ms, 0.5),
      ms_p90: percentile(ms, 0.9),
      input_avg: average(input),
      output_avg: average(done.map((r) => r.output).filter(isNum)),
      tools_avg: average(done.map((r) => r.tools).filter(isNum)),
      big: list.filter((r) => r.big).length,
      no_metrics: done.filter((r) => !r.big && !isNum(r.ms) && !isNum(r.input)).length,
    });
  }
  return rows.sort((a, b) => b.runs - a.runs || (a.role < b.role ? -1 : a.role > b.role ? 1 : 0));
}
