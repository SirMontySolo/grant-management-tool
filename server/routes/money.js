import { Router } from 'express';
import { all, one, insert, update, run, now } from '../db.js';
import { log, diff, actorOf } from '../lib/audit.js';
import { blockersFor, evaluate } from '../lib/rules.js';
import { todayISO, isBankingDay, nextBankingDay, holidayName, daysUntil, addDays } from '../lib/dates.js';

export const money = Router();

const PAYABLE = "('scheduled','pending_conditions','approved','submitted')";

// -------------------------------------------------------------- payments ---
money.get('/payments', (req, res) => {
  const { status, from, to, fy } = req.query;
  const where = [];
  const args = [];
  if (status) { where.push(`p.status IN (${status.split(',').map(() => '?').join(',')})`); args.push(...status.split(',')); }
  if (from) { where.push('p.scheduled_date >= ?'); args.push(from); }
  if (to) { where.push('p.scheduled_date <= ?'); args.push(to); }
  if (fy) { where.push('g.fiscal_year = ?'); args.push(Number(fy)); }
  const rows = all(`
    SELECT p.*, g.grant_number, g.title AS grant_title, g.program_area, g.fiscal_year, g.stage,
           o.legal_name AS org_name, o.payment_method AS org_payment_method, o.country,
           (SELECT status FROM agreements a WHERE a.grant_id = g.id ORDER BY a.id DESC LIMIT 1) AS agreement_status,
           c.description AS condition_description, c.status AS condition_status
    FROM payments p
    JOIN grants g ON g.id = p.grant_id
    JOIN organizations o ON o.id = g.org_id
    LEFT JOIN conditions c ON c.id = p.condition_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY p.scheduled_date, g.grant_number`, ...args);
  res.json(rows.map((p) => ({
    ...p,
    banking_day: isBankingDay(p.scheduled_date),
    holiday: holidayName(p.scheduled_date),
    settles_on: nextBankingDay(p.scheduled_date),
    days_out: daysUntil(p.scheduled_date),
  })));
});

money.post('/grants/:id/payments', (req, res) => {
  const grantId = Number(req.params.id);
  const g = one('SELECT * FROM grants WHERE id = ?', grantId);
  if (!g) return res.status(404).json({ error: 'not found' });
  const n = (one('SELECT MAX(installment_no) m FROM payments WHERE grant_id = ?', grantId)?.m ?? 0) + 1;
  const amount = Number(req.body.amount ?? 0);
  const r = insert('payments', {
    grant_id: grantId, installment_no: n, scheduled_date: req.body.scheduled_date,
    amount, currency: g.currency, usd_amount: Math.round(amount * g.fx_rate),
    status: req.body.condition_id ? 'pending_conditions' : 'scheduled',
    condition_id: req.body.condition_id ?? null, condition_text: req.body.condition_text ?? null,
    method: req.body.method ?? one('SELECT payment_method m FROM organizations WHERE id = ?', g.org_id)?.m ?? null,
    note: req.body.note ?? null, created_at: now(), updated_at: now(),
  });
  log({ actor: actorOf(req), entityType: 'payment', entityId: Number(r.lastInsertRowid), grantId,
    action: 'payment_scheduled', summary: `Installment ${n} scheduled: ${amount.toLocaleString()} ${g.currency} on ${req.body.scheduled_date}` });
  res.status(201).json(one('SELECT * FROM payments WHERE id = ?', Number(r.lastInsertRowid)));
});

money.patch('/payments/:id', (req, res) => {
  const id = Number(req.params.id);
  const before = one('SELECT * FROM payments WHERE id = ?', id);
  if (!before) return res.status(404).json({ error: 'not found' });
  const g = one('SELECT * FROM grants WHERE id = ?', before.grant_id);
  const actor = actorOf(req);
  const patch = {};
  for (const k of ['scheduled_date','amount','status','method','note','condition_id','condition_text','reference','paid_date','gl_period']) {
    if (k in req.body) patch[k] = req.body[k];
  }
  if ('amount' in patch) patch.usd_amount = Math.round(Number(patch.amount) * g.fx_rate);
  patch.updated_at = now();
  update('payments', id, patch);
  const changed = diff(before, patch); delete changed.updated_at;
  if (Object.keys(changed).length) {
    log({ actor, entityType: 'payment', entityId: id, grantId: before.grant_id, action: 'payment_updated',
      summary: `Installment ${before.installment_no}: ${Object.keys(changed).join(', ')} changed`, detail: changed });
  }
  res.json(one('SELECT * FROM payments WHERE id = ?', id));
});

/**
 * Release a payment for disbursement. Refuses while the grant carries unwaived
 * blockers — this is the hard stop that keeps money from moving early.
 */
money.post('/payments/:id/approve', (req, res) => {
  const id = Number(req.params.id);
  const p = one('SELECT * FROM payments WHERE id = ?', id);
  if (!p) return res.status(404).json({ error: 'not found' });
  const actor = actorOf(req);
  if (!req.body.force) {
    const blockers = blockersFor(p.grant_id);
    if (blockers.length) {
      return res.status(409).json({ error: 'blocked', message: `${blockers.length} blocker${blockers.length === 1 ? '' : 's'} on this grant.`, blockers });
    }
    const cond = p.condition_id ? one('SELECT * FROM conditions WHERE id = ?', p.condition_id) : null;
    if (cond && cond.status === 'open') {
      return res.status(409).json({ error: 'blocked', message: `Condition still open: ${cond.description}`, blockers: [] });
    }
  }
  update('payments', id, { status: 'approved', approved_at: now(), approved_by: actor, updated_at: now() });
  log({ actor, entityType: 'payment', entityId: id, grantId: p.grant_id, action: 'payment_approved',
    summary: `Installment ${p.installment_no} approved for disbursement${req.body.force ? ' (blockers overridden)' : ''}` });
  res.json(one('SELECT * FROM payments WHERE id = ?', id));
});

money.post('/payments/:id/paid', (req, res) => {
  const id = Number(req.params.id);
  const p = one('SELECT * FROM payments WHERE id = ?', id);
  if (!p) return res.status(404).json({ error: 'not found' });
  const paidDate = req.body.paid_date || todayISO();
  update('payments', id, {
    status: 'paid', paid_date: paidDate, reference: req.body.reference ?? p.reference,
    method: req.body.method ?? p.method, gl_period: paidDate.slice(0, 7), updated_at: now(),
  });
  log({ actor: actorOf(req), entityType: 'payment', entityId: id, grantId: p.grant_id, action: 'payment_paid',
    summary: `Installment ${p.installment_no} paid ${paidDate}${req.body.reference ? ` — ${req.body.reference}` : ''}` });
  res.json(one('SELECT * FROM payments WHERE id = ?', id));
});

money.post('/payments/:id/reconcile', (req, res) => {
  const id = Number(req.params.id);
  const p = one('SELECT * FROM payments WHERE id = ?', id);
  if (!p) return res.status(404).json({ error: 'not found' });
  const actor = actorOf(req);
  update('payments', id, { reconciled_at: now(), reconciled_by: actor, updated_at: now() });
  log({ actor, entityType: 'payment', entityId: id, grantId: p.grant_id, action: 'payment_reconciled',
    summary: `Installment ${p.installment_no} reconciled to the ledger` });
  res.json(one('SELECT * FROM payments WHERE id = ?', id));
});

// ------------------------------------------------------- the payment run ---
/** What a disbursement run would contain, and what is standing in its way. */
money.get('/payment-run', (req, res) => {
  const through = req.query.through || addDays(todayISO(), 30);
  const rows = all(`
    SELECT p.*, g.grant_number, g.title AS grant_title, g.program_area, g.stage, g.currency AS grant_currency,
           o.legal_name AS org_name, o.payment_method AS org_payment_method, o.country, o.id AS org_id,
           (SELECT status FROM agreements a WHERE a.grant_id = g.id ORDER BY a.id DESC LIMIT 1) AS agreement_status,
           c.description AS condition_description, c.status AS condition_status
    FROM payments p JOIN grants g ON g.id = p.grant_id JOIN organizations o ON o.id = g.org_id
    LEFT JOIN conditions c ON c.id = p.condition_id
    WHERE p.status IN ('scheduled','pending_conditions','approved') AND p.scheduled_date <= ?
    ORDER BY p.scheduled_date`, through);

  const findings = evaluate().filter((f) => !f.waived && f.severity === 'blocker');
  const blockersByGrant = new Map();
  for (const f of findings) {
    for (const a of f.affects.length ? f.affects : [{ grantId: f.grantId }]) {
      if (a.grantId == null) continue;
      if (!blockersByGrant.has(a.grantId)) blockersByGrant.set(a.grantId, []);
      blockersByGrant.get(a.grantId).push({ code: f.code, title: f.title });
    }
  }
  const items = rows.map((p) => {
    const blockers = blockersByGrant.get(p.grant_id) || [];
    const condOpen = p.condition_status === 'open';
    const dateProblem = !isBankingDay(p.scheduled_date);
    return {
      ...p,
      blockers, condition_open: condOpen,
      banking_day: !dateProblem, holiday: holidayName(p.scheduled_date), settles_on: nextBankingDay(p.scheduled_date),
      days_out: daysUntil(p.scheduled_date),
      releasable: !blockers.length && !condOpen && p.status !== 'pending_conditions',
    };
  });
  res.json({
    through,
    items,
    totals: {
      all: items.reduce((s, i) => s + i.usd_amount, 0),
      releasable: items.filter((i) => i.releasable).reduce((s, i) => s + i.usd_amount, 0),
      held: items.filter((i) => !i.releasable).reduce((s, i) => s + i.usd_amount, 0),
      count: items.length,
      heldCount: items.filter((i) => !i.releasable).length,
    },
  });
});

/** Group approved payments into a batch for Finance. */
money.post('/batches', (req, res) => {
  const ids = (req.body.payment_ids || []).map(Number);
  if (!ids.length) return res.status(400).json({ error: 'no payments selected' });
  const actor = actorOf(req);
  const payDate = req.body.pay_date || nextBankingDay(todayISO());
  const seq = (one('SELECT COUNT(*) n FROM payment_batches')?.n ?? 0) + 1;
  const batchNumber = `PB-${todayISO().slice(0, 7).replace('-', '')}-${String(seq).padStart(3, '0')}`;
  const r = insert('payment_batches', {
    batch_number: batchNumber, pay_date: payDate, status: 'submitted', created_at: now(),
    created_by: actor, submitted_at: now(), note: req.body.note ?? null,
  });
  const batchId = Number(r.lastInsertRowid);
  let total = 0;
  for (const id of ids) {
    const p = one('SELECT * FROM payments WHERE id = ?', id);
    if (!p) continue;
    update('payments', id, { status: 'submitted', batch_id: batchId, submitted_at: now(), updated_at: now() });
    total += p.usd_amount;
    log({ actor, entityType: 'payment', entityId: id, grantId: p.grant_id, action: 'payment_batched',
      summary: `Installment ${p.installment_no} added to batch ${batchNumber} for ${payDate}` });
  }
  update('payment_batches', batchId, { total_amount: total });
  res.status(201).json(one('SELECT * FROM payment_batches WHERE id = ?', batchId));
});

money.get('/batches', (req, res) => {
  res.json(all(`
    SELECT b.*, (SELECT COUNT(*) FROM payments p WHERE p.batch_id = b.id) AS payment_count
    FROM payment_batches b ORDER BY b.created_at DESC`));
});

// ---------------------------------------------------------------- budget ---
money.get('/budget', (req, res) => {
  const fy = Number(req.query.fy || todayISO().slice(0, 4));
  const budgets = all('SELECT * FROM budgets WHERE fiscal_year = ? ORDER BY program_area', fy);
  const lines = budgets.map((b) => {
    const gs = all(
      `SELECT * FROM grants WHERE fiscal_year = ? AND program_area = ? AND stage NOT IN ('declined','withdrawn')`,
      fy, b.program_area);
    const committed = gs.filter((g) => !['intake', 'diligence'].includes(g.stage)).reduce((s, g) => s + g.usd_amount, 0);
    const pipeline = gs.filter((g) => ['intake', 'diligence'].includes(g.stage)).reduce((s, g) => s + g.usd_amount, 0);
    const paid = gs.reduce((s, g) =>
      s + (one("SELECT COALESCE(SUM(usd_amount),0) t FROM payments WHERE grant_id = ? AND status = 'paid'", g.id)?.t ?? 0), 0);
    const scheduled = gs.reduce((s, g) =>
      s + (one(`SELECT COALESCE(SUM(usd_amount),0) t FROM payments WHERE grant_id = ? AND status IN ${PAYABLE}`, g.id)?.t ?? 0), 0);
    return {
      ...b, committed, pipeline, paid, scheduled,
      remaining: b.allocation - committed,
      grants: gs.length,
      utilization: b.allocation ? committed / b.allocation : 0,
    };
  });
  const cashByMonth = all(`
    SELECT substr(p.scheduled_date, 1, 7) AS month,
           SUM(CASE WHEN p.status = 'paid' THEN p.usd_amount ELSE 0 END) AS paid,
           SUM(CASE WHEN p.status IN ('scheduled','pending_conditions','approved','submitted') THEN p.usd_amount ELSE 0 END) AS forecast
    FROM payments p JOIN grants g ON g.id = p.grant_id
    WHERE g.fiscal_year = ? AND p.status != 'cancelled'
    GROUP BY month ORDER BY month`, fy);
  res.json({
    fiscalYear: fy,
    lines,
    totals: {
      allocation: lines.reduce((s, l) => s + l.allocation, 0),
      committed: lines.reduce((s, l) => s + l.committed, 0),
      pipeline: lines.reduce((s, l) => s + l.pipeline, 0),
      paid: lines.reduce((s, l) => s + l.paid, 0),
      scheduled: lines.reduce((s, l) => s + l.scheduled, 0),
    },
    cashByMonth,
    availableYears: all('SELECT DISTINCT fiscal_year fy FROM budgets ORDER BY fy DESC').map((r) => r.fy),
  });
});

money.patch('/budget/:id', (req, res) => {
  const id = Number(req.params.id);
  const before = one('SELECT * FROM budgets WHERE id = ?', id);
  if (!before) return res.status(404).json({ error: 'not found' });
  update('budgets', id, { allocation: Number(req.body.allocation), note: req.body.note ?? before.note });
  log({ actor: actorOf(req), entityType: 'budget', entityId: id, action: 'budget_updated',
    summary: `FY${before.fiscal_year} ${before.program_area}: allocation ${before.allocation} → ${req.body.allocation}` });
  res.json(one('SELECT * FROM budgets WHERE id = ?', id));
});
