/* --------------------------------------------------------------------------
   Employee giving.

   Two readers, one table. An employee sees their own giving and what the
   company did about it; the grants manager sees the programme and decides.
   The split matters because approving a match is the company making a
   charitable contribution, and that decision belongs to the person who is
   accountable for the budget — not to the person who made the gift.
   -------------------------------------------------------------------------- */

import { Router } from 'express';
import { all, one, insert, update, now } from '../db.js';
import { log, actorOf } from '../lib/audit.js';
import { todayISO } from '../lib/dates.js';
import { employeeYear, programmeYear, policy } from '../lib/giving.js';

export const giving = Router();

const fyOf = (req) => Number(req.query.fy || todayISO().slice(0, 4));

/** Who is asking. The demo has one signed-in person; a real deployment would
    take this from the session rather than a header. */
function me(req) {
  const name = actorOf(req);
  const s = one('SELECT name, email FROM staff WHERE name = ?', name);
  return s ?? { name, email: `${name.toLowerCase().replace(/\s+/g, '.')}@example.com` };
}

/* ------------------------------------------------------------- my giving -- */

giving.get('/giving/me', (req, res) => {
  const who = me(req);
  const fy = fyOf(req);
  const data = employeeYear(who.email, fy);
  res.json({
    me: who,
    fiscalYear: fy,
    availableYears: all('SELECT DISTINCT fiscal_year fy FROM employee_gifts WHERE staff_email = ? ORDER BY fy DESC', who.email).map((r) => r.fy),
    ...data,
    /* Organisations the company already funds, offered as a starting point —
       not a restriction. An employee may give wherever they like. */
    suggestions: all(`
      SELECT o.id, o.legal_name, o.mission, o.city, o.state, o.country,
             COUNT(g.id) AS grants
      FROM organizations o JOIN grants g ON g.org_id = o.id
      WHERE o.org_type = 'public_charity' AND g.stage NOT IN ('declined','withdrawn')
      GROUP BY o.id ORDER BY grants DESC, o.legal_name LIMIT 8`),
  });
});

/** Log a gift, or hours. The employee may always do this for themselves. */
giving.post('/giving/gifts', (req, res) => {
  const who = me(req);
  const b = req.body ?? {};
  const kind = ['one_off', 'payroll', 'volunteer_hours'].includes(b.kind) ? b.kind : 'one_off';
  const orgName = String(b.org_name ?? '').trim();
  if (!orgName) return res.status(400).json({ error: 'org required', message: 'Which organisation?' });

  const amount = Number(b.amount_usd ?? 0);
  const hours = Number(b.hours ?? 0);
  if (kind === 'volunteer_hours' ? !(hours > 0) : !(amount > 0)) {
    return res.status(400).json({ error: 'amount required', message: kind === 'volunteer_hours' ? 'How many hours?' : 'How much was the gift?' });
  }

  const fy = Number(todayISO().slice(0, 4));
  const seq = (one('SELECT COUNT(*) n FROM employee_gifts WHERE fiscal_year = ?', fy)?.n ?? 0) + 1;
  const r = insert('employee_gifts', {
    ref: `EG-${fy}-${String(seq).padStart(4, '0')}`,
    staff_name: who.name, staff_email: who.email, fiscal_year: fy,
    kind, org_id: b.org_id ?? null, org_name: orgName.slice(0, 200),
    org_ein: (b.org_ein ?? null) && String(b.org_ein).slice(0, 20),
    org_kind: b.org_kind ?? 'unknown',
    amount_usd: kind === 'volunteer_hours' ? 0 : amount,
    hours: kind === 'volunteer_hours' ? hours : null,
    benefit_received: Number(b.benefit_received ?? 0),
    benefit_note: b.benefit_note ?? null,
    occurred_at: b.occurred_at ?? todayISO(),
    receipt_ref: b.receipt_ref ?? null,
    note: b.note ? String(b.note).slice(0, 1000) : null,
    match_requested: b.match_requested === false ? 0 : 1,
    match_status: b.match_requested === false ? 'not_requested' : 'pending',
    created_at: now(), updated_at: now(),
  });
  const id = Number(r.lastInsertRowid);
  log({ actor: who.name, entityType: 'employee_gift', entityId: id, action: 'gift_logged',
    summary: `${who.name} logged ${kind === 'volunteer_hours' ? `${hours} hours` : `$${amount}`} to ${orgName}` });
  res.status(201).json(one('SELECT * FROM employee_gifts WHERE id = ?', id));
});

/** Start or stop a payroll pledge. */
giving.post('/giving/pledges', (req, res) => {
  const who = me(req);
  const b = req.body ?? {};
  const perPeriod = Number(b.per_period_usd ?? 0);
  if (!(perPeriod > 0)) return res.status(400).json({ error: 'amount required' });
  const r = insert('payroll_pledges', {
    staff_name: who.name, staff_email: who.email,
    org_id: b.org_id ?? null, org_name: String(b.org_name ?? '').slice(0, 200),
    per_period_usd: perPeriod, periods_per_yr: Number(b.periods_per_yr ?? 24),
    started_at: b.started_at ?? todayISO(), ended_at: null, created_at: now(),
  });
  log({ actor: who.name, entityType: 'payroll_pledge', entityId: Number(r.lastInsertRowid),
    action: 'pledge_started', summary: `${who.name} pledged $${perPeriod} a period to ${b.org_name}` });
  res.status(201).json(one('SELECT * FROM payroll_pledges WHERE id = ?', Number(r.lastInsertRowid)));
});

giving.post('/giving/pledges/:id/stop', (req, res) => {
  const who = me(req);
  const p = one('SELECT * FROM payroll_pledges WHERE id = ?', Number(req.params.id));
  if (!p) return res.status(404).json({ error: 'not found' });
  if (p.staff_email !== who.email) {
    return res.status(403).json({ error: 'not yours', message: 'A pledge can only be stopped by the person who made it.' });
  }
  update('payroll_pledges', p.id, { ended_at: todayISO() });
  log({ actor: who.name, entityType: 'payroll_pledge', entityId: p.id, action: 'pledge_stopped',
    summary: `${who.name} stopped a pledge to ${p.org_name}` });
  res.json({ ok: true });
});

/* ------------------------------------------------------------ programme -- */

giving.get('/giving/programme', (req, res) => {
  res.json({
    ...programmeYear(fyOf(req)),
    availableYears: all('SELECT DISTINCT fiscal_year fy FROM employee_gifts ORDER BY fy DESC').map((r) => r.fy),
  });
});

/** Approve a match. The amount is the one the rules worked out, not one typed
    in — an approver may refuse, but may not invent a figure the policy does
    not support. */
giving.post('/giving/gifts/:id/approve', (req, res) => {
  const g = one('SELECT * FROM employee_gifts WHERE id = ?', Number(req.params.id));
  if (!g) return res.status(404).json({ error: 'not found' });
  if (g.match_status !== 'pending') {
    return res.status(409).json({ error: 'wrong state', message: `That request is already ${g.match_status.replace(/_/g, ' ')}.` });
  }
  const actor = actorOf(req);
  const year = programmeYear(g.fiscal_year);
  const row = year.gifts.find((x) => x.id === g.id);
  /* No fallback assessment here on purpose. The year view is what reads the
     diligence table and the employee's running cap; an assessment computed
     without those would be a weaker test than the one the screen showed, and
     the weaker test is exactly the one that must never approve a payment. */
  if (!row) {
    return res.status(409).json({
      error: 'cannot assess',
      message: 'That gift could not be assessed against this year\'s policy. Reload and try again.',
    });
  }
  const a = row.assessment;

  if (!a.eligible) {
    return res.status(409).json({
      error: 'not eligible',
      message: 'The policy does not allow a match on this gift.',
      reasons: a.reasons.filter((r) => r.kind === 'stop'),
      hint: 'Decline it with the reason, or fix what is missing first — a receipt, an EIN, the deductible amount.',
    });
  }

  update('employee_gifts', g.id, {
    match_status: 'approved', match_amount_usd: a.amount,
    match_decided_at: now(), match_decided_by: actor,
    match_note: `${a.basis}. ${a.reasons.filter((r) => r.kind === 'note').map((r) => r.label).join('; ') || 'No adjustments.'}`,
    updated_at: now(),
  });
  log({ actor, entityType: 'employee_gift', entityId: g.id, action: 'match_approved',
    summary: `Matched ${g.staff_name}'s gift to ${g.org_name} — $${a.amount}`,
    before: { match_status: g.match_status }, after: { match_status: 'approved', match_amount_usd: a.amount } });
  res.json({ ok: true, amount: a.amount });
});

giving.post('/giving/gifts/:id/decline', (req, res) => {
  const g = one('SELECT * FROM employee_gifts WHERE id = ?', Number(req.params.id));
  if (!g) return res.status(404).json({ error: 'not found' });
  if (g.match_status !== 'pending') {
    return res.status(409).json({ error: 'wrong state', message: `That request is already ${g.match_status.replace(/_/g, ' ')}.` });
  }
  const why = String(req.body?.reason ?? '').trim();
  if (!why) {
    return res.status(400).json({
      error: 'reason required',
      message: 'The employee is told why, so the reason has to be written down. "Not eligible" on its own is not a reason.',
    });
  }
  const actor = actorOf(req);
  update('employee_gifts', g.id, {
    match_status: 'declined', match_amount_usd: 0, match_decided_at: now(),
    match_decided_by: actor, match_note: why.slice(0, 1000), updated_at: now(),
  });
  log({ actor, entityType: 'employee_gift', entityId: g.id, action: 'match_declined',
    summary: `Declined a match on ${g.staff_name}'s gift to ${g.org_name}`, detail: why });
  res.json({ ok: true });
});

/** Pay the approved matches, and put the total where the annual report reads
    it. One entry per run rather than per gift: the report wants the figure,
    and the individual gifts stay on the employee's own record. */
giving.post('/giving/pay', (req, res) => {
  const actor = actorOf(req);
  const fy = Number(req.body?.fiscal_year || todayISO().slice(0, 4));
  const due = all("SELECT * FROM employee_gifts WHERE fiscal_year = ? AND match_status = 'approved'", fy);
  if (due.length === 0) {
    return res.status(409).json({ error: 'nothing due', message: 'No approved match is waiting to be paid.' });
  }
  const total = due.reduce((s, g) => s + g.match_amount_usd, 0);
  for (const g of due) update('employee_gifts', g.id, { match_status: 'paid', paid_at: now(), updated_at: now() });

  /* The matching total belongs in the public benefit record, where the annual
     report already reads non-grant giving from. Replacing this year's row
     rather than adding one keeps the report from double-counting a second
     payment run. */
  const existing = one(
    "SELECT * FROM public_benefit_entries WHERE fiscal_year = ? AND category = 'matching_gifts' AND source = 'employee_giving'", fy);
  const paidToDate = one(
    "SELECT COALESCE(SUM(match_amount_usd),0) t FROM employee_gifts WHERE fiscal_year = ? AND match_status = 'paid'", fy)?.t ?? 0;
  const people = one(
    "SELECT COUNT(DISTINCT staff_email) n FROM employee_gifts WHERE fiscal_year = ? AND match_status = 'paid'", fy)?.n ?? 0;

  const fields = {
    fiscal_year: fy, category: 'matching_gifts',
    description: `Matched employee giving — ${people} ${people === 1 ? 'employee' : 'employees'}`,
    owning_team: 'Public Benefit', quantity: people, unit: 'employees',
    usd_value: paidToDate, source: 'employee_giving',
    verified: 1, verified_by: actor, updated_at: now(),
  };
  if (existing) update('public_benefit_entries', existing.id, fields);
  else insert('public_benefit_entries', { ...fields, org_id: null });

  log({ actor, entityType: 'employee_gift', entityId: 0, action: 'matches_paid',
    summary: `Paid ${due.length} ${due.length === 1 ? 'match' : 'matches'} — $${Math.round(total)} — and updated the FY${fy} public benefit entry` });
  res.json({ ok: true, count: due.length, total, reported: paidToDate });
});

giving.get('/giving/policy', (req, res) => res.json(policy()));

export default giving;
