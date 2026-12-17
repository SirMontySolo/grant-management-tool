import { Router } from 'express';
import { all, one, insert, run, now } from '../db.js';
import { log, actorOf } from '../lib/audit.js';
import { placeLabel } from '../lib/places.js';
import { evaluate, RULE_CATALOG, requiredChecks, CHECK_LABELS } from '../lib/rules.js';
import { todayISO, addDays, daysUntil, fmtDate } from '../lib/dates.js';

export const insight = Router();

const PAYABLE = "('scheduled','pending_conditions','approved','submitted')";

// ------------------------------------------------------------- dashboard ---
insight.get('/dashboard', (req, res) => {
  const T = todayISO();
  const fy = Number(req.query.fy || T.slice(0, 4));
  const findings = evaluate().filter((f) => !f.waived);

  const allocation = one('SELECT COALESCE(SUM(allocation),0) t FROM budgets WHERE fiscal_year = ?', fy)?.t ?? 0;
  const committed = one(
    "SELECT COALESCE(SUM(usd_amount),0) t FROM grants WHERE fiscal_year = ? AND stage NOT IN ('declined','withdrawn','intake','diligence')", fy)?.t ?? 0;
  const pipeline = one(
    "SELECT COALESCE(SUM(usd_amount),0) t FROM grants WHERE fiscal_year = ? AND stage IN ('intake','diligence')", fy)?.t ?? 0;
  const paid = one(`
    SELECT COALESCE(SUM(p.usd_amount),0) t FROM payments p JOIN grants g ON g.id = p.grant_id
    WHERE g.fiscal_year = ? AND p.status = 'paid'`, fy)?.t ?? 0;

  const stageCounts = all(`
    SELECT stage, COUNT(*) n, COALESCE(SUM(usd_amount),0) amount
    FROM grants WHERE stage NOT IN ('closed','declined','withdrawn') GROUP BY stage`);

  const byProgram = all(`
    SELECT b.program_area,
      b.allocation,
      COALESCE((SELECT SUM(g.usd_amount) FROM grants g WHERE g.fiscal_year = b.fiscal_year AND g.program_area = b.program_area AND g.stage NOT IN ('declined','withdrawn','intake','diligence')),0) AS committed,
      COALESCE((SELECT SUM(p.usd_amount) FROM payments p JOIN grants g ON g.id = p.grant_id WHERE g.fiscal_year = b.fiscal_year AND g.program_area = b.program_area AND p.status = 'paid'),0) AS paid
    FROM budgets b WHERE b.fiscal_year = ? ORDER BY b.program_area`, fy);

  const upcomingPayments = all(`
    SELECT p.*, g.grant_number, g.title AS grant_title, o.legal_name AS org_name
    FROM payments p JOIN grants g ON g.id = p.grant_id JOIN organizations o ON o.id = g.org_id
    WHERE p.status IN ${PAYABLE} AND p.scheduled_date <= ?
    ORDER BY p.scheduled_date LIMIT 12`, addDays(T, 45));

  const reportsDue = all(`
    SELECT d.*, g.grant_number, g.title AS grant_title, o.legal_name AS org_name
    FROM deliverables d JOIN grants g ON g.id = d.grant_id JOIN organizations o ON o.id = g.org_id
    WHERE d.status NOT IN ('accepted','waived') AND d.due_date <= ?
    ORDER BY d.due_date LIMIT 12`, addDays(T, 45));

  const cashByMonth = all(`
    SELECT substr(p.scheduled_date,1,7) month,
           SUM(CASE WHEN p.status='paid' THEN p.usd_amount ELSE 0 END) paid,
           SUM(CASE WHEN p.status IN ${PAYABLE} THEN p.usd_amount ELSE 0 END) forecast
    FROM payments p JOIN grants g ON g.id = p.grant_id
    WHERE p.status != 'cancelled' AND p.scheduled_date >= ? AND p.scheduled_date <= ?
    GROUP BY month ORDER BY month`, `${fy}-01`, `${fy + 1}-12`);

  res.json({
    today: T, fiscalYear: fy,
    headline: {
      allocation, committed, pipeline, paid,
      uncommitted: allocation - committed,
      outstanding: committed - paid,
      activeGrants: one("SELECT COUNT(*) n FROM grants WHERE stage = 'active'")?.n ?? 0,
      openGrants: one("SELECT COUNT(*) n FROM grants WHERE stage NOT IN ('closed','declined','withdrawn')")?.n ?? 0,
      grantees: one("SELECT COUNT(DISTINCT org_id) n FROM grants WHERE stage NOT IN ('closed','declined','withdrawn')")?.n ?? 0,
    },
    findings: {
      blocker: findings.filter((f) => f.severity === 'blocker').length,
      warning: findings.filter((f) => f.severity === 'warning').length,
      advisory: findings.filter((f) => f.severity === 'advisory').length,
      top: findings.slice(0, 8),
    },
    stageCounts, byProgram, upcomingPayments, reportsDue, cashByMonth,
    tasks: all("SELECT t.*, g.grant_number FROM tasks t LEFT JOIN grants g ON g.id = t.grant_id WHERE t.status='open' ORDER BY COALESCE(t.due_date,'9999') LIMIT 8"),
    activity: all("SELECT a.*, g.grant_number FROM activity_log a LEFT JOIN grants g ON g.id = a.grant_id ORDER BY a.at DESC LIMIT 10"),
  });
});

// ------------------------------------------------------------ compliance ---
insight.get('/compliance', (req, res) => {
  const findings = evaluate();
  const bySeverity = { blocker: [], warning: [], advisory: [] };
  for (const f of findings) if (!f.waived) bySeverity[f.severity].push(f);
  res.json({
    findings,
    counts: {
      blocker: bySeverity.blocker.length,
      warning: bySeverity.warning.length,
      advisory: bySeverity.advisory.length,
      waived: findings.filter((f) => f.waived).length,
    },
    catalog: RULE_CATALOG.map(([code, title, detail]) => ({ code, title, detail })),
  });
});

/** Acknowledge a finding with a documented reason. The reason lands in the audit log. */
insight.post('/compliance/waive', (req, res) => {
  const { code, entityType, entityId, reason, expires_at } = req.body;
  if (!reason || reason.trim().length < 10) {
    return res.status(400).json({ error: 'A written reason of at least 10 characters is required.' });
  }
  const actor = actorOf(req);
  run(`INSERT INTO finding_waivers (code, entity_type, entity_id, reason, waived_by, waived_at, expires_at)
       VALUES (?,?,?,?,?,?,?)
       ON CONFLICT(code, entity_type, entity_id) DO UPDATE SET reason=excluded.reason, waived_by=excluded.waived_by, waived_at=excluded.waived_at, expires_at=excluded.expires_at`,
    code, entityType, Number(entityId), reason, actor, now(), expires_at ?? null);
  log({ actor, entityType, entityId: Number(entityId), grantId: req.body.grantId ?? null, action: 'finding_waived',
    summary: `Accepted the risk on ${code}: ${reason}`, detail: { code, expires_at: expires_at ?? null } });
  res.json({ ok: true });
});

insight.delete('/compliance/waive', (req, res) => {
  const { code, entityType, entityId } = req.body;
  run('DELETE FROM finding_waivers WHERE code = ? AND entity_type = ? AND entity_id = ?', code, entityType, Number(entityId));
  log({ actor: actorOf(req), entityType, entityId: Number(entityId), action: 'finding_unwaived', summary: `Re-opened ${code}` });
  res.json({ ok: true });
});

// ---------------------------------------------------- public benefit data ---
insight.get('/public-benefit', (req, res) => {
  const fy = Number(req.query.fy || todayISO().slice(0, 4));
  const grants = all(`
    SELECT g.*, o.legal_name AS org_name, o.country, o.city, o.state, o.website, o.mission
    FROM grants g JOIN organizations o ON o.id = g.org_id
    WHERE g.fiscal_year = ? AND g.stage NOT IN ('declined','withdrawn','intake','diligence')
    ORDER BY g.usd_amount DESC`, fy);

  const paidByGrant = new Map(all(`
    SELECT p.grant_id, COALESCE(SUM(p.usd_amount),0) paid FROM payments p
    WHERE p.status = 'paid' GROUP BY p.grant_id`).map((r) => [r.grant_id, r.paid]));

  const metrics = all(`
    SELECT m.*, g.grant_number, g.program_area, g.title AS grant_title, o.legal_name AS org_name
    FROM metrics m JOIN grants g ON g.id = m.grant_id JOIN organizations o ON o.id = g.org_id
    WHERE g.fiscal_year = ? AND m.reported_value IS NOT NULL
    ORDER BY g.program_area, m.name`, fy);

  const nonGrant = all('SELECT p.*, o.legal_name AS org_name FROM public_benefit_entries p LEFT JOIN organizations o ON o.id = p.org_id WHERE p.fiscal_year = ? ORDER BY p.usd_value DESC', fy);

  const byProgram = {};
  const byGeography = {};
  for (const g of grants) {
    byProgram[g.program_area] = (byProgram[g.program_area] || 0) + g.usd_amount;
    const key = placeLabel(g.country, g.state);
    byGeography[key] = (byGeography[key] || 0) + g.usd_amount;
  }

  const grantTotal = grants.reduce((s, g) => s + g.usd_amount, 0);
  const nonGrantTotal = nonGrant.reduce((s, e) => s + e.usd_value, 0);

  res.json({
    fiscalYear: fy,
    availableYears: all('SELECT DISTINCT fiscal_year fy FROM grants ORDER BY fy DESC').map((r) => r.fy),
    totals: {
      grantTotal, nonGrantTotal, combined: grantTotal + nonGrantTotal,
      granteeCount: new Set(grants.map((g) => g.org_id)).size,
      grantCount: grants.length,
      countries: new Set(grants.map((g) => g.country)).size,
      paid: grants.reduce((s, g) => s + (paidByGrant.get(g.id) ?? 0), 0),
    },
    byProgram: Object.entries(byProgram).map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value),
    byGeography: Object.entries(byGeography).map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value),
    grants: grants.map((g) => ({
      ...g, paid: paidByGrant.get(g.id) ?? 0,
      publishable: !!g.public_report_ok && g.publicity_consent === 'granted',
      consentIssue: g.publicity_consent !== 'granted',
    })),
    metrics, nonGrant,
    consentOutstanding: grants.filter((g) => g.publicity_consent === 'pending').length,
  });
});

insight.post('/public-benefit', (req, res) => {
  const b = req.body;
  const r = insert('public_benefit_entries', {
    fiscal_year: Number(b.fiscal_year), category: b.category, description: b.description,
    owning_team: b.owning_team ?? null, quantity: b.quantity ?? null, unit: b.unit ?? null,
    usd_value: Number(b.usd_value ?? 0), org_id: b.org_id ?? null, source: b.source ?? null,
    verified: b.verified ? 1 : 0, verified_by: b.verified ? actorOf(req) : null, updated_at: now(),
  });
  log({ actor: actorOf(req), entityType: 'public_benefit', entityId: Number(r.lastInsertRowid),
    action: 'pb_entry_added', summary: `FY${b.fiscal_year} ${b.category}: ${b.description}` });
  res.status(201).json(one('SELECT * FROM public_benefit_entries WHERE id = ?', Number(r.lastInsertRowid)));
});

// --------------------------------------------------------------- exports ---
const csv = (rows, cols) => {
  const esc = (v) => {
    if (v == null) return '';
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.map((c) => esc(c.label)).join(','),
    ...rows.map((r) => cols.map((c) => esc(typeof c.get === 'function' ? c.get(r) : r[c.key])).join(','))].join('\n');
};

insight.get('/export/:what.csv', (req, res) => {
  const { what } = req.params;
  const fy = req.query.fy ? Number(req.query.fy) : null;
  let body = '';
  let name = what;

  if (what === 'grants') {
    const rows = all(`SELECT g.*, o.legal_name org_name, o.ein, o.country,
        (SELECT COALESCE(SUM(usd_amount),0) FROM payments WHERE grant_id=g.id AND status='paid') paid
      FROM grants g JOIN organizations o ON o.id=g.org_id ${fy ? 'WHERE g.fiscal_year = ?' : ''} ORDER BY g.grant_number`, ...(fy ? [fy] : []));
    body = csv(rows, [
      { label: 'Grant number', key: 'grant_number' }, { label: 'Grantee', key: 'org_name' },
      { label: 'EIN', key: 'ein' }, { label: 'Country', key: 'country' }, { label: 'Title', key: 'title' },
      { label: 'Programme', key: 'program_area' }, { label: 'Type', key: 'grant_type' }, { label: 'Vehicle', key: 'vehicle' },
      { label: 'Amount', key: 'amount' }, { label: 'Currency', key: 'currency' }, { label: 'USD amount', key: 'usd_amount' },
      { label: 'Paid to date', key: 'paid' }, { label: 'Stage', key: 'stage' }, { label: 'Fiscal year', key: 'fiscal_year' },
      { label: 'Period start', key: 'period_start' }, { label: 'Period end', key: 'period_end' },
      { label: 'GL account', key: 'gl_account' }, { label: 'Cost centre', key: 'cost_center' },
      { label: 'Expenditure responsibility', get: (r) => (r.requires_er ? 'Yes' : 'No') },
      { label: 'Equivalency determination', get: (r) => (r.requires_ed ? 'Yes' : 'No') },
      { label: 'Publicity consent', key: 'publicity_consent' },
    ]);
  } else if (what === 'payments') {
    const rows = all(`SELECT p.*, g.grant_number, g.program_area, g.fiscal_year, o.legal_name org_name, o.ein
      FROM payments p JOIN grants g ON g.id=p.grant_id JOIN organizations o ON o.id=g.org_id
      ${fy ? 'WHERE g.fiscal_year = ?' : ''} ORDER BY p.scheduled_date`, ...(fy ? [fy] : []));
    body = csv(rows, [
      { label: 'Grant number', key: 'grant_number' }, { label: 'Grantee', key: 'org_name' }, { label: 'EIN', key: 'ein' },
      { label: 'Installment', key: 'installment_no' }, { label: 'Scheduled', key: 'scheduled_date' },
      { label: 'Amount', key: 'amount' }, { label: 'Currency', key: 'currency' }, { label: 'USD', key: 'usd_amount' },
      { label: 'Status', key: 'status' }, { label: 'Paid date', key: 'paid_date' }, { label: 'Method', key: 'method' },
      { label: 'Reference', key: 'reference' }, { label: 'GL period', key: 'gl_period' },
      { label: 'Reconciled', get: (r) => (r.reconciled_at ? r.reconciled_at.slice(0, 10) : '') },
      { label: 'Programme', key: 'program_area' }, { label: 'Fiscal year', key: 'fiscal_year' },
    ]);
  } else if (what === 'deliverables') {
    const rows = all(`SELECT d.*, g.grant_number, o.legal_name org_name FROM deliverables d
      JOIN grants g ON g.id=d.grant_id JOIN organizations o ON o.id=g.org_id ORDER BY d.due_date`);
    body = csv(rows, [
      { label: 'Grant number', key: 'grant_number' }, { label: 'Grantee', key: 'org_name' },
      { label: 'Deliverable', key: 'title' }, { label: 'Kind', key: 'kind' }, { label: 'Due', key: 'due_date' },
      { label: 'Status', key: 'status' }, { label: 'Received', key: 'received_at' },
      { label: 'Reviewed by', key: 'reviewed_by' }, { label: 'Reviewed', key: 'reviewed_at' },
    ]);
  } else if (what === 'findings') {
    const rows = evaluate();
    body = csv(rows, [
      { label: 'Severity', key: 'severity' }, { label: 'Code', key: 'code' }, { label: 'Finding', key: 'title' },
      { label: 'Detail', key: 'detail' }, { label: 'Remedy', key: 'remedy' },
      { label: 'Grants', get: (r) => r.affects.map((a) => a.grantNumber).join(' ') },
      { label: 'Grantee', key: 'orgName' }, { label: 'Due', key: 'dueDate' },
      { label: 'Waived', get: (r) => (r.waived ? `Yes — ${r.waiveReason}` : 'No') },
    ]);
  } else if (what === 'audit-log') {
    const rows = all('SELECT a.*, g.grant_number FROM activity_log a LEFT JOIN grants g ON g.id=a.grant_id ORDER BY a.at DESC');
    body = csv(rows, [
      { label: 'Timestamp', key: 'at' }, { label: 'Actor', key: 'actor' }, { label: 'Grant', key: 'grant_number' },
      { label: 'Entity', key: 'entity_type' }, { label: 'Entity id', key: 'entity_id' },
      { label: 'Action', key: 'action' }, { label: 'Summary', key: 'summary' }, { label: 'Detail', key: 'detail' },
    ]);
  } else if (what === 'applications') {
    const rows = all(`SELECT a.*,
        (SELECT COUNT(*) FROM outreach_drafts d WHERE d.application_id = a.id AND d.status = 'approved') letters_sent,
        (SELECT COUNT(*) FROM outreach_drafts d WHERE d.application_id = a.id AND d.status = 'draft') letters_waiting
      FROM applications a ${fy ? 'WHERE a.fiscal_year = ?' : ''} ORDER BY a.submitted_at`, ...(fy ? [fy] : []));
    body = csv(rows, [
      { label: 'Reference', key: 'ref' }, { label: 'Received', get: (r) => r.submitted_at.slice(0, 10) },
      { label: 'Applicant', key: 'org_name' }, { label: 'Stated type', key: 'stated_org_type' },
      { label: 'Stated EIN', key: 'stated_ein' }, { label: 'Fiscal sponsor', key: 'fiscal_sponsor_name' },
      { label: 'Country', key: 'country' }, { label: 'State', key: 'state' }, { label: 'City', key: 'city' },
      { label: 'Project', key: 'project_title' }, { label: 'Programme', key: 'program_area' },
      { label: 'Asked', key: 'amount_requested' }, { label: 'Currency', key: 'currency' },
      { label: 'Months', key: 'period_months' }, { label: 'Round', key: 'round' },
      { label: 'Round changed', get: (r) => (r.round_changed_at ?? '').slice(0, 10) },
      { label: 'Decline reason', key: 'decline_reason' },
      { label: 'Letters sent', key: 'letters_sent' }, { label: 'Letters waiting', key: 'letters_waiting' },
      { label: 'Became grant', get: (r) => (r.grant_id ? 'Yes' : 'No') },
      /* Everything the applicant told us is unverified until diligence runs,
         and a register that does not say so invites somebody to treat a
         self-reported EIN as a checked one. */
      { label: 'Verified', get: () => 'No — self-reported until diligence runs' },
    ]);
  } else if (what === 'employee-giving') {
    const rows = all(`SELECT * FROM employee_gifts ${fy ? 'WHERE fiscal_year = ?' : ''} ORDER BY occurred_at`, ...(fy ? [fy] : []));
    body = csv(rows, [
      { label: 'Reference', key: 'ref' }, { label: 'Employee', key: 'staff_name' },
      { label: 'Fiscal year', key: 'fiscal_year' }, { label: 'Kind', key: 'kind' },
      { label: 'Organisation', key: 'org_name' }, { label: 'EIN', key: 'org_ein' },
      { label: 'Organisation type', key: 'org_kind' },
      { label: 'Given', key: 'amount_usd' }, { label: 'Hours', key: 'hours' },
      { label: 'Benefit received', key: 'benefit_received' }, { label: 'Occurred', key: 'occurred_at' },
      { label: 'Receipt', key: 'receipt_ref' },
      { label: 'Match status', key: 'match_status' }, { label: 'Matched', key: 'match_amount_usd' },
      { label: 'Decided', get: (r) => (r.match_decided_at ?? '').slice(0, 10) },
      { label: 'Decided by', key: 'match_decided_by' }, { label: 'Basis or reason', key: 'match_note' },
      { label: 'Paid', get: (r) => (r.paid_at ?? '').slice(0, 10) },
    ]);
  } else {
    return res.status(404).json({ error: 'unknown export' });
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${name}${fy ? `-fy${fy}` : ''}-${todayISO()}.csv"`);
  res.send(body);
});

/**
 * The audit pack for one grant: everything a reviewer would ask for, in the
 * order they would ask for it.
 */
insight.get('/grants/:id/audit-pack', (req, res) => {
  const id = Number(req.params.id);
  const g = one('SELECT * FROM grants WHERE id = ?', id);
  if (!g) return res.status(404).json({ error: 'not found' });
  const org = one('SELECT * FROM organizations WHERE id = ?', g.org_id);
  const checks = all('SELECT * FROM diligence_checks WHERE org_id = ? ORDER BY check_type', g.org_id);
  const required = requiredChecks(org, [g]);
  const payments = all('SELECT * FROM payments WHERE grant_id = ? ORDER BY installment_no', id);
  const deliverables = all('SELECT * FROM deliverables WHERE grant_id = ? ORDER BY due_date', id);
  const approvals = all('SELECT * FROM approvals WHERE grant_id = ?', id);
  const agreement = one('SELECT * FROM agreements WHERE grant_id = ? ORDER BY id DESC LIMIT 1', id);
  const documents = all("SELECT * FROM documents WHERE grant_id = ? OR (entity_type='organization' AND entity_id = ?) ORDER BY uploaded_at", id, g.org_id);
  const activity = all('SELECT * FROM activity_log WHERE grant_id = ? ORDER BY at', id);

  const money = (n) => (n ?? 0).toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  const tick = (ok) => (ok ? '[x]' : '[ ]');
  // The pack is read by auditors and finance partners, not by the database:
  // enum values get their labels before they go in.
  const cap = (v) => {
    const t = String(v ?? '').replace(/_/g, ' ');
    return t.charAt(0).toUpperCase() + t.slice(1);
  };
  const ROLE = { legal: 'Legal', finance: 'Finance', tax: 'Tax', communications: 'Communications', conflicts: 'Conflicts', executive: 'Executive' };
  const METHOD = { ach: 'ACH', wire: 'Wire', check: 'Check', daf_grant: 'DAF grant' };
  const VEHICLE = {
    direct: 'Direct',
    daf: 'Donor-advised fund',
    fiscal_sponsor: 'Fiscal sponsor',
    intermediary: 'Intermediary / regrant',
  };
  const L = [];
  L.push(`# Audit pack — ${g.grant_number}`, '');
  L.push(`Generated ${fmtDate(todayISO())} by ${actorOf(req)}.`, '');
  L.push('## 1. Grant', '');
  L.push(`| | |`, `|---|---|`);
  L.push(`| Grant number | ${g.grant_number} |`);
  L.push(`| Grantee | ${org.legal_name}${org.ein ? ` (EIN ${org.ein})` : org.registration_id ? ` (reg. ${org.registration_id})` : ''} |`);
  L.push(`| Title | ${g.title} |`);
  L.push(`| Programme | ${g.program_area} |`);
  L.push(`| Amount | ${g.currency} ${g.amount.toLocaleString()}${g.currency !== 'USD' ? ` (${money(g.usd_amount)} at ${g.fx_rate})` : ''} |`);
  L.push(`| Vehicle | ${VEHICLE[g.vehicle] ?? g.vehicle.replace(/_/g, ' ')} |`);
  L.push(`| Period | ${fmtDate(g.period_start)} – ${fmtDate(g.period_end)} |`);
  L.push(`| Stage | ${cap(g.stage)} |`);
  L.push(`| GL account / cost centre | ${g.gl_account} / ${g.cost_center} |`);
  L.push(`| Expenditure responsibility | ${g.requires_er ? 'Yes' : 'No'} |`);
  L.push(`| Equivalency determination | ${g.requires_ed ? 'Yes' : 'No'} |`);
  L.push('', `**Charitable purpose.** ${g.purpose_statement || '—'}`, '');

  L.push('## 2. Diligence', '');
  for (const t of required) {
    const c = checks.filter((x) => x.check_type === t).sort((a, b) => String(b.performed_at).localeCompare(String(a.performed_at)))[0];
    L.push(`- ${tick(c && c.status === 'passed')} **${CHECK_LABELS[t] ?? t.replace(/_/g, ' ')}** — ${c ? `${cap(c.status)}, ${fmtDate(c.performed_at)}${c.expires_at ? `, expires ${fmtDate(c.expires_at)}` : ''}${c.performed_by ? `, by ${c.performed_by}` : ''}` : 'not on file'}`);
    if (c?.result_summary) L.push(`  > ${c.result_summary}`);
  }
  if (g.coi_disclosed) {
    L.push('', `- ${tick(!!g.coi_cleared_at)} **Conflict of interest** — ${g.coi_description}`);
    L.push(`  > ${g.coi_cleared_at ? `Cleared ${fmtDate(g.coi_cleared_at)} by ${g.coi_cleared_by}` : 'NOT CLEARED'}`);
  }

  L.push('', '## 3. Internal review', '');
  L.push('| Role | Status | Reviewer | Requested | Responded |', '|---|---|---|---|---|');
  for (const a of approvals) L.push(`| ${ROLE[a.role] ?? cap(a.role)} | ${cap(a.status)} | ${a.reviewer || '—'} | ${a.requested_at ? fmtDate(a.requested_at) : '—'} | ${a.responded_at ? fmtDate(a.responded_at) : '—'} |`);

  L.push('', '## 4. Agreement', '');
  if (agreement) {
    L.push(`- Status: **${cap(agreement.status)}**`);
    L.push(`- Template: ${agreement.template_version ? `v${agreement.template_version}` : '—'}`);
    L.push(`- Drafted ${fmtDate(agreement.drafted_at)} · sent ${fmtDate(agreement.sent_at)} · grantee signed ${fmtDate(agreement.grantee_signed_at)} · countersigned ${fmtDate(agreement.anthropic_signed_at)}`);
    L.push(`- Effective ${fmtDate(agreement.effective_date)}`);
    L.push(`- ER clauses included: ${agreement.includes_er_terms ? 'Yes' : 'No'}`);
    if (agreement.special_terms) L.push(`- Special terms: ${agreement.special_terms}`);
  } else L.push('_No agreement on file._');

  L.push('', '## 5. Disbursements', '');
  L.push('| # | Scheduled | Amount | Status | Paid | Method | Reference | Reconciled |', '|---|---|---|---|---|---|---|---|');
  for (const p of payments) {
    L.push(`| ${p.installment_no} | ${fmtDate(p.scheduled_date)} | ${money(p.usd_amount)} | ${cap(p.status)} | ${p.paid_date ? fmtDate(p.paid_date) : '—'} | ${p.method ? METHOD[p.method] ?? cap(p.method) : '—'} | ${p.reference || '—'} | ${p.reconciled_at ? fmtDate(p.reconciled_at) : '—'} |`);
  }
  const totalPaid = payments.filter((p) => p.status === 'paid').reduce((s, p) => s + p.usd_amount, 0);
  L.push('', `**Committed** ${money(g.usd_amount)} · **Paid** ${money(totalPaid)} · **Outstanding** ${money(g.usd_amount - totalPaid)}`);

  L.push('', '## 6. Reporting', '');
  L.push('| Deliverable | Due | Status | Received | Reviewed by |', '|---|---|---|---|---|');
  for (const d of deliverables) L.push(`| ${d.title} | ${fmtDate(d.due_date)} | ${cap(d.status)} | ${d.received_at ? fmtDate(d.received_at) : '—'} | ${d.reviewed_by || '—'} |`);

  L.push('', '## 7. Documents', '');
  for (const dd of documents) L.push(`- ${tick(!!dd.is_audit_evidence)} ${cap(dd.doc_type)} — ${dd.title} (${dd.filename || 'no file'}), filed ${fmtDate(dd.uploaded_at)}, retain until ${fmtDate(dd.retention_until)}`);

  L.push('', '## 8. Full activity trail', '');
  for (const a of activity) L.push(`- ${a.at.slice(0, 16).replace('T', ' ')} · ${a.actor} · ${a.summary}`);

  L.push('', '---', '', '_Synthetic demonstration data. Generated by the grants management system._');

  res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${g.grant_number}-audit-pack.md"`);
  res.send(L.join('\n'));
});
