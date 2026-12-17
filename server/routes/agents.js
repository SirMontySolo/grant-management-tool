import { Router } from 'express';
import { all, one, insert, update, run, now } from '../db.js';
import { log, actorOf } from '../lib/audit.js';
import { AGENTS, agentByKey, playbookFor, countLabel } from '../lib/agents.js';
import {
  createTask, startTask, tickOnce, decideProposal, answerQuestion, notify, PROTECTED,
} from '../lib/runner.js';
import { brief, assertProtectedInStep } from '../lib/briefing.js';

// A mismatch here would have the briefing promising a guard the runner does
// not apply, so it is worth refusing to start over.
assertProtectedInStep(PROTECTED);

export const agentsRouter = Router();

const counts = (taskId) => {
  const r = one(`
    SELECT
      SUM(kind = 'step') AS steps,
      SUM(kind = 'step' AND status != 'pending') AS steps_done,
      SUM(kind = 'proposal' AND status = 'pending') AS proposals_pending,
      SUM(kind = 'proposal' AND status = 'approved') AS proposals_approved,
      SUM(kind = 'question' AND status = 'open') AS questions_open
    FROM agent_task_events WHERE task_id = ?`, taskId);
  return {
    steps: r?.steps ?? 0,
    steps_done: r?.steps_done ?? 0,
    proposals_pending: r?.proposals_pending ?? 0,
    proposals_approved: r?.proposals_approved ?? 0,
    questions_open: r?.questions_open ?? 0,
  };
};

const decorate = (t) => ({
  ...t,
  agent_name: agentByKey(t.agent_key)?.name ?? t.agent_key,
  scope_ids: JSON.parse(t.scope_ids || '[]'),
  notify_on: String(t.notify_on || '').split(',').filter(Boolean),
  ...counts(t.id),
});

/* ------------------------------------------------------------- catalogue --- */

agentsRouter.get('/agents', (req, res) => {
  res.json(AGENTS.map((a) => {
    let suggested = [];
    try { suggested = playbookFor(a.key)?.suggest?.() ?? []; } catch { suggested = []; }
    return { ...a, writes: a.writes ?? [], suggested_count: suggested.length };
  }));
});

/* What this agent should probably run on, read live from the portfolio. */
agentsRouter.get('/agents/:key/scope', (req, res) => {
  const book = playbookFor(req.params.key);
  if (!book) return res.status(404).json({ error: 'unknown agent' });
  res.json({ agent: agentByKey(req.params.key), options: book.suggest?.() ?? [] });
});

/* Talk to an agent before running it. Every answer is computed by dry-running
   the same playbook that would do the work, inside a transaction that is rolled
   back, so the briefing cannot promise something the run will not do. */
agentsRouter.post('/agents/:key/brief', (req, res) => {
  const r = brief(req.params.key, req.body?.scope_ids ?? [], req.body?.question ?? null);
  if (r.error) return res.status(404).json(r);
  res.json(r);
});

/* ----------------------------------------------------------------- tasks --- */

agentsRouter.get('/agent-tasks', (req, res) => {
  const { status, agent } = req.query;
  const where = [];
  const args = [];
  if (status) { where.push(`status IN (${status.split(',').map(() => '?').join(',')})`); args.push(...status.split(',')); }
  if (agent) { where.push('agent_key = ?'); args.push(agent); }
  const rows = all(`SELECT * FROM agent_tasks ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY
    CASE status WHEN 'needs_input' THEN 0 WHEN 'needs_review' THEN 1 WHEN 'running' THEN 2
                WHEN 'queued' THEN 3 WHEN 'scheduled' THEN 4 WHEN 'paused' THEN 5 ELSE 6 END,
    COALESCE(last_event_at, created_at) DESC`, ...args);
  const tasks = rows.map(decorate);
  res.json({
    tasks,
    totals: {
      running: tasks.filter((t) => ['running', 'queued'].includes(t.status)).length,
      needs_you: tasks.filter((t) => ['needs_input', 'needs_review'].includes(t.status)).length,
      scheduled: tasks.filter((t) => t.status === 'scheduled').length,
      done: tasks.filter((t) => ['succeeded', 'failed', 'cancelled'].includes(t.status)).length,
      changes_applied: tasks.reduce((s, t) => s + (t.changes_applied ?? 0), 0),
      awaiting_decisions: tasks.reduce((s, t) => s + t.proposals_pending + t.questions_open, 0),
    },
  });
});

agentsRouter.get('/agent-tasks/:id', (req, res) => {
  const id = Number(req.params.id);
  const t = one('SELECT * FROM agent_tasks WHERE id = ?', id);
  if (!t) return res.status(404).json({ error: 'not found' });

  const events = all('SELECT * FROM agent_task_events WHERE task_id = ? ORDER BY seq', id).map((e) => ({
    ...e,
    step_args: e.step_args ? JSON.parse(e.step_args) : null,
    action: e.action ? JSON.parse(e.action) : null,
  }));

  // Name whatever the task is pointed at, so the drawer does not show bare ids.
  const kind = t.scope_kind;
  const ids = JSON.parse(t.scope_ids || '[]');
  let scope = [];
  if (ids.length) {
    const qs = ids.map(() => '?').join(',');
    if (kind === 'organization') scope = all(`SELECT id, legal_name AS label FROM organizations WHERE id IN (${qs})`, ...ids).map((r) => ({ ...r, to: `/grantees/${r.id}` }));
    if (kind === 'grant') scope = all(`SELECT id, grant_number || ' · ' || title AS label FROM grants WHERE id IN (${qs})`, ...ids).map((r) => ({ ...r, to: `/grants/${r.id}` }));
    if (kind === 'deliverable') scope = all(`SELECT d.id, d.title || ' — ' || o.legal_name AS label, g.id AS gid FROM deliverables d JOIN grants g ON g.id = d.grant_id JOIN organizations o ON o.id = g.org_id WHERE d.id IN (${qs})`, ...ids).map((r) => ({ id: r.id, label: r.label, to: `/grants/${r.gid}` }));
    if (kind === 'payment') scope = all(`SELECT p.id, g.grant_number || ' instalment ' || p.installment_no AS label, g.id AS gid FROM payments p JOIN grants g ON g.id = p.grant_id WHERE p.id IN (${qs})`, ...ids).map((r) => ({ id: r.id, label: r.label, to: `/grants/${r.gid}` }));
    if (kind === 'gift') scope = all(`SELECT id, staff_name || ' — ' || org_name AS label FROM employee_gifts WHERE id IN (${qs})`, ...ids).map((r) => ({ ...r, to: '/giving' }));
    if (kind === 'application') scope = all(`SELECT id, ref || ' · ' || org_name AS label FROM applications WHERE id IN (${qs})`, ...ids).map((r) => ({ ...r, to: `/inbound?round=all&app=${r.id}` }));
  }

  res.json({
    task: decorate(t),
    agent: agentByKey(t.agent_key),
    events,
    scope,
    notifications: all('SELECT * FROM agent_notifications WHERE task_id = ? ORDER BY at DESC', id),
    runs: t.schedule ? all('SELECT * FROM agent_tasks WHERE parent_task_id = ? ORDER BY created_at DESC', id).map(decorate) : [],
    parent: t.parent_task_id ? one('SELECT id, task_number, title FROM agent_tasks WHERE id = ?', t.parent_task_id) : null,
  });
});

agentsRouter.post('/agent-tasks', (req, res) => {
  const actor = actorOf(req);
  const b = req.body ?? {};
  if (!agentByKey(b.agent_key)) return res.status(400).json({ error: 'unknown agent' });
  if (!Array.isArray(b.scope_ids) || !b.scope_ids.length) {
    return res.status(400).json({ error: 'empty scope', message: 'Choose at least one item for the agent to work on.' });
  }
  const task = createTask({
    agentKey: b.agent_key,
    title: b.title,
    instruction: b.instruction,
    autonomy: b.autonomy,
    scopeIds: b.scope_ids,
    scopeLabel: null, // the label is derived from the scope, not taken on trust
    schedule: b.schedule || null,
    origin: b.origin || 'manual',
    parentTaskId: b.parent_task_id ?? null,
    createdBy: actor,
    notify: b.notify,
    briefing: b.briefing,
  });
  log({
    actor, entityType: 'agent_task', entityId: task.id, action: 'agent_task_created',
    summary: `${task.task_number} created: ${task.title} over ${task.scope_label}`,
    detail: { agent: task.agent_key, autonomy: task.autonomy, schedule: task.schedule },
  });
  if (task.status === 'queued') startTask(task.id);
  res.status(201).json(decorate(one('SELECT * FROM agent_tasks WHERE id = ?', task.id)));
});

/* Build one new task from several existing ones: the union of what they were
   pointed at, re-checked against the portfolio as it stands now. */
agentsRouter.post('/agent-tasks/derive', (req, res) => {
  const actor = actorOf(req);
  const ids = (req.body?.task_ids ?? []).map(Number);
  const source = all(`SELECT * FROM agent_tasks WHERE id IN (${ids.map(() => '?').join(',') || 'NULL'})`, ...ids);
  if (!source.length) return res.status(400).json({ error: 'no tasks', message: 'Select at least one task to build from.' });

  const agentKeys = [...new Set(source.map((t) => t.agent_key))];
  if (agentKeys.length > 1 && !req.body?.agent_key) {
    return res.status(409).json({
      error: 'mixed agents',
      message: `Those tasks use ${agentKeys.length} different agents. Pick which one should run.`,
      agent_keys: agentKeys,
    });
  }
  const agentKey = req.body?.agent_key || agentKeys[0];
  const agent = agentByKey(agentKey);

  // Carry across the scope of the selected tasks, then test it against the
  // portfolio as it stands now: a follow-up should cover what is still wrong,
  // not repeat work that the first run already fixed.
  const sameKind = source.filter((t) => t.scope_kind === agent.scope_kind);
  const outstanding = new Set((playbookFor(agentKey)?.suggest?.() ?? []).map((o) => o.id));
  const carried = [...new Set(sameKind.flatMap((t) => JSON.parse(t.scope_ids || '[]')))];
  let scope = req.body?.keep_all ? carried : carried.filter((id) => outstanding.has(id));
  if (req.body?.include_suggested) scope = [...new Set([...scope, ...outstanding])];
  if (!scope.length) {
    return res.status(409).json({
      error: 'empty scope',
      message: `Nothing from ${source.map((t) => t.task_number).join(', ')} is still outstanding. Tick “add anything else that needs this agent” to widen it, or keep the original scope to re-run as is.`,
      carried: carried.length,
      suggested: outstanding.size,
    });
  }

  const task = createTask({
    agentKey,
    title: req.body?.title || `${agent.name} — follow-up on ${source.map((t) => t.task_number).join(', ')}`,
    instruction: req.body?.instruction ?? null,
    autonomy: req.body?.autonomy || source[0].autonomy,
    scopeIds: scope,
    scopeLabel: countLabel(scope.length, agent.scope_noun),
    schedule: req.body?.schedule || null,
    origin: 'selection',
    parentTaskId: source.length === 1 ? source[0].id : null,
    createdBy: actor,
    briefing: req.body?.briefing,
    notify: req.body?.notify ?? {
      slack: source[0].notify_slack, email: source[0].notify_email, sms: source[0].notify_sms,
      on: source[0].notify_on, slackChannel: source[0].slack_channel, emailTo: source[0].email_to, smsTo: source[0].sms_to,
    },
  });
  log({
    actor, entityType: 'agent_task', entityId: task.id, action: 'agent_task_derived',
    summary: `${task.task_number} built from ${source.map((t) => t.task_number).join(', ')}`,
    detail: { from: source.map((t) => t.task_number), scope_size: scope.length },
  });
  if (task.status === 'queued') startTask(task.id);
  res.status(201).json(decorate(one('SELECT * FROM agent_tasks WHERE id = ?', task.id)));
});

/* ------------------------------------------------------------- lifecycle --- */

const CONTROL = {
  pause: (t) => (['running', 'queued', 'needs_input', 'needs_review'].includes(t.status) ? { status: 'paused' } : null),
  resume: (t) => (t.status === 'paused' ? { status: 'running' } : null),
  cancel: (t) => (['succeeded', 'cancelled'].includes(t.status) ? null : { status: 'cancelled', finished_at: now(), result_summary: 'Cancelled.' }),
};

agentsRouter.post('/agent-tasks/:id/:action(pause|resume|cancel)', (req, res) => {
  const id = Number(req.params.id);
  const t = one('SELECT * FROM agent_tasks WHERE id = ?', id);
  if (!t) return res.status(404).json({ error: 'not found' });
  const patch = CONTROL[req.params.action](t);
  if (!patch) return res.status(409).json({ error: 'wrong state', message: `A ${t.status} task cannot be ${req.params.action}d.` });
  update('agent_tasks', id, patch);
  insert('agent_task_events', {
    task_id: id, seq: (one('SELECT COALESCE(MAX(seq),0) AS n FROM agent_task_events WHERE task_id = ?', id)?.n ?? 0) + 1,
    at: now(), kind: 'message', role: 'human', body: `${actorOf(req)} ${req.params.action}d the task.`,
  });
  log({ actor: actorOf(req), entityType: 'agent_task', entityId: id, action: `agent_task_${req.params.action}`, summary: `${t.task_number} ${req.params.action}d` });
  res.json(decorate(one('SELECT * FROM agent_tasks WHERE id = ?', id)));
});

agentsRouter.post('/agent-tasks/:id/rerun', (req, res) => {
  const id = Number(req.params.id);
  const t = one('SELECT * FROM agent_tasks WHERE id = ?', id);
  if (!t) return res.status(404).json({ error: 'not found' });
  run('DELETE FROM agent_task_events WHERE task_id = ?', id);
  update('agent_tasks', id, { changes_applied: 0, status: 'queued', finished_at: null, result_summary: null });
  startTask(id);
  log({ actor: actorOf(req), entityType: 'agent_task', entityId: id, action: 'agent_task_rerun', summary: `${t.task_number} re-run` });
  res.json(decorate(one('SELECT * FROM agent_tasks WHERE id = ?', id)));
});

/* ------------------------------------------------------------ interaction --- */

agentsRouter.post('/agent-tasks/:id/message', (req, res) => {
  const id = Number(req.params.id);
  const t = one('SELECT * FROM agent_tasks WHERE id = ?', id);
  if (!t) return res.status(404).json({ error: 'not found' });
  const text = String(req.body?.body ?? '').trim();
  if (!text) return res.status(400).json({ error: 'empty' });

  const open = one("SELECT * FROM agent_task_events WHERE task_id = ? AND kind = 'question' AND status = 'open' ORDER BY seq LIMIT 1", id);
  if (open) {
    answerQuestion(open.id, { actor: actorOf(req), answer: text });
  } else {
    const seq = (one('SELECT COALESCE(MAX(seq),0) AS n FROM agent_task_events WHERE task_id = ?', id)?.n ?? 0) + 1;
    insert('agent_task_events', { task_id: id, seq, at: now(), kind: 'message', role: 'human', body: text });
    insert('agent_task_events', {
      task_id: id, seq: seq + 1, at: now(), kind: 'message', role: 'agent',
      body: t.status === 'running'
        ? 'Noted — I will take that into account on the remaining steps.'
        : 'Noted. Re-run the task if you want me to act on that.',
    });
    update('agent_tasks', id, { last_event_at: now() });
  }
  res.status(201).json({ ok: true });
});

agentsRouter.post('/agent-tasks/events/:eventId/decide', (req, res) => {
  const r = decideProposal(Number(req.params.eventId), {
    approve: req.body?.approve !== false,
    actor: actorOf(req),
    note: req.body?.note,
  });
  if (r.error) return res.status(r.error === 'not found' ? 404 : 409).json(r);
  res.json(r);
});

/* Approve everything still pending on a task, in one decision. */
agentsRouter.post('/agent-tasks/:id/approve-all', (req, res) => {
  const id = Number(req.params.id);
  const pending = all("SELECT id FROM agent_task_events WHERE task_id = ? AND kind = 'proposal' AND status = 'pending' ORDER BY seq", id);
  const errors = [];
  for (const p of pending) {
    const r = decideProposal(p.id, { approve: true, actor: actorOf(req), note: req.body?.note });
    if (r.error) errors.push(r.error);
  }
  res.json({ approved: pending.length - errors.length, errors });
});

/* --------------------------------------------------------- notifications --- */

agentsRouter.patch('/agent-tasks/:id/notifications', (req, res) => {
  const id = Number(req.params.id);
  const t = one('SELECT * FROM agent_tasks WHERE id = ?', id);
  if (!t) return res.status(404).json({ error: 'not found' });
  const patch = {};
  for (const k of ['notify_slack', 'notify_email', 'notify_sms']) if (k in req.body) patch[k] = !!req.body[k];
  for (const k of ['slack_channel', 'email_to', 'sms_to']) if (k in req.body) patch[k] = req.body[k] || null;
  if ('notify_on' in req.body) patch.notify_on = (Array.isArray(req.body.notify_on) ? req.body.notify_on : []).join(',');
  update('agent_tasks', id, patch);
  const after = one('SELECT * FROM agent_tasks WHERE id = ?', id);
  log({
    actor: actorOf(req), entityType: 'agent_task', entityId: id, action: 'agent_task_notifications',
    summary: `${t.task_number} notifications: ${[after.notify_slack && 'Slack', after.notify_email && 'email', after.notify_sms && 'text'].filter(Boolean).join(', ') || 'off'}`,
  });
  res.json(decorate(after));
});

/* A test send, so the destination can be checked before it matters. */
agentsRouter.post('/agent-tasks/:id/notifications/test', (req, res) => {
  const id = Number(req.params.id);
  const t = one('SELECT * FROM agent_tasks WHERE id = ?', id);
  if (!t) return res.status(404).json({ error: 'not found' });
  const channel = req.body?.channel;
  const forced = { ...t, notify_on: 'test', notify_slack: channel === 'slack', notify_email: channel === 'email', notify_sms: channel === 'sms' };
  notify(forced, 'test', {
    subject: `Test from ${t.task_number}`,
    body: `This is what ${t.title} would send you.`,
  });
  res.json({ ok: true, sent: all('SELECT * FROM agent_notifications WHERE task_id = ? ORDER BY at DESC LIMIT 1', id) });
});

agentsRouter.get('/notification-settings', (req, res) => {
  res.json(one('SELECT * FROM notification_settings WHERE id = 1') ?? {});
});

agentsRouter.patch('/notification-settings', (req, res) => {
  const existing = one('SELECT * FROM notification_settings WHERE id = 1');
  const patch = {};
  for (const k of ['slack_enabled', 'email_enabled', 'sms_enabled']) if (k in req.body) patch[k] = !!req.body[k];
  for (const k of ['slack_channel', 'email_to', 'sms_to', 'quiet_from', 'quiet_to']) if (k in req.body) patch[k] = req.body[k] || null;
  if (existing) update('notification_settings', 1, patch);
  else insert('notification_settings', { id: 1, ...patch });
  log({ actor: actorOf(req), entityType: 'settings', entityId: 1, action: 'notification_settings_updated', summary: 'Notification defaults changed' });
  res.json(one('SELECT * FROM notification_settings WHERE id = 1'));
});

agentsRouter.get('/agent-notifications', (req, res) => {
  res.json(all(`
    SELECT n.*, t.task_number, t.title AS task_title
    FROM agent_notifications n JOIN agent_tasks t ON t.id = n.task_id
    ORDER BY n.at DESC LIMIT 60`));
});

/* Nudge the runner by hand; useful for tests and for an impatient user. */
agentsRouter.post('/agent-tasks/tick', (req, res) => res.json({ advanced: tickOnce() }));
