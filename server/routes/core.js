import { Router } from 'express';
import { all, one, insert, update, run, now } from '../db.js';
import { log, diff, actorOf } from '../lib/audit.js';
import { evaluate, blockersFor, findingsFor, requiredApprovals, requiredChecks } from '../lib/rules.js';
import { TEMPLATES, render, suggestTemplate } from '../lib/templates.js';
import { todayISO } from '../lib/dates.js';

export const core = Router();

const STAGES = ['intake', 'diligence', 'approval', 'agreement', 'active', 'closeout', 'closed'];

/** Everything the client needs to render pickers and chrome, in one call. */
core.get('/bootstrap', (req, res) => {
  res.json({
    today: todayISO(),
    me: one("SELECT * FROM staff WHERE department = 'Public Benefit' ORDER BY id LIMIT 1"),
    staff: all('SELECT * FROM staff WHERE is_active = 1 ORDER BY department, name'),
    organizations: all('SELECT id, legal_name, ein, org_type, country, city, state, is_fiscal_sponsor, is_daf_sponsor, payment_method, risk_tier, financial_health FROM organizations ORDER BY legal_name'),
    programAreas: all('SELECT DISTINCT program_area AS name FROM budgets ORDER BY name').map((r) => r.name),
    fiscalYears: all('SELECT DISTINCT fiscal_year AS fy FROM grants ORDER BY fy DESC').map((r) => r.fy),
    templates: all('SELECT id, code, name, version, description, requires_legal_review FROM agreement_templates WHERE is_active = 1 ORDER BY name'),
    stages: STAGES,
  });
});

// ---------------------------------------------------------------- grants ---
core.get('/grants', (req, res) => {
  const rows = all(`
    SELECT g.*, o.legal_name AS org_name, o.country, o.org_type, o.city, o.state,
           (SELECT COALESCE(SUM(p.usd_amount),0) FROM payments p WHERE p.grant_id = g.id AND p.status = 'paid') AS paid_amount,
           (SELECT COUNT(*) FROM deliverables d WHERE d.grant_id = g.id AND d.status NOT IN ('accepted','waived')) AS open_deliverables,
           (SELECT MIN(p.scheduled_date) FROM payments p WHERE p.grant_id = g.id AND p.status IN ('scheduled','pending_conditions','approved','submitted')) AS next_payment_date
    FROM grants g JOIN organizations o ON o.id = g.org_id
    ORDER BY g.fiscal_year DESC, g.grant_number DESC`);
  const findings = evaluate();
  const index = new Map();
  for (const f of findings) {
    for (const a of f.affects.length ? f.affects : [{ grantId: f.grantId }]) {
      if (a.grantId == null) continue;
      if (!index.has(a.grantId)) index.set(a.grantId, { blocker: 0, warning: 0, advisory: 0 });
      if (!f.waived) index.get(a.grantId)[f.severity] += 1;
    }
  }
  res.json(rows.map((g) => ({ ...g, findings: index.get(g.id) || { blocker: 0, warning: 0, advisory: 0 } })));
});

core.get('/grants/:id', (req, res) => {
  const id = Number(req.params.id);
  const g = one('SELECT * FROM grants WHERE id = ?', id);
  if (!g) return res.status(404).json({ error: 'not found' });
  const org = one('SELECT * FROM organizations WHERE id = ?', g.org_id);
  res.json({
    grant: g,
    organization: org,
    contact: one('SELECT * FROM contacts WHERE org_id = ? ORDER BY is_primary DESC LIMIT 1', g.org_id),
    sponsor: g.fiscal_sponsor_id ? one('SELECT * FROM organizations WHERE id = ?', g.fiscal_sponsor_id) : null,
    dafSponsor: g.daf_sponsor_id ? one('SELECT * FROM organizations WHERE id = ?', g.daf_sponsor_id) : null,
    payments: all('SELECT * FROM payments WHERE grant_id = ? ORDER BY installment_no', id),
    deliverables: all('SELECT * FROM deliverables WHERE grant_id = ? ORDER BY due_date', id),
    approvals: all('SELECT * FROM approvals WHERE grant_id = ? ORDER BY role', id),
    conditions: all('SELECT * FROM conditions WHERE grant_id = ? ORDER BY id', id),
    agreement: one('SELECT * FROM agreements WHERE grant_id = ? ORDER BY id DESC LIMIT 1', id),
    documents: all('SELECT * FROM documents WHERE grant_id = ? ORDER BY uploaded_at DESC', id),
    metrics: all('SELECT * FROM metrics WHERE grant_id = ? ORDER BY id', id),
    communications: all('SELECT * FROM communications WHERE grant_id = ? ORDER BY occurred_at DESC', id),
    diligence: all('SELECT * FROM diligence_checks WHERE org_id = ? ORDER BY check_type', g.org_id),
    activity: all('SELECT * FROM activity_log WHERE grant_id = ? ORDER BY at DESC LIMIT 100', id),
    findings: findingsFor(id),
    requiredApprovals: requiredApprovals(g),
    requiredChecks: requiredChecks(org, [g]),
    suggestedTemplate: suggestTemplate(g, org),
  });
});

core.post('/grants', (req, res) => {
  const b = req.body;
  const actor = actorOf(req);
  const fy = b.fiscal_year || Number(todayISO().slice(0, 4));
  const seq = (one('SELECT COUNT(*) n FROM grants WHERE fiscal_year = ?', fy)?.n ?? 0) + 1;
  const number = `GR-${fy}-${String(seq).padStart(4, '0')}`;
  const fx = Number(b.fx_rate ?? 1);
  const amount = Number(b.amount ?? 0);
  const r = insert('grants', {
    grant_number: number, org_id: b.org_id, title: b.title, program_area: b.program_area,
    grant_type: b.grant_type || 'project_support', purpose_statement: b.purpose_statement ?? null,
    amount, currency: b.currency || 'USD', fx_rate: fx, usd_amount: Math.round(amount * fx),
    vehicle: b.vehicle || 'direct', daf_sponsor_id: b.daf_sponsor_id ?? null,
    fiscal_sponsor_id: b.fiscal_sponsor_id ?? null, stage: b.stage || 'intake', fiscal_year: fy,
    period_start: b.period_start ?? null, period_end: b.period_end ?? null,
    gl_account: b.gl_account || '6820 · Charitable Contributions', cost_center: b.cost_center || 'CC-PB-100',
    is_multi_year: b.is_multi_year ? 1 : 0, is_restricted: b.grant_type === 'general_operating' ? 0 : 1,
    requires_er: b.requires_er ? 1 : 0, requires_ed: b.requires_ed ? 1 : 0,
    coi_disclosed: b.coi_disclosed ? 1 : 0, coi_description: b.coi_description ?? null,
    benefits_received: b.benefits_fmv ? 1 : 0, benefits_description: b.benefits_description ?? null,
    benefits_fmv: Number(b.benefits_fmv ?? 0),
    publicity_consent: b.publicity_consent || 'pending', public_report_ok: 1,
    program_officer: b.program_officer ?? null, grants_manager: actor,
    requested_at: b.requested_at || todayISO(), created_at: now(), updated_at: now(),
  });
  const id = Number(r.lastInsertRowid);
  const g = one('SELECT * FROM grants WHERE id = ?', id);
  for (const role of requiredApprovals(g)) {
    insert('approvals', { grant_id: id, role, reviewer: null, status: 'not_started', sla_days: 5, required: 1 });
  }
  log({ actor, entityType: 'grant', entityId: id, grantId: id, action: 'created', summary: `${number} created — ${b.title}` });
  res.status(201).json({ id, grant_number: number });
});

core.patch('/grants/:id', (req, res) => {
  const id = Number(req.params.id);
  const before = one('SELECT * FROM grants WHERE id = ?', id);
  if (!before) return res.status(404).json({ error: 'not found' });
  const actor = actorOf(req);
  const allowed = ['title','program_area','grant_type','purpose_statement','amount','currency','fx_rate','vehicle',
    'daf_sponsor_id','fiscal_sponsor_id','fiscal_year','period_start','period_end','gl_account','cost_center',
    'is_multi_year','is_restricted','requires_er','requires_ed','coi_disclosed','coi_description','coi_cleared_at',
    'coi_cleared_by','benefits_received','benefits_description','benefits_fmv','publicity_consent','public_report_ok',
    'program_officer','declined_reason','closeout_note'];
  const patch = {};
  for (const k of allowed) if (k in req.body) patch[k] = req.body[k];
  if ('amount' in patch || 'fx_rate' in patch) {
    const amount = Number(patch.amount ?? before.amount);
    const fx = Number(patch.fx_rate ?? before.fx_rate);
    patch.usd_amount = Math.round(amount * fx);
  }
  if (patch.benefits_fmv != null) patch.benefits_received = Number(patch.benefits_fmv) > 0 ? 1 : 0;
  patch.updated_at = now();
  update('grants', id, patch);
  const changed = diff(before, patch);
  delete changed.updated_at;
  if (Object.keys(changed).length) {
    log({ actor, entityType: 'grant', entityId: id, grantId: id, action: 'updated',
      summary: `Updated ${Object.keys(changed).join(', ')}`, detail: changed });
  }
  res.json(one('SELECT * FROM grants WHERE id = ?', id));
});

/**
 * Stage transition. Advancing into agreement/active is gated on there being no
 * unwaived blockers — this is the one place the rules engine actually says no.
 */
core.post('/grants/:id/stage', (req, res) => {
  const id = Number(req.params.id);
  const g = one('SELECT * FROM grants WHERE id = ?', id);
  if (!g) return res.status(404).json({ error: 'not found' });
  const { stage, reason, force } = req.body;
  const actor = actorOf(req);
  const gated = ['agreement', 'active'].includes(stage);
  if (gated && !force) {
    const blockers = blockersFor(id);
    if (blockers.length) {
      return res.status(409).json({
        error: 'blocked',
        message: `${blockers.length} blocker${blockers.length === 1 ? '' : 's'} must be cleared or waived before moving to ${stage}.`,
        blockers,
      });
    }
  }
  const patch = { stage, updated_at: now() };
  if (stage === 'closed') { patch.closed_at = todayISO(); if (reason) patch.closeout_note = reason; }
  if (stage === 'declined') { patch.decision_at = todayISO(); if (reason) patch.declined_reason = reason; }
  if (stage === 'active' && !g.decision_at) patch.decision_at = todayISO();
  update('grants', id, patch);
  log({ actor, entityType: 'grant', entityId: id, grantId: id, action: 'stage_changed',
    summary: `Stage ${g.stage} → ${stage}${force ? ' (blockers overridden)' : ''}${reason ? `: ${reason}` : ''}`,
    detail: { from: g.stage, to: stage, forced: !!force, reason: reason ?? null } });
  res.json(one('SELECT * FROM grants WHERE id = ?', id));
});

// --------------------------------------------------------- organizations ---
core.get('/organizations', (req, res) => {
  const rows = all(`
    SELECT o.*,
      (SELECT COUNT(*) FROM grants g WHERE g.org_id = o.id) AS grant_count,
      (SELECT COALESCE(SUM(g.usd_amount),0) FROM grants g WHERE g.org_id = o.id AND g.stage NOT IN ('declined','withdrawn')) AS total_committed,
      (SELECT COALESCE(SUM(p.usd_amount),0) FROM payments p JOIN grants g ON g.id = p.grant_id WHERE g.org_id = o.id AND p.status = 'paid') AS total_paid
    FROM organizations o ORDER BY o.legal_name`);
  const findings = evaluate().filter((f) => f.entityType === 'organization' && !f.waived);
  const byOrg = new Map();
  for (const f of findings) {
    if (!byOrg.has(f.entityId)) byOrg.set(f.entityId, []);
    byOrg.get(f.entityId).push(f);
  }
  res.json(rows.map((o) => {
    const fs = byOrg.get(o.id) || [];
    const openGrants = all("SELECT * FROM grants WHERE org_id = ? AND stage NOT IN ('closed','declined','withdrawn')", o.id);
    return {
      ...o,
      findings: { blocker: fs.filter((f) => f.severity === 'blocker').length, warning: fs.filter((f) => f.severity === 'warning').length },
      diligence_status: fs.some((f) => f.severity === 'blocker') ? 'blocked' : fs.length ? 'attention' : openGrants.length ? 'cleared' : 'none',
    };
  }));
});

core.get('/organizations/:id', (req, res) => {
  const id = Number(req.params.id);
  const org = one('SELECT * FROM organizations WHERE id = ?', id);
  if (!org) return res.status(404).json({ error: 'not found' });
  const grants = all('SELECT * FROM grants WHERE org_id = ? ORDER BY fiscal_year DESC', id);
  res.json({
    organization: org,
    contacts: all('SELECT * FROM contacts WHERE org_id = ? ORDER BY is_primary DESC', id),
    grants,
    checks: all('SELECT * FROM diligence_checks WHERE org_id = ? ORDER BY check_type, performed_at DESC', id),
    documents: all("SELECT * FROM documents WHERE entity_type = 'organization' AND entity_id = ? ORDER BY uploaded_at DESC", id),
    communications: all('SELECT * FROM communications WHERE org_id = ? ORDER BY occurred_at DESC LIMIT 50', id),
    requiredChecks: requiredChecks(org, grants.filter((g) => !['closed', 'declined', 'withdrawn'].includes(g.stage))),
    sponsor: org.fiscal_sponsor_id ? one('SELECT * FROM organizations WHERE id = ?', org.fiscal_sponsor_id) : null,
    findings: evaluate().filter((f) => f.entityType === 'organization' && f.entityId === id),
  });
});

core.post('/organizations', (req, res) => {
  const b = req.body;
  const r = insert('organizations', {
    legal_name: b.legal_name, dba: b.dba ?? null, ein: b.ein ?? null, registration_id: b.registration_id ?? null,
    org_type: b.org_type || 'public_charity', foundation_status: b.foundation_status ?? null,
    website: b.website ?? null, mission: b.mission ?? null, country: b.country || 'US',
    city: b.city ?? null, state: b.state ?? null, address: b.address ?? null, postal_code: b.postal_code ?? null,
    is_fiscal_sponsor: b.is_fiscal_sponsor ? 1 : 0, is_daf_sponsor: b.is_daf_sponsor ? 1 : 0,
    fiscal_sponsor_id: b.fiscal_sponsor_id ?? null, risk_tier: b.risk_tier || 'standard',
    payment_method: b.payment_method ?? null, created_at: now(), updated_at: now(),
  });
  const id = Number(r.lastInsertRowid);
  log({ actor: actorOf(req), entityType: 'organization', entityId: id, action: 'created', summary: `Grantee record created — ${b.legal_name}` });
  res.status(201).json({ id });
});

core.patch('/organizations/:id', (req, res) => {
  const id = Number(req.params.id);
  const before = one('SELECT * FROM organizations WHERE id = ?', id);
  if (!before) return res.status(404).json({ error: 'not found' });
  const allowed = ['legal_name','dba','ein','registration_id','org_type','foundation_status','website','mission',
    'country','city','state','address','postal_code','is_fiscal_sponsor','is_daf_sponsor','fiscal_sponsor_id',
    'risk_tier','financial_health','fh_fiscal_year','fh_total_revenue','fh_total_expenses','fh_net_assets',
    'fh_months_reserve','fh_program_ratio','fh_audit_opinion','fh_going_concern','payment_method','notes'];
  const patch = {};
  for (const k of allowed) if (k in req.body) patch[k] = req.body[k];
  patch.updated_at = now();
  update('organizations', id, patch);
  const changed = diff(before, patch); delete changed.updated_at;
  if (Object.keys(changed).length) {
    log({ actor: actorOf(req), entityType: 'organization', entityId: id, action: 'updated',
      summary: `${before.legal_name}: updated ${Object.keys(changed).join(', ')}`, detail: changed });
  }
  res.json(one('SELECT * FROM organizations WHERE id = ?', id));
});

/** Record a diligence check result. */
core.post('/organizations/:id/checks', (req, res) => {
  const orgId = Number(req.params.id);
  const org = one('SELECT * FROM organizations WHERE id = ?', orgId);
  if (!org) return res.status(404).json({ error: 'not found' });
  const b = req.body;
  const actor = actorOf(req);
  const r = insert('diligence_checks', {
    org_id: orgId, check_type: b.check_type, status: b.status || 'passed',
    performed_at: b.performed_at || todayISO(), performed_by: b.performed_by || actor,
    expires_at: b.expires_at ?? null, result_summary: b.result_summary ?? null,
    reference: b.reference ?? null, notes: b.notes ?? null, created_at: now(),
  });
  log({ actor, entityType: 'organization', entityId: orgId, action: 'diligence_recorded',
    summary: `${org.legal_name}: ${b.check_type} recorded as ${b.status || 'passed'}`,
    detail: { check_type: b.check_type, status: b.status, expires_at: b.expires_at ?? null } });
  res.status(201).json({ id: Number(r.lastInsertRowid) });
});

// ------------------------------------------------------------ agreements ---
core.get('/templates', (req, res) => res.json(all('SELECT * FROM agreement_templates ORDER BY name')));

/** Render a template against a grant without saving — the drafting preview. */
core.post('/grants/:id/agreement/preview', (req, res) => {
  const id = Number(req.params.id);
  const g = one('SELECT * FROM grants WHERE id = ?', id);
  if (!g) return res.status(404).json({ error: 'not found' });
  const org = one('SELECT * FROM organizations WHERE id = ?', g.org_id);
  const code = req.body.code || suggestTemplate(g, org);
  const row = one('SELECT * FROM agreement_templates WHERE code = ?', code);
  if (!row) return res.status(404).json({ error: 'template not found' });
  const { body, unresolved } = render(row, {
    grant: g, org,
    contact: one('SELECT * FROM contacts WHERE org_id = ? ORDER BY is_primary DESC LIMIT 1', g.org_id),
    payments: all("SELECT * FROM payments WHERE grant_id = ? AND status != 'cancelled' ORDER BY installment_no", id),
    deliverables: all('SELECT * FROM deliverables WHERE grant_id = ? ORDER BY due_date', id),
    today: todayISO(),
  });
  res.json({ code, name: row.name, version: row.version, requires_legal_review: !!row.requires_legal_review, body, unresolved });
});

/** Commit the rendered draft to the grant file. */
core.post('/grants/:id/agreement', (req, res) => {
  const id = Number(req.params.id);
  const g = one('SELECT * FROM grants WHERE id = ?', id);
  if (!g) return res.status(404).json({ error: 'not found' });
  const actor = actorOf(req);
  const tplRow = req.body.code ? one('SELECT * FROM agreement_templates WHERE code = ?', req.body.code) : null;
  const existing = one('SELECT * FROM agreements WHERE grant_id = ? ORDER BY id DESC LIMIT 1', id);
  const fields = {
    template_id: tplRow?.id ?? existing?.template_id ?? null,
    template_version: tplRow?.version ?? existing?.template_version ?? null,
    status: req.body.status || 'drafting',
    drafted_at: req.body.drafted_at ?? existing?.drafted_at ?? todayISO(),
    sent_at: req.body.sent_at ?? existing?.sent_at ?? null,
    grantee_signed_at: req.body.grantee_signed_at ?? existing?.grantee_signed_at ?? null,
    anthropic_signed_at: req.body.anthropic_signed_at ?? existing?.anthropic_signed_at ?? null,
    effective_date: req.body.effective_date ?? existing?.effective_date ?? null,
    special_terms: req.body.special_terms ?? existing?.special_terms ?? null,
    includes_er_terms: (req.body.includes_er_terms ?? (tplRow?.code === 'GA-ER')) ? 1 : 0,
    body_snapshot: req.body.body ?? existing?.body_snapshot ?? null,
    updated_at: now(),
  };
  if (fields.grantee_signed_at && fields.anthropic_signed_at && fields.status !== 'terminated') fields.status = 'executed';
  else if (fields.grantee_signed_at || fields.anthropic_signed_at) {
    if (fields.status === 'sent') fields.status = 'partially_executed';
  }
  let agreementId;
  if (existing) { update('agreements', existing.id, fields); agreementId = existing.id; }
  else { agreementId = Number(insert('agreements', { grant_id: id, created_at: now(), ...fields }).lastInsertRowid); }
  log({ actor, entityType: 'agreement', entityId: agreementId, grantId: id, action: 'agreement_updated',
    summary: `Agreement ${fields.status.replace(/_/g, ' ')}${tplRow ? ` (${tplRow.code} v${tplRow.version})` : ''}`,
    detail: diff(existing || {}, fields) });
  res.json(one('SELECT * FROM agreements WHERE id = ?', agreementId));
});

// ------------------------------------------------------------- approvals ---
core.post('/approvals/:id', (req, res) => {
  const id = Number(req.params.id);
  const before = one('SELECT * FROM approvals WHERE id = ?', id);
  if (!before) return res.status(404).json({ error: 'not found' });
  const actor = actorOf(req);
  const patch = {};
  for (const k of ['status', 'reviewer', 'comments', 'sla_days']) if (k in req.body) patch[k] = req.body[k];
  if (patch.status === 'pending' && !before.requested_at) patch.requested_at = now();
  if (['approved', 'rejected', 'changes_requested', 'not_applicable'].includes(patch.status)) patch.responded_at = now();
  update('approvals', id, patch);
  const g = one('SELECT grant_number FROM grants WHERE id = ?', before.grant_id);
  log({ actor, entityType: 'approval', entityId: id, grantId: before.grant_id, action: 'approval_updated',
    summary: `${before.role} review on ${g?.grant_number}: ${before.status.replace(/_/g, ' ')} → ${(patch.status || before.status).replace(/_/g, ' ')}`,
    detail: diff(before, patch) });
  res.json(one('SELECT * FROM approvals WHERE id = ?', id));
});

core.post('/grants/:id/approvals', (req, res) => {
  const grantId = Number(req.params.id);
  const role = req.body.role;
  const existing = one('SELECT * FROM approvals WHERE grant_id = ? AND role = ?', grantId, role);
  if (existing) return res.json(existing);
  const r = insert('approvals', {
    grant_id: grantId, role, reviewer: req.body.reviewer ?? null, status: req.body.status || 'pending',
    sla_days: req.body.sla_days ?? 5, requested_at: now(), required: 1,
  });
  log({ actor: actorOf(req), entityType: 'approval', entityId: Number(r.lastInsertRowid), grantId,
    action: 'approval_requested', summary: `${role} review requested` });
  res.status(201).json(one('SELECT * FROM approvals WHERE id = ?', Number(r.lastInsertRowid)));
});

// ------------------------------------------------------------ conditions ---
core.post('/grants/:id/conditions', (req, res) => {
  const grantId = Number(req.params.id);
  const r = insert('conditions', {
    grant_id: grantId, description: req.body.description,
    condition_type: req.body.condition_type || 'precedent_to_payment',
    due_date: req.body.due_date ?? null, status: 'open', created_at: now(),
  });
  log({ actor: actorOf(req), entityType: 'condition', entityId: Number(r.lastInsertRowid), grantId,
    action: 'condition_added', summary: `Condition added: ${req.body.description}` });
  res.status(201).json(one('SELECT * FROM conditions WHERE id = ?', Number(r.lastInsertRowid)));
});

core.post('/conditions/:id', (req, res) => {
  const id = Number(req.params.id);
  const before = one('SELECT * FROM conditions WHERE id = ?', id);
  if (!before) return res.status(404).json({ error: 'not found' });
  const actor = actorOf(req);
  const patch = { status: req.body.status || 'satisfied', evidence_note: req.body.evidence_note ?? before.evidence_note };
  if (patch.status !== 'open') { patch.satisfied_at = todayISO(); patch.satisfied_by = actor; }
  update('conditions', id, patch);
  log({ actor, entityType: 'condition', entityId: id, grantId: before.grant_id, action: 'condition_updated',
    summary: `Condition “${before.description}” marked ${patch.status}`, detail: diff(before, patch) });
  res.json(one('SELECT * FROM conditions WHERE id = ?', id));
});
