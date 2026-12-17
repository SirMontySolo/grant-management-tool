/* ---------------------------------------------------------------------------
   The task runner.

   Tasks advance one step per tick so that a watcher sees work happening rather
   than a spinner followed by a result. Everything a step produces is a record:
   a step note, a proposal, or a question.

   The safety property that matters: a PROPOSAL does nothing until someone
   approves it, and even an agent set to apply its own changes is refused on
   the tables where a mistake is expensive — payments, grant stages, diligence,
   agreements and matched employee gifts always stop for a person.
   --------------------------------------------------------------------------- */

import { all, one, insert, update, now } from '../db.js';
import { log } from './audit.js';
import { agentByKey, playbookFor, countLabel } from './agents.js';
import { todayISO } from './dates.js';

/* Tables an agent may never write without a human decision, whatever its
   autonomy setting: money, lifecycle, the compliance record, the paper — and
   a matched gift, which is company money going out of the same account as a
   grant, decided on a colleague's own contribution. */
export const PROTECTED = new Set(['payments', 'grants', 'diligence_checks', 'agreements', 'employee_gifts']);

/* Tables an agent may touch at all. Anything else is rejected outright rather
   than trusted, so a bad playbook cannot reach the audit log or the schema. */
const WRITABLE = new Set([
  'payments', 'grants', 'diligence_checks', 'agreements', 'employee_gifts',
  'communications', 'tasks', 'deliverables', 'conditions', 'outreach_drafts',
]);

/* These two lists do different jobs and it is worth being clear which. If a
   table is missing from WRITABLE, no agent can touch it at all, approved or
   not. If it is in PROTECTED, an agent may propose a change to it and a
   person may approve that proposal — what it may never do is apply the
   change by itself. Every PROTECTED table must therefore also be WRITABLE,
   or its proposals would be unapprovable: the agent would have written a
   change nobody, including a human, could accept. */
for (const t of PROTECTED) {
  if (!WRITABLE.has(t)) throw new Error(`${t} is protected but not writable: its proposals could never be approved.`);
}

const seqFor = (taskId) =>
  (one('SELECT COALESCE(MAX(seq), 0) AS n FROM agent_task_events WHERE task_id = ?', taskId)?.n ?? 0) + 1;

function addEvent(taskId, e) {
  const at = now();
  insert('agent_task_events', {
    task_id: taskId, seq: seqFor(taskId), at,
    kind: e.kind, role: e.role ?? 'agent', body: e.body,
    detail: e.detail ?? null, status: e.status ?? null,
    step_key: e.stepKey ?? null, step_args: e.stepArgs ? JSON.stringify(e.stepArgs) : null,
    action: e.action ? JSON.stringify(e.action) : null,
    grant_id: e.grantId ?? null, org_id: e.orgId ?? null,
  });
  update('agent_tasks', taskId, { last_event_at: at });
  return one('SELECT * FROM agent_task_events WHERE task_id = ? ORDER BY id DESC LIMIT 1', taskId);
}

/* ----------------------------------------------------------- notifications */

const settings = () =>
  one('SELECT * FROM notification_settings WHERE id = 1')
  ?? { slack_enabled: 1, slack_channel: '#grants-ops', email_enabled: 1, email_to: '', sms_enabled: 0, sms_to: '' };

const EVENT_WORDS = {
  started: 'started',
  needs_input: 'needs you',
  needs_review: 'has changes to review',
  finished: 'finished',
  failed: 'failed',
};

export function notify(task, event, { subject, body }) {
  const wanted = String(task.notify_on || '').split(',').map((s) => s.trim());
  if (!wanted.includes(event)) return;
  const s = settings();
  const channels = [
    ['slack', task.notify_slack, task.slack_channel || s.slack_channel],
    ['email', task.notify_email, task.email_to || s.email_to],
    ['sms', task.notify_sms, task.sms_to || s.sms_to],
  ];
  for (const [channel, on, target] of channels) {
    if (!on || !target) continue;
    insert('agent_notifications', {
      task_id: task.id, at: now(), channel, target, event,
      subject, body, status: 'simulated',
    });
  }
}

const notifySummary = (task, event, extra = '') => notify(task, event, {
  subject: `${task.task_number} ${EVENT_WORDS[event] ?? event}: ${task.title}`,
  body: extra || `${task.title}${extra ? ` — ${extra}` : ''}`,
});

/* ------------------------------------------------------------- lifecycle --- */

export function startTask(taskId) {
  const task = one('SELECT * FROM agent_tasks WHERE id = ?', taskId);
  if (!task) return null;
  const book = playbookFor(task.agent_key);
  if (!book) {
    update('agent_tasks', taskId, { status: 'failed', finished_at: now(), result_summary: `No playbook for ${task.agent_key}.` });
    return one('SELECT * FROM agent_tasks WHERE id = ?', taskId);
  }

  let steps = [];
  try {
    steps = book.plan(task);
  } catch (err) {
    addEvent(taskId, { kind: 'error', role: 'system', body: `Could not plan the run: ${err.message}` });
    update('agent_tasks', taskId, { status: 'failed', finished_at: now(), result_summary: err.message });
    return one('SELECT * FROM agent_tasks WHERE id = ?', taskId);
  }

  update('agent_tasks', taskId, { status: 'running', started_at: now(), finished_at: null, result_summary: null });
  const agent = agentByKey(task.agent_key);
  addEvent(taskId, {
    kind: 'message', role: 'system',
    body: `${agent?.name ?? task.agent_key} picked this up. ${steps.length} step${steps.length === 1 ? '' : 's'} planned.`,
    detail: task.instruction ? `Instruction from ${task.created_by}: ${task.instruction}` : null,
  });
  for (const st of steps) {
    addEvent(taskId, { kind: 'step', body: st.label, status: 'pending', stepKey: st.key, stepArgs: st.args ?? {} });
  }
  if (!steps.length) {
    finish(one('SELECT * FROM agent_tasks WHERE id = ?', taskId), 'Nothing in scope needed work.');
  } else {
    notifySummary(one('SELECT * FROM agent_tasks WHERE id = ?', taskId), 'started');
  }
  return one('SELECT * FROM agent_tasks WHERE id = ?', taskId);
}

function finish(task, summary) {
  const pending = one("SELECT COUNT(*) AS n FROM agent_task_events WHERE task_id = ? AND kind = 'proposal' AND status = 'pending'", task.id)?.n ?? 0;
  const asked = one("SELECT COUNT(*) AS n FROM agent_task_events WHERE task_id = ? AND kind = 'question' AND status = 'open'", task.id)?.n ?? 0;
  const broke = one("SELECT COUNT(*) AS n FROM agent_task_events WHERE task_id = ? AND kind = 'step' AND status = 'fail'", task.id)?.n ?? 0;
  // A question outranks a proposal: an answer may change what the agent
  // proposes, so it is the thing to put in front of a person first. A step
  // that could not run is a finding, not a broken task — unless every step
  // failed and there is nothing to show for the run.
  const status = asked ? 'needs_input' : pending ? 'needs_review' : broke ? 'failed' : 'succeeded';
  const parts = [
    asked && `${asked} question${asked === 1 ? '' : 's'} for you`,
    pending && `${pending} change${pending === 1 ? '' : 's'} proposed`,
  ].filter(Boolean);
  const text = summary ?? (parts.length
    ? `${parts.join(', ')}, waiting on you.`
    : broke ? `${broke} step${broke === 1 ? '' : 's'} could not run. Nothing was changed.` : 'Finished. Nothing needed changing.');
  update('agent_tasks', task.id, { status, finished_at: now(), result_summary: text });
  addEvent(task.id, { kind: 'result', role: 'agent', body: text, status });
  const fresh = one('SELECT * FROM agent_tasks WHERE id = ?', task.id);
  notifySummary(fresh, asked ? 'needs_input' : pending ? 'needs_review' : broke ? 'failed' : 'finished', text);
  if (fresh.parent_task_id) scheduleNext(one('SELECT * FROM agent_tasks WHERE id = ?', fresh.parent_task_id));
  return fresh;
}

/* ------------------------------------------------------------------ tick --- */

export function tickOnce() {
  let worked = 0;

  // Anything queued starts on the next tick, so creating a task is all the
  // caller has to do.
  for (const q of all("SELECT * FROM agent_tasks WHERE status = 'queued' ORDER BY id LIMIT 4")) {
    startTask(q.id);
    worked += 1;
  }

  // Scheduled parents that are due fire a child run.
  for (const parent of all("SELECT * FROM agent_tasks WHERE status = 'scheduled' AND next_run_at IS NOT NULL AND next_run_at <= ?", now())) {
    fireScheduled(parent);
    worked += 1;
  }

  for (const task of all("SELECT * FROM agent_tasks WHERE status = 'running' ORDER BY id")) {
    const step = one("SELECT * FROM agent_task_events WHERE task_id = ? AND kind = 'step' AND status = 'pending' ORDER BY seq LIMIT 1", task.id);
    if (!step) { finish(task); worked += 1; continue; }

    const book = playbookFor(task.agent_key);
    let out;
    try {
      out = book.execute(task, { key: step.step_key, args: JSON.parse(step.step_args || '{}') });
    } catch (err) {
      update('agent_task_events', step.id, { status: 'fail', detail: err.message });
      addEvent(task.id, { kind: 'error', role: 'system', body: `Step failed: ${err.message}` });
      worked += 1;
      continue;
    }

    update('agent_task_events', step.id, {
      status: out.status ?? 'ok',
      body: out.note ?? step.body,
      detail: out.detail ?? null,
      at: now(),
    });

    if (out.proposal) {
      const p = out.proposal;
      const applied = maybeAutoApply(task, p);
      addEvent(task.id, {
        kind: 'proposal', role: 'agent', body: p.body, detail: p.detail,
        status: applied ? 'approved' : 'pending', action: p.action,
        grantId: p.grantId, orgId: p.orgId,
      });
      if (applied) {
        const ev = one("SELECT * FROM agent_task_events WHERE task_id = ? AND kind = 'proposal' ORDER BY id DESC LIMIT 1", task.id);
        update('agent_task_events', ev.id, { decided_by: `${task.agent_key} (auto)`, decided_at: now() });
      }
    }

    // A question is about one item in scope, so the run carries on with the
    // rest and the task lands in needs_input at the end. Stopping dead on the
    // first awkward grantee would waste the other nine.
    if (out.question) {
      addEvent(task.id, { kind: 'question', role: 'agent', body: out.question.body, detail: out.question.detail, status: 'open', orgId: out.question.orgId, grantId: out.question.grantId });
      notifySummary(one('SELECT * FROM agent_tasks WHERE id = ?', task.id), 'needs_input', out.question.body);
    }
    worked += 1;
  }
  return worked;
}

/* Autonomy. 'auto' applies the agent's own proposals, but never on a protected
   table — a wrong payment date applied without a person is exactly the failure
   this whole system exists to prevent. */
function maybeAutoApply(task, proposal) {
  if (task.autonomy !== 'auto') return false;
  const ops = proposal.action?.ops ?? [];
  if (ops.some((o) => PROTECTED.has(o.table))) return false;
  applyOps(ops, { actor: `${agentByKey(task.agent_key)?.name ?? task.agent_key} (automatic)`, task, summary: proposal.action.summary, grantId: proposal.grantId });
  update('agent_tasks', task.id, { changes_applied: (task.changes_applied ?? 0) + 1 });
  return true;
}

/* ------------------------------------------------------- applying changes --- */

function resolve(data, actor) {
  const out = {};
  for (const [k, v] of Object.entries(data)) {
    out[k] = v === '@now' ? now() : v === '@today' ? todayISO() : v === '@actor' ? actor : v;
  }
  return out;
}

export function applyOps(ops, { actor, task, summary, grantId = null }) {
  for (const op of ops) {
    if (!WRITABLE.has(op.table)) throw new Error(`An agent may not write to ${op.table}.`);
    const data = resolve(op.data ?? {}, actor);
    if (op.op === 'insert') insert(op.table, data);
    else if (op.op === 'update') update(op.table, op.id, data);
    else throw new Error(`Unknown operation ${op.op}.`);
  }
  log({
    actor,
    entityType: 'agent_task',
    entityId: task.id,
    grantId,
    action: 'agent_change_applied',
    summary: `${summary} — proposed by ${agentByKey(task.agent_key)?.name ?? task.agent_key} on ${task.task_number}`,
    detail: { task: task.task_number, agent: task.agent_key, ops },
  });
}

export function decideProposal(eventId, { approve, actor, note }) {
  const ev = one("SELECT * FROM agent_task_events WHERE id = ? AND kind = 'proposal'", eventId);
  if (!ev) return { error: 'not found' };
  if (ev.status !== 'pending') return { error: `This change was already ${ev.status}.` };
  const task = one('SELECT * FROM agent_tasks WHERE id = ?', ev.task_id);

  if (approve) {
    const action = JSON.parse(ev.action || '{}');
    applyOps(action.ops ?? [], { actor, task, summary: action.summary, grantId: ev.grant_id });
    update('agent_task_events', eventId, { status: 'approved', decided_by: actor, decided_at: now(), decision_note: note ?? null });
    update('agent_tasks', task.id, { changes_applied: (task.changes_applied ?? 0) + 1, last_event_at: now() });
    addEvent(task.id, { kind: 'message', role: 'human', body: `${actor} approved: ${ev.body}${note ? ` — ${note}` : ''}` });
  } else {
    update('agent_task_events', eventId, { status: 'rejected', decided_by: actor, decided_at: now(), decision_note: note ?? null });
    addEvent(task.id, { kind: 'message', role: 'human', body: `${actor} declined: ${ev.body}${note ? ` — ${note}` : ''}` });
  }

  settleReview(task.id);
  return { ok: true };
}

export function answerQuestion(eventId, { actor, answer }) {
  const ev = one("SELECT * FROM agent_task_events WHERE id = ? AND kind = 'question'", eventId);
  if (!ev) return { error: 'not found' };
  update('agent_task_events', eventId, { status: 'answered', decided_by: actor, decided_at: now(), decision_note: answer });
  addEvent(ev.task_id, { kind: 'message', role: 'human', body: answer });
  const stillOpen = one("SELECT COUNT(*) AS n FROM agent_task_events WHERE task_id = ? AND kind = 'question' AND status = 'open'", ev.task_id)?.n ?? 0;
  if (!stillOpen) {
    const task = one('SELECT * FROM agent_tasks WHERE id = ?', ev.task_id);
    const stepsLeft = one("SELECT COUNT(*) AS n FROM agent_task_events WHERE task_id = ? AND kind = 'step' AND status = 'pending'", ev.task_id)?.n ?? 0;
    addEvent(ev.task_id, { kind: 'message', role: 'agent', body: 'Thanks — picking it up from there.' });
    if (task.status === 'needs_input') {
      if (stepsLeft) update('agent_tasks', ev.task_id, { status: 'running' });
      else finish(one('SELECT * FROM agent_tasks WHERE id = ?', ev.task_id));
    }
  }
  return { ok: true };
}

/* Once every proposal has a decision and no steps remain, a task under review
   is done. */
function settleReview(taskId) {
  const task = one('SELECT * FROM agent_tasks WHERE id = ?', taskId);
  if (!task || task.status !== 'needs_review') return;
  const pending = one("SELECT COUNT(*) AS n FROM agent_task_events WHERE task_id = ? AND kind = 'proposal' AND status = 'pending'", taskId)?.n ?? 0;
  const asked = one("SELECT COUNT(*) AS n FROM agent_task_events WHERE task_id = ? AND kind = 'question' AND status = 'open'", taskId)?.n ?? 0;
  if (pending || asked) return;
  const approved = one("SELECT COUNT(*) AS n FROM agent_task_events WHERE task_id = ? AND kind = 'proposal' AND status = 'approved'", taskId)?.n ?? 0;
  const rejected = one("SELECT COUNT(*) AS n FROM agent_task_events WHERE task_id = ? AND kind = 'proposal' AND status = 'rejected'", taskId)?.n ?? 0;
  const text = `${approved} change${approved === 1 ? '' : 's'} applied${rejected ? `, ${rejected} declined` : ''}.`;
  update('agent_tasks', taskId, { status: 'succeeded', finished_at: now(), result_summary: text });
  addEvent(taskId, { kind: 'result', role: 'system', body: text, status: 'succeeded' });
  notifySummary(one('SELECT * FROM agent_tasks WHERE id = ?', taskId), 'finished', text);
}

/* -------------------------------------------------------------- schedules --- */

const PERIOD_MS = { daily: 864e5, weekly: 7 * 864e5, monthly: 30 * 864e5 };

export function scheduleNext(parent) {
  if (!parent?.schedule) return;
  const ms = PERIOD_MS[parent.schedule] ?? PERIOD_MS.weekly;
  update('agent_tasks', parent.id, { status: 'scheduled', next_run_at: new Date(Date.now() + ms).toISOString() });
}

function fireScheduled(parent) {
  const book = playbookFor(parent.agent_key);
  // A scheduled run re-reads the portfolio: the point of "every Monday" is to
  // catch what has gone stale since, not to repeat last week's list.
  let ids = JSON.parse(parent.scope_ids || '[]');
  try {
    const fresh = book?.suggest?.() ?? [];
    if (fresh.length) ids = fresh.map((s) => s.id);
  } catch { /* fall back to the stored scope */ }

  const child = createTask({
    agentKey: parent.agent_key,
    title: parent.title,
    instruction: parent.instruction,
    autonomy: parent.autonomy,
    scopeIds: ids,
    scopeLabel: parent.scope_label,
    origin: 'schedule',
    parentTaskId: parent.id,
    createdBy: parent.created_by,
    notify: {
      slack: parent.notify_slack, email: parent.notify_email, sms: parent.notify_sms,
      on: parent.notify_on, slackChannel: parent.slack_channel, emailTo: parent.email_to, smsTo: parent.sms_to,
    },
  });
  update('agent_tasks', parent.id, { next_run_at: new Date(Date.now() + (PERIOD_MS[parent.schedule] ?? PERIOD_MS.weekly)).toISOString() });
  startTask(child.id);
  return child;
}

/* -------------------------------------------------------------- creation --- */

export function nextTaskNumber() {
  const n = (one('SELECT COUNT(*) AS n FROM agent_tasks')?.n ?? 0) + 1;
  return `AT-${String(n).padStart(4, '0')}`;
}

export function createTask(o) {
  const agent = agentByKey(o.agentKey);
  if (!agent) throw new Error(`Unknown agent ${o.agentKey}`);
  const ids = (o.scopeIds ?? []).map(Number).filter((n) => Number.isFinite(n));
  const r = insert('agent_tasks', {
    task_number: nextTaskNumber(),
    agent_key: o.agentKey,
    title: o.title || agent.name,
    instruction: o.instruction ?? null,
    status: o.schedule && o.origin !== 'schedule' ? 'scheduled' : 'queued',
    autonomy: o.autonomy || agent.default_autonomy,
    scope_kind: agent.scope_kind,
    scope_ids: JSON.stringify(ids),
    scope_label: o.scopeLabel || countLabel(ids.length, agent.scope_noun),
    parent_task_id: o.parentTaskId ?? null,
    origin: o.origin || 'manual',
    schedule: o.schedule ?? null,
    next_run_at: o.schedule && o.origin !== 'schedule' ? new Date(Date.now() + (PERIOD_MS[o.schedule] ?? PERIOD_MS.weekly)).toISOString() : null,
    created_by: o.createdBy || 'Jordan Reyes',
    created_at: now(),
    notify_slack: !!o.notify?.slack,
    notify_email: !!o.notify?.email,
    notify_sms: !!o.notify?.sms,
    notify_on: o.notify?.on || 'needs_input,finished',
    slack_channel: o.notify?.slackChannel ?? null,
    email_to: o.notify?.emailTo ?? null,
    sms_to: o.notify?.smsTo ?? null,
  });
  const id = Number(r.lastInsertRowid);

  // A conversation held before the run is part of the record of it: what was
  // asked, what the agent said it would do, and on what selection. It goes in
  // ahead of the plan, so whoever reviews the task later sees the terms it was
  // started on rather than having to take them on trust.
  for (const m of (o.briefing ?? []).slice(0, 40)) {
    const body = String(m?.body ?? '').trim();
    if (!body) continue;
    addEvent(id, {
      kind: 'message',
      role: m.role === 'human' ? 'human' : 'agent',
      body: body.slice(0, 2000),
      detail: m.detail ? String(m.detail).slice(0, 2000) : 'Said before the run started.',
    });
  }

  return one('SELECT * FROM agent_tasks WHERE id = ?', id);
}

/* ------------------------------------------------------------------ loop --- */

let timer = null;
export function startRunner(intervalMs = Number(process.env.GMS_TICK_MS || 1200)) {
  if (timer) return;
  timer = setInterval(() => {
    try { tickOnce(); } catch (err) { console.error('runner tick failed:', err.message); }
  }, intervalMs);
  timer.unref?.();
}
export function stopRunner() { if (timer) { clearInterval(timer); timer = null; } }
