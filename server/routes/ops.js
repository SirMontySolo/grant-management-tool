import { Router } from 'express';
import { all, one, insert, update, run, now } from '../db.js';
import { log, diff, actorOf } from '../lib/audit.js';
import { todayISO, daysUntil } from '../lib/dates.js';

export const ops = Router();

// ---------------------------------------------------------- deliverables ---
ops.get('/deliverables', (req, res) => {
  const { status, overdue, fy } = req.query;
  const where = [];
  const args = [];
  if (status) { where.push(`d.status IN (${status.split(',').map(() => '?').join(',')})`); args.push(...status.split(',')); }
  if (overdue === 'true') { where.push("d.due_date < ? AND d.status NOT IN ('received','under_review','accepted','waived')"); args.push(todayISO()); }
  if (fy) { where.push('g.fiscal_year = ?'); args.push(Number(fy)); }
  const rows = all(`
    SELECT d.*, g.grant_number, g.title AS grant_title, g.program_area, g.stage, g.usd_amount, g.fiscal_year,
           o.legal_name AS org_name, o.id AS org_id
    FROM deliverables d JOIN grants g ON g.id = d.grant_id JOIN organizations o ON o.id = g.org_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY d.due_date`, ...args);
  res.json(rows.map((d) => ({ ...d, days_out: daysUntil(d.due_date) })));
});

ops.post('/grants/:id/deliverables', (req, res) => {
  const grantId = Number(req.params.id);
  const r = insert('deliverables', {
    grant_id: grantId, kind: req.body.kind || 'interim_narrative', title: req.body.title,
    due_date: req.body.due_date, period_start: req.body.period_start ?? null,
    period_end: req.body.period_end ?? null, status: 'scheduled', created_at: now(), updated_at: now(),
  });
  log({ actor: actorOf(req), entityType: 'deliverable', entityId: Number(r.lastInsertRowid), grantId,
    action: 'deliverable_added', summary: `Deliverable scheduled: ${req.body.title}, due ${req.body.due_date}` });
  res.status(201).json(one('SELECT * FROM deliverables WHERE id = ?', Number(r.lastInsertRowid)));
});

ops.patch('/deliverables/:id', (req, res) => {
  const id = Number(req.params.id);
  const before = one('SELECT * FROM deliverables WHERE id = ?', id);
  if (!before) return res.status(404).json({ error: 'not found' });
  const actor = actorOf(req);
  const patch = {};
  for (const k of ['title', 'kind', 'due_date', 'status', 'review_note', 'received_at']) if (k in req.body) patch[k] = req.body[k];
  if (patch.status === 'received' && !patch.received_at && !before.received_at) patch.received_at = todayISO();
  if (['accepted', 'returned', 'under_review'].includes(patch.status)) { patch.reviewed_by = actor; patch.reviewed_at = todayISO(); }
  patch.updated_at = now();
  update('deliverables', id, patch);
  const changed = diff(before, patch); delete changed.updated_at;
  if (Object.keys(changed).length) {
    log({ actor, entityType: 'deliverable', entityId: id, grantId: before.grant_id, action: 'deliverable_updated',
      summary: `${before.title}: ${(changed.status ? `${before.status} → ${patch.status}` : Object.keys(changed).join(', '))}`, detail: changed });
  }
  res.json(one('SELECT * FROM deliverables WHERE id = ?', id));
});

/** Log a reminder to the grantee and record the touch on the comms log. */
ops.post('/deliverables/:id/remind', (req, res) => {
  const id = Number(req.params.id);
  const d = one('SELECT * FROM deliverables WHERE id = ?', id);
  if (!d) return res.status(404).json({ error: 'not found' });
  const g = one('SELECT * FROM grants WHERE id = ?', d.grant_id);
  const actor = actorOf(req);
  update('deliverables', id, { reminder_sent_at: todayISO(), status: d.status === 'scheduled' ? 'requested' : d.status, updated_at: now() });
  insert('communications', {
    grant_id: d.grant_id, org_id: g.org_id, direction: 'outbound', channel: 'email',
    subject: `Reminder: ${d.title} (${g.grant_number})`,
    body: req.body.body || `Courtesy reminder that ${d.title} is due ${d.due_date}. Reporting template attached; tell us if the date is difficult and we will work with you.`,
    occurred_at: now(), logged_by: actor,
  });
  log({ actor, entityType: 'deliverable', entityId: id, grantId: d.grant_id, action: 'reminder_sent',
    summary: `Reminder sent for ${d.title}` });
  res.json(one('SELECT * FROM deliverables WHERE id = ?', id));
});

// --------------------------------------------------------------- metrics ---
ops.post('/grants/:id/metrics', (req, res) => {
  const grantId = Number(req.params.id);
  const r = insert('metrics', {
    grant_id: grantId, deliverable_id: req.body.deliverable_id ?? null, name: req.body.name,
    unit: req.body.unit ?? null, target_value: req.body.target_value ?? null,
    reported_value: req.body.reported_value ?? null, period_label: req.body.period_label ?? null, note: req.body.note ?? null,
  });
  log({ actor: actorOf(req), entityType: 'metric', entityId: Number(r.lastInsertRowid), grantId,
    action: 'metric_added', summary: `Measure added: ${req.body.name}` });
  res.status(201).json(one('SELECT * FROM metrics WHERE id = ?', Number(r.lastInsertRowid)));
});

ops.patch('/metrics/:id', (req, res) => {
  const id = Number(req.params.id);
  const before = one('SELECT * FROM metrics WHERE id = ?', id);
  if (!before) return res.status(404).json({ error: 'not found' });
  const patch = {};
  for (const k of ['name', 'unit', 'target_value', 'reported_value', 'period_label', 'note']) if (k in req.body) patch[k] = req.body[k];
  update('metrics', id, patch);
  log({ actor: actorOf(req), entityType: 'metric', entityId: id, grantId: before.grant_id, action: 'metric_updated',
    summary: `${before.name} updated`, detail: diff(before, patch) });
  res.json(one('SELECT * FROM metrics WHERE id = ?', id));
});

// ------------------------------------------------------------- documents ---
ops.post('/documents', (req, res) => {
  const b = req.body;
  const r = insert('documents', {
    entity_type: b.entity_type, entity_id: Number(b.entity_id), grant_id: b.grant_id ?? (b.entity_type === 'grant' ? Number(b.entity_id) : null),
    doc_type: b.doc_type, title: b.title, filename: b.filename ?? null, uploaded_at: now(),
    uploaded_by: actorOf(req), retention_until: b.retention_until ?? `${Number(todayISO().slice(0, 4)) + 7}-12-31`,
    is_audit_evidence: b.is_audit_evidence ? 1 : 0,
  });
  log({ actor: actorOf(req), entityType: b.entity_type, entityId: Number(b.entity_id),
    grantId: b.grant_id ?? (b.entity_type === 'grant' ? Number(b.entity_id) : null),
    action: 'document_filed', summary: `Filed ${b.doc_type.replace(/_/g, ' ')}: ${b.title}` });
  res.status(201).json(one('SELECT * FROM documents WHERE id = ?', Number(r.lastInsertRowid)));
});

// -------------------------------------------------------- communications ---
ops.get('/communications', (req, res) => {
  res.json(all(`
    SELECT c.*, g.grant_number, o.legal_name AS org_name
    FROM communications c LEFT JOIN grants g ON g.id = c.grant_id LEFT JOIN organizations o ON o.id = c.org_id
    ORDER BY c.occurred_at DESC LIMIT 200`));
});

ops.post('/communications', (req, res) => {
  const b = req.body;
  const r = insert('communications', {
    grant_id: b.grant_id ?? null, org_id: b.org_id ?? null, direction: b.direction || 'outbound',
    channel: b.channel || 'email', subject: b.subject, body: b.body ?? null,
    occurred_at: b.occurred_at || now(), logged_by: actorOf(req),
  });
  log({ actor: actorOf(req), entityType: 'communication', entityId: Number(r.lastInsertRowid),
    grantId: b.grant_id ?? null, action: 'comm_logged', summary: `${b.direction || 'outbound'} ${b.channel || 'email'}: ${b.subject}` });
  res.status(201).json(one('SELECT * FROM communications WHERE id = ?', Number(r.lastInsertRowid)));
});

// ----------------------------------------------------------------- tasks ---
ops.get('/tasks', (req, res) => {
  res.json(all(`
    SELECT t.*, g.grant_number, g.title AS grant_title
    FROM tasks t LEFT JOIN grants g ON g.id = t.grant_id
    WHERE t.status = ? ORDER BY COALESCE(t.due_date, '9999'), t.priority`, req.query.status || 'open'));
});

ops.post('/tasks', (req, res) => {
  const r = insert('tasks', {
    title: req.body.title, grant_id: req.body.grant_id ?? null, org_id: req.body.org_id ?? null,
    due_date: req.body.due_date ?? null, assignee: req.body.assignee || actorOf(req),
    priority: req.body.priority || 'normal', status: 'open', note: req.body.note ?? null, created_at: now(),
  });
  res.status(201).json(one('SELECT * FROM tasks WHERE id = ?', Number(r.lastInsertRowid)));
});

ops.patch('/tasks/:id', (req, res) => {
  const id = Number(req.params.id);
  const patch = {};
  for (const k of ['title', 'due_date', 'assignee', 'priority', 'status', 'note']) if (k in req.body) patch[k] = req.body[k];
  if (patch.status === 'done') patch.completed_at = now();
  update('tasks', id, patch);
  res.json(one('SELECT * FROM tasks WHERE id = ?', id));
});

// -------------------------------------------------------------- activity ---
ops.get('/activity', (req, res) => {
  const limit = Math.min(Number(req.query.limit || 100), 500);
  const where = [];
  const args = [];
  if (req.query.grant_id) { where.push('a.grant_id = ?'); args.push(Number(req.query.grant_id)); }
  if (req.query.actor) { where.push('a.actor = ?'); args.push(req.query.actor); }
  if (req.query.since) { where.push('a.at >= ?'); args.push(req.query.since); }
  res.json(all(`
    SELECT a.*, g.grant_number FROM activity_log a LEFT JOIN grants g ON g.id = a.grant_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY a.at DESC LIMIT ${limit}`, ...args));
});
