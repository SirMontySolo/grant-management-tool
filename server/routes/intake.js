/* --------------------------------------------------------------------------
   Inbound applications.

   Two surfaces share this file because they share a table, but they do not
   share a trust level:

     - the public form, which anyone may post to, and which is allowed to
       create exactly one thing — an application — with the fields it is given
       and nothing else;
     - the internal queue, which may move an application between rounds,
       approve the outreach that goes back to the applicant, and convert a
       successful one into a grant.

   The rule that holds the whole thing together is that nothing is ever sent.
   Moving an application forward drafts the message that should go with it;
   a person reads that draft and approves it, and only then is anything written
   to the correspondence log. The programme's voice is not delegated.
   -------------------------------------------------------------------------- */

import { Router } from 'express';
import { all, one, insert, update, run, now } from '../db.js';
import { log, actorOf } from '../lib/audit.js';
import { requiredApprovals } from '../lib/rules.js';
import { todayISO } from '../lib/dates.js';
import {
  ROUNDS, OPEN_ROUNDS, roundLabel, nextRound,
  scoreApplication, draftFor, queue, waitingDays, headroom,
} from '../lib/intake.js';

export const intake = Router();

const PROGRAMS = [
  'AI Literacy & Education',
  'Economic Resilience',
  'Civil Society & Accountability',
  'Health & Science Access',
  'Local Communities',
  'Rapid Response',
];

const ORG_TYPES = [
  { key: 'public_charity', label: 'US 501(c)(3) public charity' },
  { key: 'fiscally_sponsored', label: 'A project with a fiscal sponsor' },
  { key: 'foreign_charity', label: 'A charity outside the United States' },
  { key: 'government', label: 'A government body, school district or public institution' },
  { key: 'individual', label: 'An individual' },
  { key: 'for_profit', label: 'A for-profit company' },
  { key: 'unsure', label: 'I am not sure' },
];

const event = (applicationId, o) => insert('application_events', {
  application_id: applicationId, at: now(), actor: o.actor, kind: o.kind,
  from_round: o.from ?? null, to_round: o.to ?? null,
  summary: o.summary, detail: o.detail ?? null,
});

/** Put a draft on an application, retiring any earlier draft of the same kind
    that nobody got round to. Two unanswered drafts of the same message is a
    worse problem than none. */
function putDraft(app, kind, opts) {
  run("UPDATE outreach_drafts SET status = 'superseded' WHERE application_id = ? AND kind = ? AND status = 'draft'",
    app.id, kind);
  const d = draftFor(app, kind, opts);
  const r = insert('outreach_drafts', {
    application_id: app.id, kind: d.kind, to_name: app.contact_name, to_email: app.contact_email,
    subject: d.subject, body: d.body, reason: d.reason, status: 'draft',
    drafted_at: now(), drafted_by: opts.actor ?? 'The grants team',
  });
  return Number(r.lastInsertRowid);
}

/* ====================================================== the public form === */

/** What the public form needs to render itself. No internal figures. */
intake.get('/public/apply/form', (req, res) => {
  res.json({
    programs: PROGRAMS,
    orgTypes: ORG_TYPES,
    attachmentOptions: [
      'Proposal or project plan',
      'Project budget',
      'Organisation budget',
      'IRS determination letter',
      'Most recent audited accounts',
      'Fiscal sponsor agreement',
    ],
    guidance: {
      before: 'Read this before you start. We would rather you spend twenty minutes on a request we can assess than two hours on one we cannot.',
      eligibility: 'We make grants to charitable organisations — US 501(c)(3) public charities, their fiscally sponsored projects, and charities outside the US where an equivalency determination or expenditure responsibility is possible. We do not make grants to individuals or to for-profit companies.',
      timing: 'You will get an acknowledgement with a reference straight away, a first answer on eligibility and fit within about three weeks, and a decision within about four weeks after that if it goes forward.',
      amounts: 'Most grants are between $50,000 and $750,000 over one to two years. Ask for what the work needs; we will tell you if it is more than we can do.',
    },
  });
});

/** Submit an application. Open to anyone — the only thing it can create. */
intake.post('/public/apply', (req, res) => {
  const b = req.body ?? {};
  const required = ['org_name', 'stated_org_type', 'contact_name', 'contact_email', 'project_title', 'summary'];
  const missing = required.filter((k) => !String(b[k] ?? '').trim());
  if (missing.length) return res.status(400).json({ error: 'incomplete', missing });

  const amount = Number(b.amount_requested ?? 0);
  if (!(amount > 0)) return res.status(400).json({ error: 'incomplete', missing: ['amount_requested'] });
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(b.contact_email))) {
    return res.status(400).json({ error: 'bad_email', message: 'That email address does not look right. We need somewhere to reply.' });
  }

  const fy = Number(todayISO().slice(0, 4));
  const seq = (one('SELECT COUNT(*) n FROM applications WHERE fiscal_year = ?', fy)?.n ?? 0) + 1;
  const ref = `APP-${fy}-${String(seq).padStart(4, '0')}`;

  /* Trim to the shape of the table. Anything the form did not ask for is not
     stored, whatever was posted. */
  const text = (v, max = 400) => (v == null ? null : String(v).trim().slice(0, max) || null);
  const r = insert('applications', {
    ref, submitted_at: now(), fiscal_year: fy,
    org_name: text(b.org_name, 200), stated_org_type: ORG_TYPES.some((t) => t.key === b.stated_org_type) ? b.stated_org_type : 'unsure',
    stated_ein: text(b.stated_ein, 20), fiscal_sponsor_name: text(b.fiscal_sponsor_name, 200),
    country: text(b.country, 2) ?? 'US', state: text(b.state, 40), city: text(b.city, 80),
    website: text(b.website, 200), annual_budget: Number(b.annual_budget ?? 0) || null,
    contact_name: text(b.contact_name, 120), contact_email: text(b.contact_email, 160),
    contact_role: text(b.contact_role, 120),
    program_area: PROGRAMS.includes(b.program_area) ? b.program_area : null,
    project_title: text(b.project_title, 200), summary: text(b.summary, 4000),
    amount_requested: amount, currency: text(b.currency, 3) ?? 'USD',
    period_months: Number(b.period_months ?? 0) || null,
    population_served: text(b.population_served, 300),
    attachments: JSON.stringify(Array.isArray(b.attachments) ? b.attachments.slice(0, 12).map((s) => String(s).slice(0, 120)) : []),
    prior_grantee: b.prior_grantee ? 1 : 0, heard_via: text(b.heard_via, 120),
    round: 'received', round_changed_at: now(),
    created_at: now(), updated_at: now(),
  });
  const id = Number(r.lastInsertRowid);
  const app = one('SELECT * FROM applications WHERE id = ?', id);

  event(id, { actor: app.contact_name, kind: 'submitted', to: 'received', summary: `Application received — ${app.project_title}` });

  /* The acknowledgement is drafted, not sent. An applicant hearing nothing is
     the commonest complaint about grant programmes, and the fix is that the
     message exists the moment the form is posted — waiting on one click rather
     than on someone remembering. */
  putDraft(app, 'acknowledgement', { actor: 'Intake' });

  log({ actor: app.contact_name, entityType: 'application', entityId: id, action: 'application_received',
    summary: `${ref} received — ${app.org_name}` });

  res.status(201).json({ ref: app.ref, received_at: app.submitted_at });
});

/* ======================================================== the internal queue */

intake.get('/applications', (req, res) => {
  const round = req.query.round ?? null;
  const rows = queue({ round, fiscalYear: req.query.fy ? Number(req.query.fy) : null })
    .map((a) => ({ ...a, waiting_days: waitingDays(a) }));

  const counts = {};
  for (const r of ROUNDS) counts[r.key] = 0;
  for (const a of all('SELECT round, COUNT(*) n FROM applications GROUP BY round')) counts[a.round] = a.n;

  const pendingDrafts = one("SELECT COUNT(*) n FROM outreach_drafts WHERE status = 'draft'")?.n ?? 0;

  res.json({
    applications: rows,
    rounds: ROUNDS,
    counts,
    totals: {
      open: OPEN_ROUNDS.reduce((s, k) => s + (counts[k] ?? 0), 0),
      blocked: rows.filter((a) => a.score.band === 'blocked').length,
      ready: rows.filter((a) => a.score.band === 'ready').length,
      incomplete: rows.filter((a) => a.score.band === 'incomplete' || (a.score.gaps.length > 0 && a.score.band === 'ready')).length,
      requested: rows.filter((a) => OPEN_ROUNDS.includes(a.round)).reduce((s, a) => s + a.amount_requested, 0),
      pendingDrafts,
      /* Someone has been waiting three weeks or more without the round
         changing. The number a programme should be judged on. */
      stale: rows.filter((a) => OPEN_ROUNDS.includes(a.round) && waitingDays(a) >= 21).length,
    },
  });
});

intake.get('/applications/:id', (req, res) => {
  const app = one('SELECT * FROM applications WHERE id = ?', Number(req.params.id));
  if (!app) return res.status(404).json({ error: 'not found' });
  const score = scoreApplication(app);
  res.json({
    application: { ...app, waiting_days: waitingDays(app) },
    score,
    rounds: ROUNDS,
    nextRound: nextRound(app.round),
    events: all('SELECT * FROM application_events WHERE application_id = ? ORDER BY at DESC, id DESC', app.id),
    drafts: all('SELECT * FROM outreach_drafts WHERE application_id = ? ORDER BY drafted_at DESC, id DESC', app.id),
    headroom: score.headroom,
  });
});

/** Move an application between rounds, and draft what should go with it. */
intake.post('/applications/:id/round', (req, res) => {
  const app = one('SELECT * FROM applications WHERE id = ?', Number(req.params.id));
  if (!app) return res.status(404).json({ error: 'not found' });
  const actor = actorOf(req);
  const to = String(req.body?.to ?? '');
  if (!ROUNDS.some((r) => r.key === to)) return res.status(400).json({ error: 'bad round' });
  if (to === app.round) return res.status(409).json({ error: 'no change', message: `It is already in ${roundLabel(to).toLowerCase()}.` });

  const score = scoreApplication(app);

  /* A hard gate is not a matter of opinion. Advancing past one has to be a
     deliberate act with a reason attached, exactly as overriding a blocker is
     elsewhere in the system. */
  const stops = score.gates.filter((g) => g.kind === 'stop');
  const advancing = ['screening', 'shortlist', 'diligence', 'invited'].includes(to);
  if (stops.length && advancing && !req.body?.override_reason) {
    return res.status(409).json({
      error: 'blocked',
      message: `This application cannot be advanced as submitted.`,
      gates: stops,
      hint: 'Send override_reason to advance anyway; it will be recorded against the application.',
    });
  }

  if (to === 'declined' && !String(req.body?.reason ?? '').trim()) {
    return res.status(400).json({
      error: 'reason required',
      message: 'A decline needs a reason. The applicant gets told, and so does the record.',
    });
  }

  const from = app.round;
  update('applications', app.id, {
    round: to, round_changed_at: now(), updated_at: now(),
    decline_reason: to === 'declined' ? String(req.body.reason).trim() : app.decline_reason,
    assigned_to: req.body?.assigned_to ?? app.assigned_to,
  });

  event(app.id, {
    actor, kind: 'round', from, to,
    summary: `${roundLabel(from)} → ${roundLabel(to)}`,
    detail: req.body?.override_reason
      ? `Advanced past ${stops.length} ${stops.length === 1 ? 'gate' : 'gates'}: ${req.body.override_reason}`
      : (req.body?.reason ?? null),
  });

  /* The message that should follow the move. Drafted; never sent. */
  const fresh = one('SELECT * FROM applications WHERE id = ?', app.id);
  let draftId = null;
  /* Not every move is the applicant's business. Going from received to
     screening means someone has started reading it — that is our internal
     bookkeeping, and an email about it is noise dressed up as transparency.
     The moves worth writing about are the ones that change what the applicant
     should expect or do. */
  if (to === 'declined') draftId = putDraft(fresh, 'declined', { actor, score, extra: { reason: String(req.body.reason).trim() } });
  else if (to === 'invited') draftId = putDraft(fresh, 'invitation', { actor, score });
  else if (to === 'shortlist' || to === 'diligence') draftId = putDraft(fresh, 'advanced', { actor, score, extra: { to } });

  if (draftId) {
    event(app.id, { actor: 'Intake', kind: 'outreach', summary: `Drafted the message for ${roundLabel(to).toLowerCase()}`,
      detail: 'Waiting on someone to read it. Nothing has been sent.' });
  }

  log({ actor, entityType: 'application', entityId: app.id, action: 'application_round',
    summary: `${app.ref}: ${roundLabel(from)} → ${roundLabel(to)}`,
    before: { round: from }, after: { round: to } });

  res.json({ ok: true, round: to, draft_id: draftId });
});

/** Ask for a specific draft — most often the list of what is missing. */
intake.post('/applications/:id/draft', (req, res) => {
  const app = one('SELECT * FROM applications WHERE id = ?', Number(req.params.id));
  if (!app) return res.status(404).json({ error: 'not found' });
  const kind = String(req.body?.kind ?? '');
  if (!['acknowledgement', 'request_info', 'advanced', 'declined', 'invitation', 'holding'].includes(kind)) {
    return res.status(400).json({ error: 'bad kind' });
  }
  const actor = actorOf(req);
  const score = scoreApplication(app);
  if (kind === 'request_info' && score.gaps.length === 0) {
    return res.status(409).json({ error: 'nothing missing', message: 'Nothing is outstanding on this application, so there is nothing to ask for.' });
  }
  const id = putDraft(app, kind, {
    actor, score,
    extra: {
      to: nextRound(app.round),
      reason: app.decline_reason,
      days: waitingDays(app),
      round: app.round,
    },
  });
  event(app.id, { actor, kind: 'outreach', summary: `Drafted: ${kind.replace(/_/g, ' ')}`, detail: 'Waiting on someone to read it.' });
  res.status(201).json(one('SELECT * FROM outreach_drafts WHERE id = ?', id));
});

intake.post('/applications/:id/note', (req, res) => {
  const app = one('SELECT * FROM applications WHERE id = ?', Number(req.params.id));
  if (!app) return res.status(404).json({ error: 'not found' });
  const body = String(req.body?.note ?? '').trim();
  if (!body) return res.status(400).json({ error: 'empty' });
  const actor = actorOf(req);
  update('applications', app.id, { internal_note: body.slice(0, 2000), updated_at: now() });
  event(app.id, { actor, kind: 'note', summary: body.slice(0, 160), detail: body.length > 160 ? body : null });
  res.json({ ok: true });
});

/* ------------------------------------------------------------- outreach -- */

intake.get('/outreach', (req, res) => {
  const status = req.query.status ?? 'draft';
  res.json(all(`
    SELECT d.*, a.ref, a.org_name, a.project_title, a.round
    FROM outreach_drafts d JOIN applications a ON a.id = d.application_id
    WHERE d.status = ? ORDER BY d.drafted_at DESC, d.id DESC`, status));
});

/** Approve a draft. This is the only thing in the system that counts as having
    written to an applicant, and it is what puts a row in the correspondence
    log. Nothing leaves the machine in this build; the log says `simulated`. */
intake.post('/outreach/:id/approve', (req, res) => {
  const d = one('SELECT * FROM outreach_drafts WHERE id = ?', Number(req.params.id));
  if (!d) return res.status(404).json({ error: 'not found' });
  if (d.status !== 'draft') {
    return res.status(409).json({ error: 'wrong state', message: `That draft is already ${d.status}.` });
  }
  const actor = actorOf(req);
  const app = one('SELECT * FROM applications WHERE id = ?', d.application_id);
  const edited = String(req.body?.body ?? '').trim();
  const body = edited || d.body;
  const subject = String(req.body?.subject ?? '').trim() || d.subject;

  update('outreach_drafts', d.id, {
    status: 'approved', decided_at: now(), decided_by: actor,
    decided_note: edited && edited !== d.body ? 'Edited before approval.' : null,
    subject, body,
  });

  insert('communications', {
    grant_id: app.grant_id ?? null, org_id: app.org_id ?? null,
    direction: 'outbound', channel: 'email', subject,
    body: `${body}\n\n[Simulated send — this demonstration does not deliver mail.]`,
    occurred_at: now(), logged_by: actor,
  });

  event(app.id, { actor, kind: 'outreach', summary: `Sent: ${subject}`,
    detail: edited && edited !== d.body ? 'Approved after editing.' : 'Approved as drafted.' });

  log({ actor, entityType: 'application', entityId: app.id, action: 'outreach_sent',
    summary: `${app.ref}: ${subject}` });

  res.json({ ok: true, simulated: true });
});

intake.post('/outreach/:id/discard', (req, res) => {
  const d = one('SELECT * FROM outreach_drafts WHERE id = ?', Number(req.params.id));
  if (!d) return res.status(404).json({ error: 'not found' });
  if (d.status !== 'draft') return res.status(409).json({ error: 'wrong state', message: `That draft is already ${d.status}.` });
  const actor = actorOf(req);
  const why = String(req.body?.reason ?? '').trim();
  if (!why) return res.status(400).json({ error: 'reason required', message: 'Say why, so the next person does not redraft the same thing.' });
  update('outreach_drafts', d.id, { status: 'discarded', decided_at: now(), decided_by: actor, decided_note: why });
  event(d.application_id, { actor, kind: 'outreach', summary: 'Discarded a draft', detail: why });
  res.json({ ok: true });
});

/* -------------------------------------------------------------- convert -- */

/** Turn an invited application into a grantee record and a grant at intake. */
intake.post('/applications/:id/convert', (req, res) => {
  const app = one('SELECT * FROM applications WHERE id = ?', Number(req.params.id));
  if (!app) return res.status(404).json({ error: 'not found' });
  if (app.grant_id) {
    return res.status(409).json({ error: 'already converted', message: 'This application already has a grant.', grant_id: app.grant_id });
  }
  const actor = actorOf(req);

  let orgId = app.org_id;
  if (!orgId) {
    /* Match on EIN before creating anything — a repeat applicant should land
       on the file we already hold, not a second one. */
    const existing = app.stated_ein
      ? one('SELECT id FROM organizations WHERE ein = ?', app.stated_ein)
      : one('SELECT id FROM organizations WHERE lower(legal_name) = lower(?)', app.org_name);
    if (existing) orgId = existing.id;
    else {
      const r = insert('organizations', {
        legal_name: app.org_name, ein: app.stated_ein ?? null,
        org_type: app.stated_org_type === 'fiscally_sponsored' ? 'fiscally_sponsored'
          : app.stated_org_type === 'foreign_charity' ? 'foreign_charity'
          : app.stated_org_type === 'government' ? 'government'
          : 'public_charity',
        website: app.website ?? null, mission: null,
        country: app.country, city: app.city ?? null, state: app.state ?? null,
        risk_tier: 'standard',
        notes: `Created from application ${app.ref}. Everything on this record came from the applicant and is unverified until diligence runs.`,
        created_at: now(), updated_at: now(),
      });
      orgId = Number(r.lastInsertRowid);
    }
  }

  const fy = Number(todayISO().slice(0, 4));
  const seq = (one('SELECT COUNT(*) n FROM grants WHERE fiscal_year = ?', fy)?.n ?? 0) + 1;
  const number = `GR-${fy}-${String(seq).padStart(4, '0')}`;
  const amount = Number(req.body?.amount ?? app.amount_requested);
  const area = req.body?.program_area ?? app.program_area ?? scoreApplication(app).programGuess ?? 'Local Communities';

  const gr = insert('grants', {
    grant_number: number, org_id: orgId, title: app.project_title, program_area: area,
    grant_type: req.body?.grant_type ?? 'project_support',
    purpose_statement: app.summary.slice(0, 600),
    amount, currency: 'USD', fx_rate: 1, usd_amount: Math.round(amount),
    vehicle: app.stated_org_type === 'fiscally_sponsored' ? 'fiscal_sponsor' : 'direct',
    stage: 'intake', fiscal_year: fy,
    period_start: null, period_end: null,
    gl_account: '6820 · Charitable Contributions', cost_center: 'CC-PB-100',
    is_multi_year: (app.period_months ?? 0) > 12 ? 1 : 0, is_restricted: 1,
    requires_er: app.stated_org_type === 'foreign_charity' ? 1 : 0,
    requires_ed: app.stated_org_type === 'foreign_charity' ? 1 : 0,
    coi_disclosed: 0, benefits_received: 0, benefits_fmv: 0,
    publicity_consent: 'pending', public_report_ok: 1,
    grants_manager: actor, requested_at: app.submitted_at.slice(0, 10),
    created_at: now(), updated_at: now(),
  });
  const grantId = Number(gr.lastInsertRowid);
  const g = one('SELECT * FROM grants WHERE id = ?', grantId);
  for (const role of requiredApprovals(g)) {
    insert('approvals', { grant_id: grantId, role, reviewer: null, status: 'not_started', sla_days: 5, required: 1 });
  }

  update('applications', app.id, { org_id: orgId, grant_id: grantId, round: 'invited', round_changed_at: now(), updated_at: now() });
  event(app.id, { actor, kind: 'converted', to: 'invited',
    summary: `Converted to ${number}`,
    detail: 'The organisation record was created from what the applicant told us. None of it is verified until diligence runs.' });

  /* They are in the pipeline and do not know it yet. The invitation says what
     happens next and, more importantly, that nothing is final until an
     agreement is signed. */
  const fresh = one('SELECT * FROM applications WHERE id = ?', app.id);
  putDraft(fresh, 'invitation', { actor });
  event(app.id, { actor: 'Intake', kind: 'outreach', summary: 'Drafted the invitation',
    detail: 'Waiting on someone to read it. Nothing has been sent.' });

  log({ actor, entityType: 'grant', entityId: grantId, grantId, action: 'created',
    summary: `${number} created from application ${app.ref}` });

  res.status(201).json({ grant_id: grantId, grant_number: number, org_id: orgId });
});

/* Budget headroom by programme, for the queue's sidebar. */
intake.get('/intake/headroom', (req, res) => {
  const fy = Number(req.query.fy || todayISO().slice(0, 4));
  res.json(PROGRAMS.map((p) => ({ program_area: p, ...headroom(fy, p) })));
});

export default intake;
