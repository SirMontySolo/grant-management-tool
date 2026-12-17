/**
 * The compliance rules engine.
 *
 * This is the part of the system that earns its keep: it reads the whole
 * portfolio and surfaces the missing document, the wrong payment date and the
 * unmet condition *before* they become a problem.
 *
 * Every rule returns findings shaped the same way so the UI, the daily digest
 * and the audit pack can all consume one list. A rule never mutates anything.
 *
 *   severity  blocker  — do not pay / do not proceed until cleared
 *             warning  — will become a blocker or a bad look if ignored
 *             advisory — informational; housekeeping and opportunities
 */
import { all } from '../db.js';
import { todayISO, daysUntil, daysBetween, addDays, isWeekend, holidayName, nextBankingDay, isBankingDay, fmtDate } from './dates.js';

const money = (n) =>
  n == null ? '—' : n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

const OPEN_STAGES = ['intake', 'diligence', 'approval', 'agreement', 'active', 'closeout', 'on_hold'];
const LIVE_STAGES = ['agreement', 'active', 'closeout'];
const PAYABLE_STATUSES = ['scheduled', 'pending_conditions', 'approved', 'submitted'];

/** Freshness windows, in days, for diligence that goes stale. */
export const FRESHNESS = {
  irs_pub78: 365,
  irs_auto_revocation: 365,
  ofac_sdn: 365,
  ofac_sdn_international: 180,
  financial_review: 548, // 18 months — tracks the 990/audit cycle
  banking_verification: 730,
};

/** Approvals each grant must carry before funds move, given its attributes. */
export function requiredApprovals(g) {
  const req = new Set(['legal', 'finance']);
  if (g.coi_disclosed) req.add('conflicts');
  if (g.benefits_received || g.grant_type === 'sponsorship') {
    req.add('communications');  // how we are acknowledged
    req.add('tax');             // qualified sponsorship payment analysis
  }
  if (g.vehicle === 'daf' || g.requires_er || g.requires_ed) req.add('tax');
  if (g.usd_amount >= 250000) req.add('executive');
  // Communications only weighs in where there is something to say publicly:
  // a sponsorship, a return benefit, or a grant large enough that we announce it.
  if (g.usd_amount >= 500000) req.add('communications');
  return [...req];
}

/** Diligence checks this org must carry, given the org and the grants on it. */
export function requiredChecks(org, grants = []) {
  // Screening always applies to the organization whose work we are funding.
  const req = new Set(['ofac_sdn']);
  const foreign = org.country && org.country !== 'US';

  // Where every open grant is routed through a fiscal sponsor, the sponsor is
  // the legal grantee and the payee: tax status, tax forms and banking are
  // diligenced on the sponsor, not on the sponsored project.
  const sponsoredOnly =
    grants.length > 0 && grants.every((g) => g.vehicle === 'fiscal_sponsor');
  if (sponsoredOnly || org.org_type === 'fiscally_sponsored_project') {
    req.add('fiscal_sponsorship');
    return [...req];
  }

  // A DAF recommendation is paid by the sponsoring organization, which runs its
  // own verification and holds the payee relationship — we never wire them.
  const weArePayer = grants.length === 0 || grants.some((g) => g.vehicle !== 'daf');

  if (!foreign) {
    req.add('irs_pub78');
    req.add('irs_auto_revocation');
    if (weArePayer) req.add('w9');
  } else {
    req.add('w8ben_e');
    req.add('anti_terrorism_cert');
    if (grants.some((g) => g.requires_ed)) req.add('equivalency_determination');
  }
  if (grants.some((g) => g.usd_amount >= 50000)) req.add('financial_review');
  if (org.is_fiscal_sponsor) req.add('fiscal_sponsorship');
  if (weArePayer && ['ach', 'wire'].includes(org.payment_method)) req.add('banking_verification');
  return [...req];
}

function loadPortfolio() {
  const orgs = all('SELECT * FROM organizations');
  const grants = all('SELECT * FROM grants');
  const payments = all('SELECT * FROM payments');
  const deliverables = all('SELECT * FROM deliverables');
  const approvals = all('SELECT * FROM approvals');
  const agreements = all('SELECT * FROM agreements');
  const conditions = all('SELECT * FROM conditions');
  const documents = all('SELECT * FROM documents');
  const checks = all('SELECT * FROM diligence_checks');
  const budgets = all('SELECT * FROM budgets');
  const waivers = all('SELECT * FROM finding_waivers');
  const gifts = all('SELECT * FROM employee_gifts');
  const applications = all('SELECT * FROM applications');
  const drafts = all('SELECT * FROM outreach_drafts');
  const pbEntries = all('SELECT * FROM public_benefit_entries');

  const byId = (rows) => new Map(rows.map((r) => [r.id, r]));
  const group = (rows, key) => {
    const m = new Map();
    for (const r of rows) {
      const k = r[key];
      if (k == null) continue;
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(r);
    }
    return m;
  };

  return {
    orgs, grants, payments, deliverables, approvals, agreements, conditions, documents, checks, budgets, waivers,
    gifts, pbEntries, applications, drafts,
    orgById: byId(orgs),
    grantById: byId(grants),
    paysByGrant: group(payments, 'grant_id'),
    delsByGrant: group(deliverables, 'grant_id'),
    apprByGrant: group(approvals, 'grant_id'),
    agrByGrant: group(agreements, 'grant_id'),
    condByGrant: group(conditions, 'grant_id'),
    docsByGrant: group(documents, 'grant_id'),
    checksByOrg: group(checks, 'org_id'),
    grantsByOrg: group(grants, 'org_id'),
  };
}

/** Most recent non-pending check of a type for an org. */
const latestCheck = (checks, type) =>
  (checks || [])
    .filter((c) => c.check_type === type)
    .sort((a, b) => String(b.performed_at || '').localeCompare(String(a.performed_at || '')))[0] || null;

const checkExpired = (c, windowDays) => {
  if (!c) return true;
  if (c.expires_at) return daysUntil(c.expires_at) < 0;
  if (!c.performed_at) return true;
  return daysBetween(c.performed_at, todayISO()) > windowDays;
};

export const CHECK_LABELS = {
  irs_pub78: 'IRS Pub. 78 / BMF 501(c)(3) verification',
  irs_auto_revocation: 'IRS Auto-Revocation List screen',
  ofac_sdn: 'OFAC SDN / sanctions screen',
  equivalency_determination: 'Equivalency determination',
  financial_review: 'Financial health review',
  fiscal_sponsorship: 'Fiscal sponsorship agreement verification',
  banking_verification: 'Banking detail verification (callback)',
  w9: 'Form W-9',
  w8ben_e: 'Form W-8BEN-E',
  anti_terrorism_cert: 'Anti-terrorism certification',
  grant_history: 'Prior grant history review',
};

// ---------------------------------------------------------------------------

export function evaluate() {
  const P = loadPortfolio();
  const out = [];
  const T = todayISO();

  // One finding per underlying problem. A missing W-9 on an organization with
  // three open grants is one piece of work, not three — but the caller still
  // needs to know every grant it touches, so affected grants are merged in.
  const seen = new Map();
  const add = (f) => {
    const key = [f.code, f.entityType, f.entityId, f.checkType ?? '', f.role ?? ''].join('|');
    const existing = seen.get(key);
    if (existing) {
      if (f.grantNumber && !existing.affects.some((a) => a.grantNumber === f.grantNumber)) {
        existing.affects.push({ grantId: f.grantId, grantNumber: f.grantNumber, grantTitle: f.grantTitle });
        const rank = { blocker: 0, warning: 1, advisory: 2 };
        if (rank[f.severity] < rank[existing.severity]) {
          existing.severity = f.severity;
          existing.detail = f.detail;
        }
      }
      return;
    }
    const w = P.waivers.find(
      (x) => x.code === f.code && x.entity_type === f.entityType && x.entity_id === f.entityId
        && (!x.expires_at || daysUntil(x.expires_at) >= 0)
    );
    const rec = {
      ...f,
      affects: f.grantNumber ? [{ grantId: f.grantId, grantNumber: f.grantNumber, grantTitle: f.grantTitle }] : [],
      waived: !!w,
      ...(w ? { waiveReason: w.reason, waivedBy: w.waived_by, waivedAt: w.waived_at } : {}),
    };
    seen.set(key, rec);
    out.push(rec);
  };

  const ctx = (g) => {
    const org = P.orgById.get(g.org_id) || {};
    return {
      grantId: g.id,
      grantNumber: g.grant_number,
      grantTitle: g.title,
      orgId: org.id,
      orgName: org.legal_name,
      programArea: g.program_area,
    };
  };

  // =========================================================================
  // A. Money cannot move before the paperwork does
  // =========================================================================
  for (const g of P.grants) {
    if (!OPEN_STAGES.includes(g.stage)) continue;
    const org = P.orgById.get(g.org_id) || {};
    const pays = P.paysByGrant.get(g.id) || [];
    const agr = (P.agrByGrant.get(g.id) || []).filter((a) => !a.amendment_of_id)[0];
    const conds = P.condByGrant.get(g.id) || [];
    const dels = P.delsByGrant.get(g.id) || [];
    const apprs = P.apprByGrant.get(g.id) || [];
    const docs = P.docsByGrant.get(g.id) || [];
    const orgChecks = P.checksByOrg.get(g.org_id) || [];

    const upcoming = pays
      .filter((p) => PAYABLE_STATUSES.includes(p.status))
      .sort((a, b) => a.scheduled_date.localeCompare(b.scheduled_date));
    const nextPay = upcoming[0];
    const soon = (p, d = 30) => p && daysUntil(p.scheduled_date) <= d;

    // A1 — payment scheduled against an agreement that is not fully executed
    if (nextPay && (!agr || agr.status !== 'executed')) {
      const horizon = daysUntil(nextPay.scheduled_date);
      if (horizon <= 45) {
        add({
          code: 'PAY_BEFORE_EXECUTION',
          severity: horizon <= 14 ? 'blocker' : 'warning',
          title: 'Payment scheduled before the agreement is fully executed',
          detail: `${money(nextPay.usd_amount)} is scheduled for ${fmtDate(nextPay.scheduled_date)} (${horizon} days out). The grant agreement is ${agr ? agr.status.replace(/_/g, ' ') : 'not drafted'}.`,
          remedy: agr ? 'Chase the outstanding signature, or move the payment date.' : 'Generate the agreement from a template and route it for signature.',
          entityType: 'payment', entityId: nextPay.id, dueDate: nextPay.scheduled_date, amount: nextPay.usd_amount,
          ...ctx(g),
        });
      }
    }

    // A2 — a condition precedent is still open with the money about to go out
    for (const p of upcoming) {
      const cond = p.condition_id ? conds.find((c) => c.id === p.condition_id) : null;
      if (cond && cond.status === 'open' && daysUntil(p.scheduled_date) <= 30) {
        add({
          code: 'PAY_UNMET_CONDITION',
          severity: daysUntil(p.scheduled_date) <= 10 ? 'blocker' : 'warning',
          title: 'Condition precedent unmet on an upcoming payment',
          detail: `Installment ${p.installment_no} (${money(p.usd_amount)}, due ${fmtDate(p.scheduled_date)}) is conditioned on: “${cond.description}” — still open.`,
          remedy: 'Confirm the condition is satisfied and record the evidence, or hold the installment.',
          entityType: 'payment', entityId: p.id, dueDate: p.scheduled_date, amount: p.usd_amount,
          ...ctx(g),
        });
      }
    }

    // A3 — payment schedule does not add up to the committed amount
    const live = pays.filter((p) => p.status !== 'cancelled');
    if (live.length && LIVE_STAGES.includes(g.stage)) {
      const sum = live.reduce((s, p) => s + p.usd_amount, 0);
      if (Math.abs(sum - g.usd_amount) > 1) {
        add({
          code: 'SCHEDULE_MISMATCH',
          severity: 'blocker',
          title: 'Payment schedule does not reconcile to the committed amount',
          detail: `Installments total ${money(sum)} against a ${money(g.usd_amount)} commitment — a ${money(Math.abs(sum - g.usd_amount))} ${sum > g.usd_amount ? 'overage' : 'shortfall'}.`,
          remedy: 'Correct the schedule, or amend the commitment amount and re-route for approval.',
          entityType: 'grant', entityId: g.id, amount: Math.abs(sum - g.usd_amount),
          ...ctx(g),
        });
      }
    }

    // A4 — scheduled on a day no US bank will settle
    for (const p of upcoming) {
      if (daysUntil(p.scheduled_date) > 90 || daysUntil(p.scheduled_date) < -60) continue;
      if (!isBankingDay(p.scheduled_date) && ['ach', 'wire', 'check'].includes(p.method || org.payment_method)) {
        const hol = holidayName(p.scheduled_date);
        add({
          code: 'PAY_NON_BANKING_DAY',
          severity: 'warning',
          title: 'Payment dated on a non-banking day',
          detail: `Installment ${p.installment_no} is dated ${fmtDate(p.scheduled_date)} — ${hol ? `a US bank holiday (${hol})` : 'a weekend'}. It will not settle until ${fmtDate(nextBankingDay(p.scheduled_date))}.`,
          remedy: `Move the date to ${fmtDate(nextBankingDay(p.scheduled_date))} or earlier so the grantee is paid on time.`,
          entityType: 'payment', entityId: p.id, dueDate: p.scheduled_date, amount: p.usd_amount,
          ...ctx(g),
        });
      }
    }

    // A5 — payment falls outside the grant period
    for (const p of upcoming) {
      if (g.period_start && daysBetween(p.scheduled_date, g.period_start) > 0) {
        add({
          code: 'PAY_BEFORE_PERIOD',
          severity: 'warning',
          title: 'Payment dated before the grant period begins',
          detail: `Installment ${p.installment_no} is dated ${fmtDate(p.scheduled_date)}, ahead of the ${fmtDate(g.period_start)} period start.`,
          remedy: 'Confirm this is intended — otherwise it lands in the wrong fiscal period for Finance.',
          entityType: 'payment', entityId: p.id, dueDate: p.scheduled_date, amount: p.usd_amount, ...ctx(g),
        });
      }
      if (g.period_end && daysBetween(g.period_end, p.scheduled_date) > 0) {
        add({
          code: 'PAY_AFTER_PERIOD',
          severity: 'warning',
          title: 'Payment dated after the grant period ends',
          detail: `Installment ${p.installment_no} is dated ${fmtDate(p.scheduled_date)}, after the ${fmtDate(g.period_end)} period end.`,
          remedy: 'Extend the period by amendment or bring the payment forward.',
          entityType: 'payment', entityId: p.id, dueDate: p.scheduled_date, amount: p.usd_amount, ...ctx(g),
        });
      }
    }

    // A6 — paid but never reconciled against the ledger
    for (const p of pays) {
      if (p.status === 'paid' && !p.reconciled_at && p.paid_date && daysBetween(p.paid_date, T) > 45) {
        add({
          code: 'PAY_UNRECONCILED',
          severity: 'warning',
          title: 'Paid installment not reconciled with Finance',
          detail: `${money(p.usd_amount)} paid ${fmtDate(p.paid_date)} (${daysBetween(p.paid_date, T)} days ago) has never been tied back to the ledger.`,
          remedy: 'Match to the GL entry and mark reconciled, or raise it in the monthly close.',
          entityType: 'payment', entityId: p.id, amount: p.usd_amount, ...ctx(g),
        });
      }
    }

    // =======================================================================
    // B. Diligence that is missing, stale or failed
    // =======================================================================
    const orgGrants = P.grantsByOrg.get(g.org_id) || [];
    const needed = requiredChecks(org, orgGrants.filter((x) => OPEN_STAGES.includes(x.stage)));
    const foreign = org.country && org.country !== 'US';

    for (const type of needed) {
      const c = latestCheck(orgChecks, type);
      const windowDays = type === 'ofac_sdn' && foreign ? FRESHNESS.ofac_sdn_international : FRESHNESS[type];
      const label = CHECK_LABELS[type] || type;

      if (!c || c.status === 'pending') {
        const gates = LIVE_STAGES.includes(g.stage) || soon(nextPay, 60);
        add({
          code: 'DILIGENCE_MISSING',
          severity: gates ? 'blocker' : 'warning',
          title: `${label} not on file`,
          detail: `${org.legal_name} has no completed ${label.toLowerCase()}${nextPay ? `, and ${money(nextPay.usd_amount)} is scheduled for ${fmtDate(nextPay.scheduled_date)}` : ''}.`,
          remedy: `Run the check and file the evidence against the grantee record.`,
          entityType: 'organization', entityId: org.id, checkType: type, ...ctx(g),
        });
      } else if (c.status === 'failed') {
        add({
          code: 'DILIGENCE_FAILED',
          severity: 'blocker',
          title: `${label} returned a problem`,
          detail: `${org.legal_name}: ${c.result_summary || 'check failed'}.`,
          remedy: 'Escalate to Legal. Do not pay until resolved or formally waived with a documented rationale.',
          entityType: 'organization', entityId: org.id, checkType: type, ...ctx(g),
        });
      } else if (windowDays && checkExpired(c, windowDays)) {
        const age = c.expires_at ? `expired ${fmtDate(c.expires_at)}` : `last run ${fmtDate(c.performed_at)}`;
        add({
          code: 'DILIGENCE_STALE',
          severity: soon(nextPay, 30) ? 'blocker' : 'warning',
          title: `${label} is out of date`,
          detail: `${org.legal_name}: ${age}. Refresh required every ${windowDays} days${soon(nextPay, 30) ? `, and a payment is due ${fmtDate(nextPay.scheduled_date)}` : ''}.`,
          remedy: 'Re-run the check before the next disbursement.',
          entityType: 'organization', entityId: org.id, checkType: type, ...ctx(g),
        });
      }
    }

    // B2 — equivalency determination expiring mid-grant
    const ed = latestCheck(orgChecks, 'equivalency_determination');
    if (g.requires_ed && ed?.expires_at && daysUntil(ed.expires_at) >= 0 && daysUntil(ed.expires_at) <= 90) {
      const after = (pays || []).filter((p) => PAYABLE_STATUSES.includes(p.status) && daysBetween(ed.expires_at, p.scheduled_date) > 0);
      add({
        code: 'ED_EXPIRING',
        severity: after.length ? 'warning' : 'advisory',
        title: 'Equivalency determination expires soon',
        detail: `ED for ${org.legal_name} expires ${fmtDate(ed.expires_at)} (${daysUntil(ed.expires_at)} days).${after.length ? ` ${after.length} installment(s) totalling ${money(after.reduce((s, p) => s + p.usd_amount, 0))} fall after that date.` : ''}`,
        remedy: 'Start the ED refresh now — renewals routinely take 6–8 weeks.',
        entityType: 'organization', entityId: org.id, dueDate: ed.expires_at, ...ctx(g),
      });
    }

    // B3 — non-charity grantee with neither ER nor ED route
    const irs = latestCheck(orgChecks, 'irs_pub78');
    const charityConfirmed = irs?.status === 'passed';
    const sponsored = g.vehicle === 'fiscal_sponsor' || g.vehicle === 'daf';
    if (!foreign && !charityConfirmed && !sponsored && !g.requires_er && LIVE_STAGES.includes(g.stage)) {
      add({
        code: 'NO_CHARITABLE_ROUTE',
        severity: 'blocker',
        title: 'No charitable route established for a non-verified grantee',
        detail: `${org.legal_name} (${(org.org_type || '').replace(/_/g, ' ')}) is not a verified public charity, and the grant is neither routed through a fiscal sponsor or DAF nor flagged for expenditure responsibility.`,
        remedy: 'Pick a route: verify 501(c)(3) status, exercise expenditure responsibility, or re-route through a sponsor.',
        entityType: 'grant', entityId: g.id, ...ctx(g),
      });
    }

    // B4 — ER grant missing its ER terms or its ER report
    if (g.requires_er) {
      if (agr && agr.status !== 'not_started' && !agr.includes_er_terms) {
        add({
          code: 'ER_TERMS_MISSING',
          severity: 'blocker',
          title: 'Expenditure responsibility terms absent from the agreement',
          detail: 'This grant is flagged for expenditure responsibility, but the agreement on file does not carry the required ER clauses (separate account, use restriction, repayment, records and reporting).',
          remedy: 'Switch to the ER agreement template or add the ER rider, then re-execute.',
          entityType: 'agreement', entityId: agr.id, ...ctx(g),
        });
      }
      const erReports = dels.filter((d) => d.kind === 'er_report');
      if (!erReports.length && LIVE_STAGES.includes(g.stage)) {
        add({
          code: 'ER_REPORT_NOT_SCHEDULED',
          severity: 'blocker',
          title: 'No expenditure responsibility report scheduled',
          detail: 'ER requires a written report from the grantee for each year the grant is outstanding, and reporting of the grant on the funder return. Nothing is scheduled.',
          remedy: 'Add an annual ER report deliverable for each year of the grant period.',
          entityType: 'grant', entityId: g.id, ...ctx(g),
        });
      }
    }

    // B5 — fiscal sponsor route with no sponsorship agreement verified
    if (g.vehicle === 'fiscal_sponsor') {
      const sponsorId = g.fiscal_sponsor_id || org.fiscal_sponsor_id;
      const sponsorChecks = sponsorId ? P.checksByOrg.get(sponsorId) || [] : [];
      const fs = latestCheck(sponsorChecks, 'fiscal_sponsorship') || latestCheck(orgChecks, 'fiscal_sponsorship');
      if (!sponsorId || !fs || fs.status !== 'passed') {
        add({
          code: 'FISCAL_SPONSOR_UNVERIFIED',
          severity: LIVE_STAGES.includes(g.stage) ? 'blocker' : 'warning',
          title: 'Fiscal sponsorship not verified',
          detail: !sponsorId
            ? 'The grant is routed through a fiscal sponsor, but no sponsor is recorded.'
            : `The sponsorship agreement between ${org.legal_name} and its sponsor has not been verified on file.`,
          remedy: 'Obtain the fiscal sponsorship agreement, confirm the sponsor holds variance power, and verify the sponsor’s own 501(c)(3) status.',
          entityType: 'grant', entityId: g.id, ...ctx(g),
        });
      }
    }

    // =======================================================================
    // C. Internal routing: approvals and conflicts
    // =======================================================================
    const needApprovals = requiredApprovals(g);
    if (LIVE_STAGES.includes(g.stage) || g.stage === 'approval') {
      for (const role of needApprovals) {
        const a = apprs.find((x) => x.role === role);
        if (!a || !['approved', 'not_applicable'].includes(a.status)) {
          const gating = LIVE_STAGES.includes(g.stage);
          add({
            code: 'APPROVAL_OUTSTANDING',
            severity: gating ? 'blocker' : 'warning',
            title: `${role[0].toUpperCase() + role.slice(1)} review outstanding`,
            detail: `${g.grant_number} is at stage “${g.stage}” without ${role} sign-off${a ? ` (currently ${a.status.replace(/_/g, ' ')})` : ' (never requested)'}.`,
            remedy: a ? `Chase ${a.reviewer || role}.` : `Route to ${role}.`,
            entityType: 'grant', entityId: g.id, role, ...ctx(g),
          });
        }
      }
    }
    for (const a of apprs) {
      if (a.status === 'pending' && a.requested_at) {
        const age = daysBetween(a.requested_at, T);
        if (age > a.sla_days) {
          add({
            code: 'APPROVAL_SLA_BREACH',
            severity: age > a.sla_days * 3 ? 'warning' : 'advisory',
            title: `${a.role[0].toUpperCase() + a.role.slice(1)} review past its service level`,
            detail: `Requested ${fmtDate(a.requested_at)} — ${age} days ago against a ${a.sla_days}-day target. Reviewer: ${a.reviewer || 'unassigned'}.`,
            remedy: 'Nudge the reviewer, or escalate if the payment date is at risk.',
            entityType: 'approval', entityId: a.id, role: a.role, ...ctx(g),
          });
        }
      }
      if (a.status === 'changes_requested') {
        add({
          code: 'APPROVAL_CHANGES_REQUESTED',
          severity: 'warning',
          title: `${a.role[0].toUpperCase() + a.role.slice(1)} asked for changes`,
          detail: a.comments || 'Changes requested; no detail recorded.',
          remedy: 'Make the change and re-submit, then clear the flag.',
          entityType: 'approval', entityId: a.id, role: a.role, ...ctx(g),
        });
      }
    }
    if (g.coi_disclosed && !g.coi_cleared_at && !['declined', 'withdrawn'].includes(g.stage)) {
      add({
        code: 'COI_UNCLEARED',
        severity: LIVE_STAGES.includes(g.stage) ? 'blocker' : 'warning',
        title: 'Disclosed conflict of interest not cleared',
        detail: g.coi_description || 'A conflict was disclosed on this grant and has not been cleared.',
        remedy: 'Run the conflicts review, record the determination and any recusal, then clear.',
        entityType: 'grant', entityId: g.id, ...ctx(g),
      });
    }

    // C2 — DAF recommendation carrying a return benefit
    if (g.vehicle === 'daf' && (g.benefits_received || g.benefits_fmv > 0)) {
      add({
        code: 'DAF_RETURN_BENEFIT',
        severity: 'blocker',
        title: 'DAF recommendation with a return benefit to Anthropic',
        detail: `${money(g.benefits_fmv)} of goods or services flow back to Anthropic${g.benefits_description ? `: ${g.benefits_description}` : ''}. A donor-advised fund grant may not confer more than an incidental benefit on the donor-advisor, and may not be bifurcated.`,
        remedy: 'Pay this from the corporate budget rather than the DAF, or strip the return benefit from the arrangement.',
        entityType: 'grant', entityId: g.id, amount: g.benefits_fmv, ...ctx(g),
      });
    }

    // C3 — sponsorship with benefits but no Comms/Tax view (qualified sponsorship payment)
    if ((g.grant_type === 'sponsorship' || g.benefits_received) && g.vehicle !== 'daf') {
      const comms = apprs.find((a) => a.role === 'communications');
      const tax = apprs.find((a) => a.role === 'tax');
      const missing = [!comms || comms.status !== 'approved' ? 'Communications' : null, !tax || tax.status !== 'approved' ? 'Tax' : null].filter(Boolean);
      if (missing.length && ['approval', ...LIVE_STAGES].includes(g.stage)) {
        add({
          code: 'SPONSORSHIP_UNREVIEWED',
          severity: 'warning',
          title: 'Sponsorship benefits not reviewed by ' + missing.join(' and '),
          detail: `Return benefits valued at ${money(g.benefits_fmv)} need a qualified-sponsorship-payment analysis: anything beyond mere acknowledgement is advertising, which is taxable to the grantee and not a charitable contribution for us.`,
          remedy: 'Route the benefit schedule to Tax and the logo/naming treatment to Communications.',
          entityType: 'grant', entityId: g.id, amount: g.benefits_fmv, ...ctx(g),
        });
      }
    }

    // =======================================================================
    // D. Deliverables
    // =======================================================================
    for (const d of dels) {
      if (['accepted', 'waived'].includes(d.status)) continue;
      const due = daysUntil(d.due_date);
      const received = ['received', 'under_review'].includes(d.status);

      if (!received && due < 0) {
        const sev = due < -60 ? 'blocker' : due < -14 ? 'warning' : 'warning';
        add({
          code: 'REPORT_OVERDUE',
          severity: sev,
          title: `${d.title} is overdue`,
          detail: `Due ${fmtDate(d.due_date)} — ${Math.abs(due)} days late.${d.reminder_sent_at ? ` Last reminder ${fmtDate(d.reminder_sent_at)}.` : ' No reminder has been sent.'}`,
          remedy: d.reminder_sent_at ? 'Escalate to the programme contact; consider holding the next payment.' : 'Send the reminder today.',
          entityType: 'deliverable', entityId: d.id, dueDate: d.due_date, ...ctx(g),
        });
      } else if (!received && due <= 21) {
        add({
          code: 'REPORT_DUE_SOON',
          severity: 'advisory',
          title: `${d.title} due in ${due} days`,
          detail: `Due ${fmtDate(d.due_date)} from ${org.legal_name}.`,
          remedy: d.reminder_sent_at ? 'Reminder already sent — watch for it.' : 'Send a courtesy reminder with the reporting template.',
          entityType: 'deliverable', entityId: d.id, dueDate: d.due_date, ...ctx(g),
        });
      }

      if (d.status === 'received' && d.received_at && daysBetween(d.received_at, T) > 30) {
        add({
          code: 'REPORT_UNREVIEWED',
          severity: 'warning',
          title: `${d.title} received but never reviewed`,
          detail: `Arrived ${fmtDate(d.received_at)}, ${daysBetween(d.received_at, T)} days ago, and is still unread. Grantees notice.`,
          remedy: 'Review and accept, or go back to the grantee with questions.',
          entityType: 'deliverable', entityId: d.id, ...ctx(g),
        });
      }
    }

    // D2 — active grant with no reporting scheduled at all
    if (g.stage === 'active' && !dels.length && g.usd_amount >= 25000) {
      add({
        code: 'NO_REPORTING_SCHEDULED',
        severity: 'warning',
        title: 'Active grant with no reporting scheduled',
        detail: `${money(g.usd_amount)} is out the door with nothing on the calendar to come back.`,
        remedy: 'Add the deliverables the agreement calls for; if the agreement asks for none, note why.',
        entityType: 'grant', entityId: g.id, ...ctx(g),
      });
    }

    // =======================================================================
    // E. Documents / audit readiness
    // =======================================================================
    if (LIVE_STAGES.includes(g.stage)) {
      const hasExecuted = docs.some((d) => d.doc_type === 'signed_agreement');
      if (agr?.status === 'executed' && !hasExecuted) {
        add({
          code: 'EXECUTED_DOC_MISSING',
          severity: 'warning',
          title: 'Executed agreement marked signed but not filed',
          detail: `The agreement shows as executed ${fmtDate(agr.anthropic_signed_at || agr.grantee_signed_at)}, but no signed copy is in the document register. An auditor will ask for it.`,
          remedy: 'Upload the countersigned PDF and mark it as audit evidence.',
          entityType: 'grant', entityId: g.id, ...ctx(g),
        });
      }
      if (!foreign && !docs.some((d) => d.doc_type === 'determination_letter')) {
        const orgDocs = P.documents.filter((d) => d.entity_type === 'organization' && d.entity_id === org.id);
        if (!orgDocs.some((d) => d.doc_type === 'determination_letter')) {
          add({
            code: 'DETERMINATION_LETTER_MISSING',
            severity: 'advisory',
            title: 'IRS determination letter not on file',
            detail: `${org.legal_name} is verified in the BMF, but the determination letter itself is not in the file.`,
            remedy: 'Request the letter from the grantee for the audit file.',
            entityType: 'organization', entityId: org.id, ...ctx(g),
          });
        }
      }
    }

    // =======================================================================
    // F. Lifecycle hygiene
    // =======================================================================
    if (g.stage === 'active' && g.period_end && daysUntil(g.period_end) < 0) {
      const openDels = dels.filter((d) => !['accepted', 'waived'].includes(d.status));
      const unpaid = pays.filter((p) => PAYABLE_STATUSES.includes(p.status));
      if (!openDels.length && !unpaid.length) {
        add({
          code: 'READY_TO_CLOSE',
          severity: 'advisory',
          title: 'Ready to close out',
          detail: `Period ended ${fmtDate(g.period_end)}, everything is paid and every report is accepted.`,
          remedy: 'Run closeout: file the final report summary, confirm no funds to return, and close.',
          entityType: 'grant', entityId: g.id, ...ctx(g),
        });
      } else if (daysUntil(g.period_end) < -60) {
        add({
          code: 'GRANT_OVERRUNNING',
          severity: 'warning',
          title: 'Grant period ended but the grant is still open',
          detail: `Ended ${fmtDate(g.period_end)} (${Math.abs(daysUntil(g.period_end))} days ago). Outstanding: ${openDels.length} report(s), ${unpaid.length} installment(s).`,
          remedy: 'Chase what is left, or amend the period if the work genuinely slipped.',
          entityType: 'grant', entityId: g.id, ...ctx(g),
        });
      }
    }

    if (['intake', 'diligence'].includes(g.stage)) {
      const lastTouch = all(
        'SELECT MAX(at) AS t FROM activity_log WHERE grant_id = ?', g.id
      )[0]?.t || g.created_at;
      const idle = daysBetween(lastTouch.slice(0, 10), T);
      if (idle > 45) {
        add({
          code: 'PIPELINE_STALLED',
          severity: 'advisory',
          title: `Stalled in ${g.stage} for ${idle} days`,
          detail: `No activity since ${fmtDate(lastTouch)}. ${org.legal_name} is waiting on us.`,
          remedy: 'Move it forward or decline it kindly — leaving it silent is the worst option.',
          entityType: 'grant', entityId: g.id, ...ctx(g),
        });
      }
    }

    // F2 — publicity consent unresolved on an active grant
    if (LIVE_STAGES.includes(g.stage) && g.publicity_consent === 'pending' && g.usd_amount >= 25000) {
      add({
        code: 'PUBLICITY_CONSENT_PENDING',
        severity: 'advisory',
        title: 'Publicity consent still pending',
        detail: 'We have not confirmed whether this grantee may be named publicly. The Public Benefit Report will need an answer.',
        remedy: 'Ask the grantee; record granted or withheld.',
        entityType: 'grant', entityId: g.id, ...ctx(g),
      });
    }
  }

  // =========================================================================
  // G. Budget
  // =========================================================================
  const fy = Math.max(...P.budgets.map((b) => b.fiscal_year), new Date(T).getUTCFullYear());
  for (const b of P.budgets.filter((x) => x.fiscal_year === fy)) {
    const committed = P.grants
      .filter((g) => g.fiscal_year === fy && g.program_area === b.program_area && !['declined', 'withdrawn'].includes(g.stage))
      .reduce((s, g) => s + g.usd_amount, 0);
    if (committed > b.allocation) {
      add({
        code: 'BUDGET_OVERCOMMITTED',
        severity: 'warning',
        title: `${b.program_area} is over budget for FY${fy}`,
        detail: `${money(committed)} committed against a ${money(b.allocation)} allocation — ${money(committed - b.allocation)} over.`,
        remedy: 'Reallocate from an underspent area or take it to the Corporate Philanthropy Lead.',
        entityType: 'budget', entityId: b.id, amount: committed - b.allocation, programArea: b.program_area,
      });
    } else if (b.allocation > 0 && committed / b.allocation < 0.6 && daysUntil(`${fy}-12-31`) < 60 && daysUntil(`${fy}-12-31`) > -30) {
      add({
        code: 'BUDGET_UNDERCOMMITTED',
        severity: 'advisory',
        title: `${b.program_area} is tracking well under budget`,
        detail: `${money(committed)} of ${money(b.allocation)} committed (${Math.round((committed / b.allocation) * 100)}%) with ${daysUntil(`${fy}-12-31`)} days left in FY${fy}.`,
        remedy: 'Decide now: accelerate a pipeline grant, or hand the money back before year end.',
        entityType: 'budget', entityId: b.id, amount: b.allocation - committed, programArea: b.program_area,
      });
    }
  }

  // =========================================================================
  // H. Employee giving
  //
  // A matched gift is a charitable contribution by the company. The money
  // leaves the same account as a grant, lands on the same tax return and is
  // counted in the same annual report — so the same questions get asked of it.
  // What makes it harder to police is that nobody is chasing it: a grantee
  // emails when a payment is late, an employee mostly assumes the company
  // forgot and says nothing.
  //
  // Two of these are deliberately one finding rather than one per gift. A
  // queue of undecided requests is a single visit to a single screen, and
  // eight unpaid matches are a single payment run. Splitting them would put
  // the same piece of work on the list eight times.
  // =========================================================================
  {
    const giftFy = Math.max(...P.gifts.map((g) => g.fiscal_year), new Date(T).getUTCFullYear());
    const thisYear = P.gifts.filter((g) => g.fiscal_year === giftFy);

    // H1 — requests sitting undecided. The employee has already parted with
    // the money; we are the only ones who can close the loop.
    const waiting = thisYear
      .filter((g) => g.match_status === 'pending' && -daysUntil(g.occurred_at) >= 21)
      .sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
    if (waiting.length) {
      const longest = -daysUntil(waiting[0].occurred_at);
      add({
        code: 'GIVING_MATCH_WAITING',
        severity: longest >= 60 ? 'warning' : 'advisory',
        title: `${waiting.length} match ${waiting.length === 1 ? 'request has' : 'requests have'} been waiting over three weeks`,
        detail: `The longest is ${waiting[0].staff_name}'s — ${money(waiting[0].amount_usd)} to ${waiting[0].org_name}, given ${fmtDate(waiting[0].occurred_at)}, ${longest} days ago.`,
        remedy: 'Work the queue on Employee giving: approve, or decline with a reason they can read.',
        entityType: 'employee_giving', entityId: giftFy,
        amount: waiting.reduce((s, g) => s + g.amount_usd, 0),
      });
    }

    // H2 — approved and never paid. A promise the company made and dropped.
    const unpaid = thisYear
      .filter((g) => g.match_status === 'approved' && g.match_decided_at && -daysUntil(g.match_decided_at) >= 30)
      .sort((a, b) => a.match_decided_at.localeCompare(b.match_decided_at));
    if (unpaid.length) {
      const oldest = -daysUntil(unpaid[0].match_decided_at);
      add({
        code: 'GIVING_APPROVED_UNPAID',
        severity: 'warning',
        title: `${money(unpaid.reduce((s, g) => s + g.match_amount_usd, 0))} of approved matches has not been paid`,
        detail: `${unpaid.length} approved ${unpaid.length === 1 ? 'match' : 'matches'}, the oldest decided ${fmtDate(unpaid[0].match_decided_at)} — ${oldest} days ago. Each charity has been told to expect it.`,
        remedy: 'Run the match payment on Employee giving, or tell the employees why it is held.',
        entityType: 'employee_giving', entityId: giftFy,
        amount: unpaid.reduce((s, g) => s + g.match_amount_usd, 0),
      });
    }

    // H3 — the sharp one, and the one that stays per gift, because each is a
    // separate refusal that needs its own written reason. If our own screening
    // failed an organisation, we cannot match a gift to it: that is company
    // money going somewhere the company already decided it would not send it.
    for (const gift of thisYear) {
      if (!['pending', 'approved'].includes(gift.match_status) || !gift.org_id) continue;
      const failed = (P.checksByOrg.get(gift.org_id) || []).filter((c) => c.status === 'failed');
      if (!failed.length) continue;
      const org = P.orgById.get(gift.org_id) || {};
      add({
        code: 'GIVING_ORG_FAILED_DILIGENCE',
        severity: 'blocker',
        title: 'A match is queued to an organisation our own diligence failed',
        detail: `${gift.staff_name} gave ${money(gift.amount_usd)} to ${org.legal_name || gift.org_name}, where the ${failed.map((c) => CHECK_LABELS[c.check_type] ?? c.check_type).join(' and ')} came back failed. An employee may give wherever they like; the company may not follow them there.`,
        remedy: 'Decline the match and say plainly that the refusal is about us, not about their judgement.',
        entityType: 'employee_gift', entityId: gift.id, amount: gift.amount_usd,
        orgId: gift.org_id, orgName: org.legal_name || gift.org_name,
      });
    }

    // H4 — the figure in the annual report against the figure in the ledger.
    const paid = thisYear
      .filter((g) => g.match_status === 'paid')
      .reduce((s, g) => s + g.match_amount_usd, 0);
    const reported = P.pbEntries
      .filter((e) => e.fiscal_year === giftFy && e.source === 'employee_giving')
      .reduce((s, e) => s + e.usd_value, 0);
    if (paid > 0 && Math.round(paid) !== Math.round(reported)) {
      add({
        code: 'GIVING_UNRECONCILED',
        severity: 'warning',
        title: 'Matched giving does not reconcile with the public benefit report',
        detail: `${money(paid)} paid in matches for FY${giftFy}; ${money(reported)} carried in the report. The annual report reads the second figure.`,
        remedy: 'Re-run the match payment, which rewrites the entry, or correct the entry by hand and note why.',
        entityType: 'public_benefit', entityId: giftFy, amount: Math.abs(paid - reported),
      });
    }
  }

  // =========================================================================
  // I. Inbound
  //
  // Every finding here is about silence. An application that is sitting is not
  // a compliance problem in any technical sense — no money is at risk, no
  // document is missing, nothing will fail an audit. What is at risk is a
  // small organisation's planning, and the reason to put it on the same list
  // as a held payment is that silence is the failure most easily mistaken for
  // work in progress.
  // =========================================================================
  {
    const OPEN = ['received', 'screening', 'shortlist', 'diligence'];
    const open = P.applications.filter((a) => OPEN.includes(a.round));
    const inboundFy = Math.max(...P.applications.map((a) => a.fiscal_year), new Date(T).getUTCFullYear());

    // I1 — nobody has touched it. One finding: it is one visit to one queue.
    const quiet = open
      .filter((a) => -daysUntil(a.round_changed_at ?? a.submitted_at) >= 21)
      .sort((a, b) => (a.round_changed_at ?? a.submitted_at).localeCompare(b.round_changed_at ?? b.submitted_at));
    if (quiet.length) {
      const longest = -daysUntil(quiet[0].round_changed_at ?? quiet[0].submitted_at);
      add({
        code: 'APPLICATION_STALE',
        severity: longest >= 45 ? 'warning' : 'advisory',
        title: `${quiet.length} ${quiet.length === 1 ? 'applicant has' : 'applicants have'} heard nothing for over three weeks`,
        detail: `The longest is ${quiet[0].org_name} — ${quiet[0].ref}, untouched since ${fmtDate(quiet[0].round_changed_at ?? quiet[0].submitted_at)}, ${longest} days ago.`,
        remedy: 'Move them on or decline them kindly. A slow no is worse than a fast one.',
        entityType: 'inbound', entityId: inboundFy,
        amount: quiet.reduce((s, a) => s + (a.amount_requested ?? 0), 0),
      });
    }

    // I2 — the answer is written and the applicant does not have it.
    const held = P.drafts
      .filter((d) => d.status === 'draft' && -daysUntil(d.drafted_at) >= 7)
      .sort((a, b) => a.drafted_at.localeCompare(b.drafted_at));
    if (held.length) {
      const byApp = new Map(P.applications.map((a) => [a.id, a]));
      const oldest = -daysUntil(held[0].drafted_at);
      add({
        code: 'OUTREACH_DRAFT_HELD',
        severity: 'warning',
        title: `${held.length} drafted ${held.length === 1 ? 'letter is' : 'letters are'} waiting on approval`,
        detail: `The oldest was written ${fmtDate(held[0].drafted_at)}, ${oldest} days ago, to ${byApp.get(held[0].application_id)?.org_name ?? 'an applicant'}. The answer exists; they do not have it.`,
        remedy: 'Read them on Inbound and send or discard each one.',
        entityType: 'inbound', entityId: inboundFy,
      });
    }

    // I3 — the sharp one, and per application. We decided, recorded it, and
    // never told them. Everything internal looks finished.
    for (const a of P.applications) {
      if (!['declined', 'invited'].includes(a.round)) continue;
      const kind = a.round === 'declined' ? 'declined' : 'invitation';
      const sent = P.drafts.some(
        (d) => d.application_id === a.id && d.kind === kind && d.status === 'approved');
      if (sent) continue;
      const since = -daysUntil(a.round_changed_at ?? a.submitted_at);
      add({
        code: 'DECISION_NOT_COMMUNICATED',
        severity: 'blocker',
        title: `${a.org_name} was ${a.round === 'declined' ? 'declined' : 'invited to apply'} and never told`,
        detail: `${a.ref} moved to ${a.round} ${fmtDate(a.round_changed_at ?? a.submitted_at)}, ${since} days ago, and no letter has gone out. On our side this looks finished; on theirs nothing has happened since the acknowledgement.`,
        remedy: 'Approve the drafted letter on Inbound, or write one and send it today.',
        entityType: 'application', entityId: a.id, amount: a.amount_requested ?? 0,
      });
    }
  }

  const rank = { blocker: 0, warning: 1, advisory: 2 };
  out.sort((a, b) => {
    if (a.waived !== b.waived) return a.waived ? 1 : -1;
    if (rank[a.severity] !== rank[b.severity]) return rank[a.severity] - rank[b.severity];
    const ad = a.dueDate || '9999';
    const bd = b.dueDate || '9999';
    return ad.localeCompare(bd);
  });
  return out.map((f, i) => ({ id: `${f.code}:${f.entityType}:${f.entityId}:${i}`, ...f }));
}

/** Blockers only, for a given grant — used to gate stage transitions and payment release. */
export function blockersFor(grantId) {
  return evaluate().filter(
    (f) => f.severity === 'blocker' && !f.waived &&
      (f.grantId === grantId || f.affects?.some((a) => a.grantId === grantId))
  );
}

/** Every finding touching a grant, however it was aggregated. */
export function findingsFor(grantId) {
  return evaluate().filter((f) => f.grantId === grantId || f.affects?.some((a) => a.grantId === grantId));
}

export const RULE_CATALOG = [
  ['PAY_BEFORE_EXECUTION', 'Money moving before a signature', 'Payment scheduled within 45 days while the agreement is unexecuted.'],
  ['PAY_UNMET_CONDITION', 'Unmet condition precedent', 'An installment tied to an open condition is within 30 days.'],
  ['SCHEDULE_MISMATCH', 'Schedule does not reconcile', 'Installments do not sum to the committed amount.'],
  ['PAY_NON_BANKING_DAY', 'Wrong payment date', 'Scheduled on a weekend or US bank holiday.'],
  ['PAY_BEFORE_PERIOD', 'Payment before period start', 'Lands in the wrong fiscal period.'],
  ['PAY_AFTER_PERIOD', 'Payment after period end', 'Falls outside the period of performance.'],
  ['PAY_UNRECONCILED', 'Unreconciled disbursement', 'Paid over 45 days ago and never tied to the ledger.'],
  ['DILIGENCE_MISSING', 'Diligence not on file', 'A check required for this grantee and vehicle has never been run.'],
  ['DILIGENCE_STALE', 'Diligence out of date', 'A check has aged past its refresh window.'],
  ['DILIGENCE_FAILED', 'Diligence returned a problem', 'A check came back failed.'],
  ['ED_EXPIRING', 'Equivalency determination expiring', 'ED lapses within 90 days, with payments after that date.'],
  ['NO_CHARITABLE_ROUTE', 'No charitable route', 'Unverified grantee with no sponsor, DAF or ER route.'],
  ['ER_TERMS_MISSING', 'ER clauses absent', 'Expenditure responsibility grant without ER terms in the agreement.'],
  ['ER_REPORT_NOT_SCHEDULED', 'ER reporting not scheduled', 'ER grant with no annual report on the calendar.'],
  ['FISCAL_SPONSOR_UNVERIFIED', 'Sponsorship unverified', 'Fiscal sponsor route without a verified sponsorship agreement.'],
  ['APPROVAL_OUTSTANDING', 'Approval outstanding', 'A required internal review has not signed off.'],
  ['APPROVAL_SLA_BREACH', 'Review past service level', 'A pending review has sat longer than its target.'],
  ['APPROVAL_CHANGES_REQUESTED', 'Changes requested', 'A reviewer sent it back.'],
  ['COI_UNCLEARED', 'Conflict not cleared', 'A disclosed conflict has no recorded determination.'],
  ['DAF_RETURN_BENEFIT', 'DAF with return benefit', 'More-than-incidental benefit on a donor-advised fund grant.'],
  ['SPONSORSHIP_UNREVIEWED', 'Sponsorship benefits unreviewed', 'Return benefits without Tax and Communications sign-off.'],
  ['REPORT_OVERDUE', 'Report overdue', 'A deliverable has passed its due date.'],
  ['REPORT_DUE_SOON', 'Report due soon', 'A deliverable falls due within 21 days.'],
  ['REPORT_UNREVIEWED', 'Report unreviewed', 'Received over 30 days ago and still unread.'],
  ['NO_REPORTING_SCHEDULED', 'No reporting scheduled', 'Active grant of $25k+ with nothing to come back.'],
  ['EXECUTED_DOC_MISSING', 'Signed copy not filed', 'Agreement executed but no document in the register.'],
  ['DETERMINATION_LETTER_MISSING', 'Determination letter missing', 'Verified in the BMF but the letter is not in the file.'],
  ['READY_TO_CLOSE', 'Ready to close', 'Period ended, fully paid, all reports accepted.'],
  ['GRANT_OVERRUNNING', 'Grant overrunning', 'Period ended 60+ days ago with items still open.'],
  ['PIPELINE_STALLED', 'Pipeline stalled', 'No activity for 45 days in intake or diligence.'],
  ['PUBLICITY_CONSENT_PENDING', 'Publicity consent pending', 'Named-grantee consent unresolved on an active grant.'],
  ['BUDGET_OVERCOMMITTED', 'Programme over budget', 'Commitments exceed the allocation.'],
  ['BUDGET_UNDERCOMMITTED', 'Programme under budget', 'Tracking under 60% with the year closing.'],
  ['GIVING_MATCH_WAITING', 'Match requests left undecided', 'An employee has been waiting over three weeks on a decision.'],
  ['GIVING_APPROVED_UNPAID', 'Approved match unpaid', 'A match approved over 30 days ago has not been disbursed.'],
  ['GIVING_ORG_FAILED_DILIGENCE', 'Match queued to a failed organisation', 'A gift is queued for matching to an organisation our own screening failed.'],
  ['GIVING_UNRECONCILED', 'Matched giving unreconciled', 'Matches paid do not equal the figure carried in the public benefit report.'],
  ['APPLICATION_STALE', 'Applicant left waiting', 'An open application has had no movement for over three weeks.'],
  ['OUTREACH_DRAFT_HELD', 'Drafted letter not sent', 'A letter has been written and left unapproved for over a week.'],
  ['DECISION_NOT_COMMUNICATED', 'Decision never communicated', 'An application was decided and no letter went out.'],
];
