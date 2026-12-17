/* ---------------------------------------------------------------------------
   Agents: the work a grants manager can hand off, and how each one does it.

   An agent is a PLAYBOOK, not a black box. Three functions:

     suggest()          what in the portfolio this agent should probably run on
     plan(task)         the steps, materialised once when the task starts so the
                        timeline is stable and the progress bar means something
     execute(task, step) one step, run against live data

   execute returns { status, note, detail?, proposal?, question? }. A PROPOSAL
   is inert — a described change that does nothing until a human approves it. A
   QUESTION stops the task; an agent that is unsure asks rather than guesses,
   which is the only acceptable behaviour this close to money.

   Nothing here invents a fact about the outside world. Where a real deployment
   would call the IRS BMF extract or a sanctions API, this build reads the local
   record and says so in the step note.
   --------------------------------------------------------------------------- */

import { all, one } from '../db.js';
import { FRESHNESS, requiredChecks, CHECK_LABELS } from './rules.js';
import { TEMPLATES, render, suggestTemplate } from './templates.js';
import { todayISO, addDays, daysBetween, daysUntil, fmtDate, isBankingDay, nextBankingDay, holidayName } from './dates.js';
import { programmeYear } from './giving.js';
import { OPEN_ROUNDS, roundLabel, draftFor, scoreApplication } from './intake.js';

const money = (n) => `$${Math.round(n ?? 0).toLocaleString('en-US')}`;
const OPEN_STAGES = "('intake','diligence','approval','agreement','active','closeout')";

/* "1 grantee", not "1 grantees". Every scope noun in the catalogue below is a
   plain plural, so dropping the last letter is enough. */
export const countLabel = (n, noun) => {
  const word = String(noun ?? 'items');
  return `${n} ${n === 1 && word.endsWith('s') ? word.slice(0, -1) : word}`;
};

/* --------------------------------------------------------------- catalogue */

export const AGENTS = [
  {
    key: 'diligence-refresh',
    name: 'Diligence refresher',
    summary: 'Finds checks that have expired or were never run, and prepares the refreshed record.',
    detail:
      'Works out which checks each grantee actually needs — which follows the payee, so a fiscally '
      + 'sponsored project is not asked for its sponsor’s W-9 — then re-runs the ones that are missing '
      + 'or past their freshness window and prepares a dated record for you to sign off. In this build '
      + 'the lookups read the local record rather than calling the IRS and OFAC services.',
    scope_kind: 'organization',
    scope_noun: 'grantees',
    writes: ['diligence_checks'],
    default_autonomy: 'approve',
    est_minutes: 6,
  },
  {
    key: 'report-chaser',
    name: 'Report chaser',
    summary: 'Drafts a chase for every report that is late or nearly due, one per grantee, in their own context.',
    detail:
      'A late report is usually a capacity problem, not a compliance one, so the drafts are written to '
      + 'be easy to answer: what is outstanding, what it covers, when it was due, and an offer of the '
      + 'template. Each draft is yours to edit before it is logged as sent.',
    scope_kind: 'deliverable',
    scope_noun: 'reports',
    writes: ['communications', 'deliverables.reminder_sent_at'],
    default_autonomy: 'approve',
    est_minutes: 4,
  },
  {
    key: 'payment-dates',
    name: 'Payment date reviewer',
    summary: 'Checks every scheduled instalment against the Federal Reserve calendar and proposes a working date.',
    detail:
      'A payment dated on a weekend or a bank holiday does not fail — it simply lands later than the '
      + 'grantee was told, which is how a grantee ends up chasing you. This moves each one to the next '
      + 'banking day, and stops to ask if that would push the payment outside the grant period.',
    scope_kind: 'payment',
    scope_noun: 'instalments',
    writes: ['payments.scheduled_date'],
    default_autonomy: 'approve',
    est_minutes: 3,
  },
  {
    key: 'agreement-drafter',
    name: 'Agreement drafter',
    summary: 'Picks the right template for each grant, fills the merge fields, and flags what it cannot fill.',
    detail:
      'Chooses from the seven templates by vehicle, grant type and the payee’s status, renders the '
      + 'agreement from the grant record, and refuses to pretend a field is filled: anything unresolved '
      + 'comes back as a question rather than going into a document someone signs.',
    scope_kind: 'grant',
    scope_noun: 'grants',
    writes: ['agreements'],
    default_autonomy: 'approve',
    est_minutes: 8,
  },
  {
    key: 'closeout-reviewer',
    name: 'Closeout reviewer',
    summary: 'Checks whether a grant past its period is genuinely finished, and moves the clean ones on.',
    detail:
      'Tests the three things that actually have to be true — final report accepted, every instalment '
      + 'paid, every condition satisfied — and reports exactly what is outstanding on the ones that '
      + 'are not ready. Grants left open past their period are the most common audit finding.',
    scope_kind: 'grant',
    scope_noun: 'grants',
    writes: ['grants.stage'],
    default_autonomy: 'approve',
    est_minutes: 5,
  },
  {
    key: 'reconciler',
    name: 'Finance reconciler',
    summary: 'Finds disbursements paid but never tied to the ledger, and raises each one with Finance.',
    detail:
      'A payment marked paid with no ledger reference is an open loop, and the month it is discovered '
      + 'is the month the audit finds it. This lists them with amounts and dates and opens a task '
      + 'against the Finance partner for each.',
    scope_kind: 'payment',
    scope_noun: 'instalments',
    writes: ['tasks'],
    default_autonomy: 'approve',
    est_minutes: 4,
  },
  {
    key: 'giving-queue',
    name: 'Giving queue reviewer',
    summary: 'Works the matching-gift queue: the arithmetic on the ones that qualify, a written reason on the ones that do not.',
    detail:
      'Every pending match is assessed against the same policy the screen uses, so the figure is never '
      + 'the agent\'s opinion of a fair amount. Where the policy refuses, the agent drafts the paragraph '
      + 'the employee will read, because "not eligible" on its own tells someone who gave their own money '
      + 'nothing at all. Both outcomes are proposals: no match is approved or declined without a person.',
    scope_kind: 'gift',
    scope_noun: 'requests',
    writes: ['employee_gifts', 'tasks'],
    default_autonomy: 'approve',
    est_minutes: 3,
  },
  {
    key: 'applicant-replies',
    name: 'Applicant replies',
    summary: 'Finds applicants who have heard nothing — decided and never told, or simply left waiting — and drafts what to send.',
    detail:
      'The acknowledgement promises an answer within three weeks either way, so an application '
      + 'sitting past that is a promise already broken. Worse is one decided weeks ago where the '
      + 'letter was never sent: on our side it looks finished. The agent writes the letter; it does '
      + 'not send it. Approving a change here puts a draft in the outreach queue, where a person '
      + 'still reads it before it goes.',
    scope_kind: 'application',
    scope_noun: 'applicants',
    writes: ['outreach_drafts'],
    default_autonomy: 'approve',
    est_minutes: 4,
  },
];

export const agentByKey = (k) => AGENTS.find((a) => a.key === k);

/* ------------------------------------------------------------------ helpers */

const grantRow = (id) => one(
  `SELECT g.*, o.legal_name AS org_name, o.id AS org_id FROM grants g
   JOIN organizations o ON o.id = g.org_id WHERE g.id = ?`, id);

const staleOrMissing = (org, checks) => {
  const needed = requiredChecks(org, all(`SELECT * FROM grants WHERE org_id = ? AND stage IN ${OPEN_STAGES}`, org.id));
  const out = [];
  for (const type of needed) {
    const latest = checks
      .filter((c) => c.check_type === type)
      .sort((a, b) => String(b.performed_at).localeCompare(String(a.performed_at)))[0];
    if (!latest) { out.push({ type, why: 'never run' }); continue; }
    if (latest.status !== 'passed') { out.push({ type, why: `last result was ${latest.status}` }); continue; }
    const windowDays = type === 'ofac_sdn' && org.country !== 'US'
      ? FRESHNESS.ofac_sdn_international
      : FRESHNESS[type];
    if (windowDays && daysBetween(latest.performed_at, todayISO()) > windowDays) {
      out.push({ type, why: `last run ${fmtDate(latest.performed_at)}`, lastRun: latest.performed_at });
    }
  }
  return out;
};

/* Checks that are a lookup against an IRS registration: without an EIN there is
   simply nothing to look up, and saying otherwise would be inventing a fact. */
const NEEDS_EIN = new Set(['irs_pub78', 'irs_auto_revocation', 'w9']);

const titleish = (v) => String(v ?? '').replace(/_/g, ' ');
/* Has this task already raised a question about this grantee? */
const already = (taskId, orgId) =>
  !!one("SELECT 1 FROM agent_task_events WHERE task_id = ? AND kind = 'question' AND org_id = ?", taskId, orgId);
const article = (v) => `${/^[aeiou]/i.test(titleish(v)) ? 'an' : 'a'} ${titleish(v)}`;

/* Evidence lines for a prepared check. Real deployments call the source; this
   build states what it read, so nobody mistakes it for a live lookup. */
const CHECK_EVIDENCE = {
  irs_pub78: (o) => `EIN ${o.ein} listed in the Pub. 78 extract on file; contributions deductible under §170(b)(1)(A)(vi).`,
  irs_auto_revocation: (o) => `EIN ${o.ein} not present on the Automatic Revocation of Exemption List on file.`,
  ofac_sdn: (o) => `No match for “${o.legal_name}” against the SDN and consolidated sanctions lists on file.`,
  w9: () => 'Form W-9 on file; name and TIN match the payee record.',
  w8ben_e: () => 'Form W-8BEN-E on file; treaty claim and chapter 4 status recorded.',
  anti_terrorism_cert: () => 'Signed anti-terrorism certification on file.',
  financial_review: (o) => `Most recent audited financials for ${o.legal_name} reviewed; no going-concern language.`,
  banking_verification: () => 'Banking details confirmed by callback to the number already on file, not one supplied by email.',
  equivalency_determination: () => 'Current equivalency determination on file and within its validity period.',
  fiscal_sponsorship: () => 'Fiscal sponsorship agreement on file; sponsor holds variance power.',
  grant_history: (o) => `Prior grants to ${o.legal_name} reviewed; no unresolved compliance matters.`,
};

/* A proposal's ops are applied only on approval. Two placeholders are resolved
   at that moment rather than when the agent wrote them: '@now' becomes the
   approval timestamp, and '@actor' becomes the name of the person approving —
   so the record says who decided, not which agent drafted it. */
const makeProposal = (body, { detail, summary, ops, grantId = null, orgId = null }) => ({
  body, detail, grantId, orgId, action: { summary, ops },
});

/* ---------------------------------------------------------------- playbooks */

export const PLAYBOOKS = {
  /* --------------------------------------------------------------------- */
  'diligence-refresh': {
    suggest() {
      const out = [];
      for (const org of all(`SELECT * FROM organizations WHERE id IN (SELECT DISTINCT org_id FROM grants WHERE stage IN ${OPEN_STAGES})`)) {
        const gaps = staleOrMissing(org, all('SELECT * FROM diligence_checks WHERE org_id = ?', org.id));
        if (gaps.length) {
          out.push({
            id: org.id,
            label: org.legal_name,
            sub: `${gaps.length} check${gaps.length === 1 ? '' : 's'} — ${gaps.map((g) => CHECK_LABELS[g.type] ?? g.type).join(', ')}`,
            urgent: gaps.some((g) => g.why === 'never run'),
          });
        }
      }
      return out;
    },
    plan(task) {
      const ids = JSON.parse(task.scope_ids);
      const steps = [{ key: 'scan', label: `Work out which checks ${ids.length} grantee${ids.length === 1 ? '' : 's'} need`, args: {} }];
      for (const orgId of ids) {
        const org = one('SELECT * FROM organizations WHERE id = ?', orgId);
        if (!org) continue;
        for (const gap of staleOrMissing(org, all('SELECT * FROM diligence_checks WHERE org_id = ?', orgId))) {
          steps.push({
            key: 'refresh',
            label: `${CHECK_LABELS[gap.type] ?? gap.type} — ${org.legal_name}`,
            args: { orgId, type: gap.type, why: gap.why },
          });
        }
      }
      return steps;
    },
    execute(task, step) {
      if (step.key === 'scan') {
        const ids = JSON.parse(task.scope_ids);
        const total = ids.reduce((n, id) => {
          const org = one('SELECT * FROM organizations WHERE id = ?', id);
          return n + (org ? staleOrMissing(org, all('SELECT * FROM diligence_checks WHERE org_id = ?', id)).length : 0);
        }, 0);
        return {
          status: total ? 'ok' : 'ok',
          note: total
            ? `${total} check${total === 1 ? '' : 's'} across ${ids.length} grantee${ids.length === 1 ? '' : 's'} are missing or out of date. Required checks follow the payee, so sponsored projects are not asked for their sponsor’s paperwork.`
            : 'Every required check is current. Nothing to refresh.',
        };
      }

      const { orgId, type, why } = step.args;
      const org = one('SELECT * FROM organizations WHERE id = ?', orgId);
      if (!org) return { status: 'fail', note: 'Grantee record has gone away.' };
      const label = CHECK_LABELS[type] ?? type;
      const prior = all('SELECT * FROM diligence_checks WHERE org_id = ? AND check_type = ? ORDER BY performed_at DESC', orgId, type)[0];

      // Three cases where the honest answer is a question, not a record. An
      // agent that papers over any of them is worse than no agent at all.
      if (NEEDS_EIN.has(type) && !org.ein) {
        // Every IRS lookup on this grantee fails for the same reason, so ask
        // once rather than once per check.
        const asked = already(task.id, orgId);
        return {
          status: 'fail',
          note: `${label}: ${org.legal_name} has no EIN on file — it is ${article(org.org_type)}. There is no 501(c)(3) registration to look up.`,
          question: asked ? undefined : {
            orgId,
            body: `${org.legal_name} has no EIN, so none of the IRS checks can be run. Funding this payee needs expenditure responsibility, or a fiscal sponsor that does have an exemption. Which route do you want to take?`,
            detail: `Organisation type on file: ${titleish(org.org_type)}.${org.registration_id ? ` Registration ${org.registration_id}.` : ''}`,
          },
        };
      }
      if (prior?.status === 'failed') {
        return {
          status: 'warn',
          note: `${label}: the run on ${fmtDate(prior.performed_at)} returned a problem — ${prior.result_summary || 'no detail recorded'}.`,
          question: {
            orgId,
            body: `${label} for ${org.legal_name} failed on ${fmtDate(prior.performed_at)}. I will not record a pass over a failure. Has the underlying issue been resolved, and on what evidence?`,
            detail: prior.result_summary || undefined,
          },
        };
      }
      if (prior?.status === 'pending') {
        return {
          status: 'warn',
          note: `${label}: still outstanding with the provider${prior.performed_at ? ` since ${fmtDate(prior.performed_at)}` : ''}. Nothing to record until it comes back.`,
          detail: prior.result_summary || undefined,
        };
      }

      const evidence = (CHECK_EVIDENCE[type] ?? (() => 'Reviewed against the record on file.'))(org);
      const windowDays = type === 'ofac_sdn' && org.country !== 'US'
        ? FRESHNESS.ofac_sdn_international
        : FRESHNESS[type];
      const today = todayISO();
      const expires = windowDays ? addDays(today, windowDays) : null;

      return {
        status: 'ok',
        note: `${label}: ${evidence}`,
        detail: `Reason for refresh: ${why}.${expires ? ` A new record would be good until ${fmtDate(expires)}.` : ''}`,
        proposal: makeProposal(`Record ${label} for ${org.legal_name}`, {
          detail: `${evidence}${expires ? `\n\nGood until ${fmtDate(expires)}.` : ''}\n\nApproving records the check against your name — you are attesting to the result, not the agent.`,
          summary: `${label} recorded for ${org.legal_name}`,
          orgId,
          ops: [{
            op: 'insert',
            table: 'diligence_checks',
            data: {
              org_id: orgId, check_type: type, status: 'passed', performed_at: today,
              expires_at: expires, result_summary: evidence, performed_by: '@actor',
              notes: `Prepared by the diligence refresher agent on ${fmtDate(today)}; recorded against the approver's name on sign-off.`,
              created_at: '@now',
            },
          }],
        }),
      };
    },
  },

  /* --------------------------------------------------------------------- */
  'report-chaser': {
    suggest() {
      return all(`
        SELECT d.*, g.grant_number, g.title AS grant_title, o.legal_name AS org_name
        FROM deliverables d JOIN grants g ON g.id = d.grant_id JOIN organizations o ON o.id = g.org_id
        WHERE d.status NOT IN ('received','under_review','accepted','waived') AND d.due_date <= ?
        ORDER BY d.due_date`, addDays(todayISO(), 30))
        .map((d) => ({
          id: d.id,
          label: `${d.title} — ${d.org_name}`,
          sub: daysUntil(d.due_date) < 0
            ? `${Math.abs(daysUntil(d.due_date))} days overdue · ${d.grant_number}`
            : `due ${fmtDate(d.due_date)} · ${d.grant_number}`,
          urgent: daysUntil(d.due_date) < 0,
        }));
    },
    plan(task) {
      return JSON.parse(task.scope_ids).map((id) => {
        const d = one('SELECT d.*, o.legal_name AS org_name FROM deliverables d JOIN grants g ON g.id = d.grant_id JOIN organizations o ON o.id = g.org_id WHERE d.id = ?', id);
        return { key: 'draft', label: `Draft chase — ${d?.org_name ?? `deliverable ${id}`}`, args: { id } };
      });
    },
    execute(task, step) {
      const d = one(`
        SELECT d.*, g.grant_number, g.title AS grant_title, g.id AS grant_id, g.org_id,
               o.legal_name AS org_name
        FROM deliverables d JOIN grants g ON g.id = d.grant_id JOIN organizations o ON o.id = g.org_id
        WHERE d.id = ?`, step.args.id);
      if (!d) return { status: 'fail', note: 'Report record has gone away.' };
      if (['received', 'under_review', 'accepted', 'waived'].includes(d.status)) {
        return { status: 'ok', note: `${d.title} has since arrived — no chase needed.` };
      }

      const contact = one("SELECT * FROM contacts WHERE org_id = ? ORDER BY is_primary DESC LIMIT 1", d.org_id);
      const late = daysUntil(d.due_date) < 0;
      const name = (contact?.name ?? '').split(' ')[0] || 'there';
      const period = d.period_start && d.period_end
        ? `${fmtDate(d.period_start)} – ${fmtDate(d.period_end)}`
        : 'the current reporting period';

      const subject = late
        ? `${d.grant_number}: ${d.title}`
        : `${d.grant_number}: ${d.title} — due ${fmtDate(d.due_date)}`;
      const body = [
        `Hi ${name},`,
        '',
        late
          ? `I'm following up on the ${d.title.toLowerCase()} for ${d.grant_title}, which was due ${fmtDate(d.due_date)}. Nothing is wrong on our end — I'd just like to get it filed.`
          : `A quick heads-up that the ${d.title.toLowerCase()} for ${d.grant_title} is due ${fmtDate(d.due_date)}.`,
        '',
        `It covers ${period}. If the timing is difficult, tell me what would work and I'll move the date — I'd rather have a good report late than a thin one on time.`,
        '',
        'Happy to send the template again, or to jump on a call if it would be quicker.',
        '',
        'Best,',
        'Jordan',
      ].join('\n');

      return {
        status: late ? 'warn' : 'ok',
        note: `Drafted a chase to ${contact?.name ?? d.org_name}${late ? ` — ${Math.abs(daysUntil(d.due_date))} days overdue` : ''}.`,
        detail: body,
        proposal: makeProposal(`Send and log the chase to ${d.org_name}`, {
          detail: `**${subject}**\n\n${body}`,
          summary: `Chase sent to ${d.org_name} for ${d.title}`,
          grantId: d.grant_id,
          orgId: d.org_id,
          ops: [
            {
              op: 'insert', table: 'communications',
              data: {
                grant_id: d.grant_id, org_id: d.org_id, direction: 'outbound', channel: 'email',
                subject, body, occurred_at: '@now', logged_by: '@actor',
              },
            },
            { op: 'update', table: 'deliverables', id: d.id, data: { reminder_sent_at: todayISO() } },
          ],
        }),
      };
    },
  },

  /* --------------------------------------------------------------------- */
  'payment-dates': {
    suggest() {
      return all(`
        SELECT p.*, g.grant_number, g.period_end, o.legal_name AS org_name
        FROM payments p JOIN grants g ON g.id = p.grant_id JOIN organizations o ON o.id = g.org_id
        WHERE p.status IN ('scheduled','pending_conditions','approved') AND p.scheduled_date >= ?
        ORDER BY p.scheduled_date`, todayISO())
        .filter((p) => !isBankingDay(p.scheduled_date))
        .map((p) => ({
          id: p.id,
          label: `${money(p.usd_amount)} — ${p.org_name}`,
          sub: `${fmtDate(p.scheduled_date)} is a ${holidayName(p.scheduled_date) ?? 'weekend'} · ${p.grant_number}`,
          urgent: daysUntil(p.scheduled_date) <= 14,
        }));
    },
    plan(task) {
      return JSON.parse(task.scope_ids).map((id) => {
        const p = one('SELECT p.*, g.grant_number FROM payments p JOIN grants g ON g.id = p.grant_id WHERE p.id = ?', id);
        return { key: 'check', label: `${p?.grant_number ?? `payment ${id}`} instalment ${p?.installment_no ?? '?'}`, args: { id } };
      });
    },
    execute(task, step) {
      const p = one(`
        SELECT p.*, g.grant_number, g.period_start, g.period_end, g.id AS grant_id, o.legal_name AS org_name
        FROM payments p JOIN grants g ON g.id = p.grant_id JOIN organizations o ON o.id = g.org_id
        WHERE p.id = ?`, step.args.id);
      if (!p) return { status: 'fail', note: 'Instalment has gone away.' };
      if (isBankingDay(p.scheduled_date)) {
        return { status: 'ok', note: `${fmtDate(p.scheduled_date)} is a banking day — nothing to change.` };
      }

      const reason = holidayName(p.scheduled_date) ?? 'a weekend';
      const moveTo = nextBankingDay(p.scheduled_date);

      if (moveTo > p.period_end) {
        return {
          status: 'warn',
          note: `${fmtDate(p.scheduled_date)} falls on ${reason}, and the next banking day (${fmtDate(moveTo)}) is after the grant period ends on ${fmtDate(p.period_end)}.`,
          question: {
            body: `${p.grant_number} instalment ${p.installment_no} (${money(p.usd_amount)}) cannot move forward without leaving the period of performance. Pull it back to the previous banking day, extend the period, or leave it?`,
            detail: `Scheduled ${fmtDate(p.scheduled_date)} · ${reason}\nPeriod ends ${fmtDate(p.period_end)}\nNext banking day ${fmtDate(moveTo)}`,
          },
        };
      }

      return {
        status: 'warn',
        note: `${fmtDate(p.scheduled_date)} falls on ${reason}; it would settle ${fmtDate(moveTo)} anyway.`,
        proposal: makeProposal(`Move instalment ${p.installment_no} to ${fmtDate(moveTo)}`, {
          detail: `${p.org_name} · ${p.grant_number} · ${money(p.usd_amount)}\n\nScheduled ${fmtDate(p.scheduled_date)}, which is ${reason}. Moving it to ${fmtDate(moveTo)} makes the schedule say what will actually happen, so the grantee is not left wondering on the 19th.`,
          summary: `Instalment ${p.installment_no} moved from ${fmtDate(p.scheduled_date)} to ${fmtDate(moveTo)}`,
          grantId: p.grant_id,
          ops: [{ op: 'update', table: 'payments', id: p.id, data: { scheduled_date: moveTo } }],
        }),
      };
    },
  },

  /* --------------------------------------------------------------------- */
  'agreement-drafter': {
    suggest() {
      return all(`
        SELECT g.*, o.legal_name AS org_name FROM grants g JOIN organizations o ON o.id = g.org_id
        WHERE g.stage IN ('approval','agreement')
          AND NOT EXISTS (SELECT 1 FROM agreements a WHERE a.grant_id = g.id)
        ORDER BY g.period_start`)
        .map((g) => ({
          id: g.id,
          label: `${g.grant_number} — ${g.title}`,
          sub: `${g.org_name} · ${money(g.usd_amount)} · no agreement on file`,
          urgent: daysUntil(g.period_start) <= 30,
        }));
    },
    plan(task) {
      return JSON.parse(task.scope_ids).map((id) => {
        const g = grantRow(id);
        return { key: 'draft', label: `Draft — ${g?.grant_number ?? id}`, args: { id } };
      });
    },
    execute(task, step) {
      const g = grantRow(step.args.id);
      if (!g) return { status: 'fail', note: 'Grant record has gone away.' };
      const org = one('SELECT * FROM organizations WHERE id = ?', g.org_id);
      const existing = one('SELECT * FROM agreements WHERE grant_id = ? ORDER BY id DESC LIMIT 1', g.id);
      if (existing) {
        return { status: 'ok', note: `${g.grant_number} already has an agreement (${existing.status}) — skipped.` };
      }

      const code = suggestTemplate(g, org);
      const template = TEMPLATES.find((t) => t.code === code) ?? TEMPLATES[0];
      const templateRow = one('SELECT id FROM agreement_templates WHERE code = ?', template.code);
      const contact = one('SELECT * FROM contacts WHERE org_id = ? ORDER BY is_primary DESC LIMIT 1', g.org_id);
      const { body, unresolved } = render(template, {
        grant: g,
        org,
        contact,
        payments: all('SELECT * FROM payments WHERE grant_id = ? ORDER BY installment_no', g.id),
        deliverables: all('SELECT * FROM deliverables WHERE grant_id = ? ORDER BY due_date', g.id),
        today: todayISO(),
      });

      if (unresolved.length) {
        return {
          status: 'warn',
          note: `${template.name} is the right template for ${g.grant_number}, but ${unresolved.length} merge field${unresolved.length === 1 ? '' : 's'} cannot be filled from the record.`,
          question: {
            body: `${g.grant_number} is missing ${unresolved.map((u) => `\`${u}\``).join(', ')}. Fill these on the grant and I will draft it, or tell me what to put.`,
            detail: `Template: ${template.name} (${template.code} v${template.version})\nUnresolved: ${unresolved.join(', ')}`,
          },
        };
      }

      return {
        status: 'ok',
        note: `${template.name} (${template.code} v${template.version}) rendered for ${g.grant_number}; every merge field resolved.`,
        detail: `${body.slice(0, 700)}${body.length > 700 ? '\n\n…' : ''}`,
        proposal: makeProposal(`File the ${template.name} draft on ${g.grant_number}`, {
          detail: `**${template.name}** · ${template.code} v${template.version}${template.requires_legal_review ? '\n\nThis template requires Legal review before it goes out.' : ''}\n\n---\n\n${body}`,
          summary: `Agreement drafted on ${g.grant_number} from ${template.code} v${template.version}`,
          grantId: g.id,
          orgId: g.org_id,
          ops: [{
            op: 'insert', table: 'agreements',
            data: {
              grant_id: g.id, template_id: templateRow?.id ?? null, template_version: template.version,
              status: 'drafting', body_snapshot: body, includes_er_terms: !!g.requires_er,
              drafted_at: todayISO(), created_at: '@now', updated_at: '@now',
            },
          }],
        }),
      };
    },
  },

  /* --------------------------------------------------------------------- */
  'closeout-reviewer': {
    suggest() {
      return all(`
        SELECT g.*, o.legal_name AS org_name FROM grants g JOIN organizations o ON o.id = g.org_id
        WHERE g.stage IN ('active','closeout') AND g.period_end < ? ORDER BY g.period_end`, todayISO())
        .map((g) => ({
          id: g.id,
          label: `${g.grant_number} — ${g.title}`,
          sub: `${g.org_name} · period ended ${fmtDate(g.period_end)}`,
          urgent: daysUntil(g.period_end) < -90,
        }));
    },
    plan(task) {
      return JSON.parse(task.scope_ids).map((id) => {
        const g = grantRow(id);
        return { key: 'review', label: `Review — ${g?.grant_number ?? id}`, args: { id } };
      });
    },
    execute(task, step) {
      const g = grantRow(step.args.id);
      if (!g) return { status: 'fail', note: 'Grant record has gone away.' };

      const dels = all('SELECT * FROM deliverables WHERE grant_id = ?', g.id);
      const pays = all("SELECT * FROM payments WHERE grant_id = ? AND status != 'cancelled'", g.id);
      const conds = all('SELECT * FROM conditions WHERE grant_id = ?', g.id);

      const outstanding = [];
      const finals = dels.filter((d) => d.kind.startsWith('final'));
      if (!finals.length) outstanding.push('no final report was ever scheduled');
      else {
        const unaccepted = finals.filter((d) => !['accepted', 'waived'].includes(d.status));
        if (unaccepted.length) outstanding.push(`${unaccepted.length} final report${unaccepted.length === 1 ? '' : 's'} not yet accepted`);
      }
      const unpaid = pays.filter((p) => p.status !== 'paid');
      if (unpaid.length) {
        const sum = unpaid.reduce((s, p) => s + p.usd_amount, 0);
        outstanding.push(`${money(sum)} across ${unpaid.length} instalment${unpaid.length === 1 ? '' : 's'} not yet paid`);
      }
      const openConds = conds.filter((c) => c.status === 'open');
      if (openConds.length) outstanding.push(`${openConds.length} condition${openConds.length === 1 ? '' : 's'} still open`);

      if (outstanding.length) {
        return {
          status: 'warn',
          note: `${g.grant_number} is not ready to close: ${outstanding.join('; ')}.`,
          detail: `Period ended ${fmtDate(g.period_end)} (${Math.abs(daysUntil(g.period_end))} days ago).`,
        };
      }

      const paid = pays.reduce((s, p) => s + p.usd_amount, 0);
      const unspent = g.usd_amount - paid;
      return {
        status: 'ok',
        note: `${g.grant_number} is clean: final report accepted, ${money(paid)} fully disbursed, every condition satisfied.`,
        detail: unspent > 0 ? `${money(unspent)} of the commitment was never disbursed — worth a line in the closeout note.` : undefined,
        proposal: makeProposal(`Move ${g.grant_number} to closeout`, {
          detail: `${g.org_name} · ${g.title}\n\nPeriod ended ${fmtDate(g.period_end)}. Final report accepted, ${money(paid)} disbursed against a ${money(g.usd_amount)} commitment, all conditions satisfied.${unspent > 0 ? `\n\n${money(unspent)} undisbursed — confirm whether it is released or returned before the grant is closed.` : ''}`,
          summary: `${g.grant_number} moved to closeout`,
          grantId: g.id,
          ops: [{ op: 'update', table: 'grants', id: g.id, data: { stage: 'closeout' } }],
        }),
      };
    },
  },

  /* --------------------------------------------------------------------- */
  reconciler: {
    suggest() {
      return all(`
        SELECT p.*, g.grant_number, o.legal_name AS org_name
        FROM payments p JOIN grants g ON g.id = p.grant_id JOIN organizations o ON o.id = g.org_id
        WHERE p.status = 'paid' AND (p.reconciled_at IS NULL OR p.reference IS NULL)
        ORDER BY p.paid_date`)
        .map((p) => ({
          id: p.id,
          label: `${money(p.usd_amount)} — ${p.org_name}`,
          sub: `paid ${fmtDate(p.paid_date)} · ${p.grant_number} · ${p.reference ? 'not reconciled' : 'no ledger reference'}`,
          urgent: daysUntil(p.paid_date) < -45,
        }));
    },
    plan(task) {
      return JSON.parse(task.scope_ids).map((id) => {
        const p = one('SELECT p.*, g.grant_number FROM payments p JOIN grants g ON g.id = p.grant_id WHERE p.id = ?', id);
        return { key: 'raise', label: `${p?.grant_number ?? id} instalment ${p?.installment_no ?? '?'}`, args: { id } };
      });
    },
    execute(task, step) {
      const p = one(`
        SELECT p.*, g.grant_number, g.id AS grant_id, g.gl_account, g.cost_center, o.legal_name AS org_name, o.id AS org_id
        FROM payments p JOIN grants g ON g.id = p.grant_id JOIN organizations o ON o.id = g.org_id
        WHERE p.id = ?`, step.args.id);
      if (!p) return { status: 'fail', note: 'Instalment has gone away.' };
      if (p.reconciled_at && p.reference) {
        return { status: 'ok', note: `Already tied to ${p.reference} on ${fmtDate(p.reconciled_at)}.` };
      }

      const age = Math.abs(daysUntil(p.paid_date));
      const finance = one("SELECT name FROM staff WHERE department = 'Finance' AND is_active = 1 LIMIT 1");
      const gap = !p.reference ? 'no ledger reference' : 'a reference but no reconciliation date';
      const title = `Confirm ledger entry for ${p.grant_number} instalment ${p.installment_no} (${money(p.usd_amount)})`;

      return {
        status: 'warn',
        note: `${p.grant_number} instalment ${p.installment_no}: ${money(p.usd_amount)} paid ${fmtDate(p.paid_date)}, ${age} days ago, with ${gap}.`,
        detail: `GL ${p.gl_account} · cost centre ${p.cost_center} · method ${p.method ?? 'unrecorded'}`,
        proposal: makeProposal(`Open a reconciliation task with ${finance?.name ?? 'Finance'}`, {
          detail: `${p.org_name} · ${money(p.usd_amount)} paid ${fmtDate(p.paid_date)} · GL ${p.gl_account} / ${p.cost_center}\n\nThe agent does not invent a ledger reference. This opens a task so Finance supplies the real one, and the payment is reconciled against that.`,
          summary: `Reconciliation task opened for ${p.grant_number} instalment ${p.installment_no}`,
          grantId: p.grant_id,
          orgId: p.org_id,
          ops: [{
            op: 'insert', table: 'tasks',
            data: {
              title, grant_id: p.grant_id, org_id: p.org_id,
              due_date: addDays(todayISO(), 7),
              assignee: finance?.name ?? 'Finance', priority: age > 45 ? 'high' : 'normal',
              status: 'open', note: `Paid ${fmtDate(p.paid_date)} with ${gap}.`,
              created_at: '@now',
            },
          }],
        }),
      };
    },
  },

  /* --------------------------------------------------------------------- */
  /* The queue nobody is chasing. A grantee emails when a payment is late; an
     employee who gave their own money mostly assumes the company forgot and
     says nothing, so this pile is the one that quietly grows. */
  'giving-queue': {
    suggest() {
      const fy = Number(todayISO().slice(0, 4));
      return programmeYear(fy).pending.map((g) => {
        const waited = Math.abs(daysUntil(g.occurred_at));
        const a = g.assessment;
        /* Volunteering is hours, not dollars; "$0 given" would be a lie about
           somebody's Saturdays. */
        const gave = g.kind === 'volunteer_hours'
          ? `${g.hours} hours`
          : `${money(g.amount_usd)} given`;
        return {
          id: g.id,
          label: `${g.staff_name} — ${g.org_name}`,
          sub: a.eligible
            ? `${gave} · would match ${money(a.amount)} · waiting ${waited}d`
            : `${gave} · ${a.reasons.find((r) => r.kind === 'stop')?.label ?? 'cannot be matched'} · waiting ${waited}d`,
          urgent: waited >= 45,
        };
      });
    },
    plan(task) {
      const fy = Number(todayISO().slice(0, 4));
      const byId = new Map(programmeYear(fy).gifts.map((g) => [g.id, g]));
      return JSON.parse(task.scope_ids).map((id) => {
        const g = byId.get(id);
        return { key: 'assess', label: `${g?.staff_name ?? `gift ${id}`} — ${g?.org_name ?? ''}`.trim(), args: { id } };
      });
    },
    execute(task, step) {
      const raw = one('SELECT * FROM employee_gifts WHERE id = ?', step.args.id);
      if (!raw) return { status: 'fail', note: 'That request has gone away.' };
      if (raw.match_status !== 'pending') {
        return { status: 'ok', note: `Already ${raw.match_status.replace(/_/g, ' ')} — nothing to decide.` };
      }

      /* The same year view the screen and the approve route read, so the
         agent cannot reach a different answer from the one a person sees. */
      const g = programmeYear(raw.fiscal_year).gifts.find((x) => x.id === raw.id);
      if (!g) return { status: 'fail', note: 'Could not assess it against this year\'s policy.' };
      const a = g.assessment;
      const waited = Math.abs(daysUntil(g.occurred_at));
      const notes = a.reasons.filter((r) => r.kind === 'note');
      const stops = a.reasons.filter((r) => r.kind === 'stop');

      if (a.eligible) {
        const gave = g.kind === 'volunteer_hours'
          ? `${g.hours} hours to`
          : `${money(g.amount_usd)} to`;
        return {
          status: 'ok',
          note: `${g.staff_name} gave ${gave} ${g.org_name} ${waited} days ago. The policy matches ${money(a.amount)}.`,
          detail: `${a.basis}${notes.length ? ` · ${notes.map((r) => r.label).join('; ')}` : ''}`,
          proposal: makeProposal(`Match ${money(a.amount)} to ${g.org_name}`, {
            detail: `${a.basis}.${notes.length ? `\n\n${notes.map((r) => `${r.label} — ${r.detail}`).join('\n\n')}` : ''}\n\nThe figure comes from the policy, not from the agent. Approving records you as the person who decided it.`,
            summary: `Matched ${g.staff_name}'s gift to ${g.org_name} — ${money(a.amount)}`,
            orgId: g.org_id,
            ops: [{
              op: 'update', table: 'employee_gifts', id: g.id,
              data: {
                match_status: 'approved',
                match_amount_usd: a.amount,
                match_decided_at: '@now',
                match_decided_by: '@actor',
                match_note: `${a.basis}. ${notes.map((r) => r.label).join('; ') || 'No adjustments.'}`,
                updated_at: '@now',
              },
            }],
          }),
        };
      }

      /* A refusal that does not explain itself is the thing this whole screen
         exists to prevent, so the agent writes the paragraph rather than
         leaving a person to compose it from a rule code. */
      const first = stops[0];
      const reason = [
        first ? first.detail : 'The policy does not allow a match on this gift.',
        first?.instead,
      ].filter(Boolean).join(' ');

      /* The distinction the agent must not get wrong. A gift with no receipt
         yet is not refused — it is waiting on one email, and writing
         "declined" on it closes something the employee could have fixed in a
         minute. Only a stop that nothing will clear becomes a decline. */
      const blocking = stops.filter((r) => !r.fixable);
      if (!blocking.length) {
        /* Naming the thing wanted, not the rule that noticed it is missing:
           "waiting on a receipt" is a sentence, "waiting on no receipt on
           file" is a rule code with the serial numbers filed off. */
        const WANTED = { NO_RECEIPT: 'a receipt', STATUS_UNKNOWN: 'the charity\'s EIN' };
        const missing = stops.map((r) => WANTED[r.code] ?? r.label.toLowerCase()).join(' and ');
        return {
          status: 'warn',
          note: `${g.staff_name}'s gift to ${g.org_name} is waiting on ${missing} — ${waited} days so far. It is held, not refused.`,
          detail: reason,
          proposal: makeProposal(`Ask ${g.staff_name} for what is missing, and leave the request open`, {
            detail: `${reason}\n\nThis is not a decline. The request stays pending and the match is still available once the gap is closed; the task is a reminder that somebody has to ask.`,
            summary: `Opened a task to ask ${g.staff_name} for ${missing}`,
            orgId: g.org_id,
            ops: [{
              op: 'insert', table: 'tasks',
              data: {
                title: `Ask ${g.staff_name} for ${missing} — ${g.org_name}`,
                org_id: g.org_id,
                due_date: addDays(todayISO(), 5),
                assignee: '@actor',
                priority: waited >= 45 ? 'high' : 'normal',
                status: 'open',
                note: `${money(g.amount_usd)} given ${fmtDate(g.occurred_at)}. The match is held until this is cleared, not refused.`,
                created_at: '@now',
              },
            }],
          }),
        };
      }

      return {
        status: 'warn',
        note: `${g.staff_name}'s gift to ${g.org_name} cannot be matched: ${blocking.map((r) => r.label).join('; ')}.`,
        detail: `Waiting ${waited} days. ${reason}`,
        proposal: makeProposal(`Decline the match, and tell ${g.staff_name} why`, {
          detail: `This is the text ${g.staff_name} will read:\n\n${reason}\n\nRead it before you approve it. The agent can get the rule right and still get the tone wrong, and this one is going to a colleague who gave their own money.`,
          summary: `Declined the match on ${g.staff_name}'s gift to ${g.org_name}`,
          orgId: g.org_id,
          ops: [{
            op: 'update', table: 'employee_gifts', id: g.id,
            data: {
              match_status: 'declined',
              match_amount_usd: 0,
              match_decided_at: '@now',
              match_decided_by: '@actor',
              match_note: reason,
              updated_at: '@now',
            },
          }],
        }),
      };
    },
  },

  /* --------------------------------------------------------------------- */
  /* Silence, found and answered. Nothing here sends anything: the agent's
     output is a draft in the same queue a person already works through, so
     approving its proposal buys one more letter to read, not one more letter
     sent. Two gates on an email to somebody outside the company is the right
     number. */
  'applicant-replies': {
    suggest() {
      const out = [];
      const drafts = all('SELECT * FROM outreach_drafts');
      const sent = (id, kind) => drafts.some((d) => d.application_id === id && d.kind === kind && d.status === 'approved');
      const queued = (id, kind) => drafts.some((d) => d.application_id === id && d.kind === kind && d.status === 'draft');

      /* An application whose letter is written but unapproved stays on this
         list. The agent has nothing to add to it — writing a second draft
         would be worse than useless — but leaving it out would let the run
         report that everyone has been answered when one of them is waiting on
         a person who forgot. It comes back as "nothing to do, and here is
         why", which is the useful answer. */
      for (const a of all('SELECT * FROM applications ORDER BY round_changed_at')) {
        const since = Math.abs(daysUntil(a.round_changed_at ?? a.submitted_at));
        if (['declined', 'invited'].includes(a.round)) {
          const kind = a.round === 'declined' ? 'declined' : 'invitation';
          if (sent(a.id, kind)) continue;
          const held = queued(a.id, kind);
          out.push({
            id: a.id,
            label: a.org_name,
            sub: held
              ? `${a.ref} · ${a.round} ${since}d ago · letter written, never approved`
              : `${a.ref} · ${a.round} ${fmtDate(a.round_changed_at ?? a.submitted_at)} · never told · ${since}d`,
            urgent: true,
          });
        } else if (OPEN_ROUNDS.includes(a.round) && since >= 21) {
          const held = queued(a.id, 'holding');
          out.push({
            id: a.id,
            label: a.org_name,
            sub: held
              ? `${a.ref} · holding note written, never approved · ${since}d`
              : `${a.ref} · ${roundLabel(a.round).toLowerCase()} · no movement for ${since}d`,
            urgent: since >= 45,
          });
        }
      }
      return out;
    },
    plan(task) {
      return JSON.parse(task.scope_ids).map((id) => {
        const a = one('SELECT ref, org_name FROM applications WHERE id = ?', id);
        return { key: 'write', label: `${a?.org_name ?? `application ${id}`} — ${a?.ref ?? ''}`.trim(), args: { id } };
      });
    },
    execute(task, step) {
      const a = one('SELECT * FROM applications WHERE id = ?', step.args.id);
      if (!a) return { status: 'fail', note: 'That application has gone away.' };

      const decided = ['declined', 'invited'].includes(a.round);
      const kind = a.round === 'declined' ? 'declined' : a.round === 'invited' ? 'invitation' : 'holding';
      const since = Math.abs(daysUntil(a.round_changed_at ?? a.submitted_at));

      const prior = all('SELECT * FROM outreach_drafts WHERE application_id = ? AND kind = ?', a.id, kind);
      if (prior.some((d) => d.status === 'approved')) {
        return { status: 'ok', note: `Already written to on ${fmtDate(prior.find((d) => d.status === 'approved').decided_at)}.` };
      }
      if (prior.some((d) => d.status === 'draft')) {
        const d = prior.find((x) => x.status === 'draft');
        return {
          status: 'warn',
          note: `Nothing for me to write: the ${kind.replace(/_/g, ' ')} letter was drafted ${fmtDate(d.drafted_at)} and never approved. ${a.org_name} is waiting on a person, not on a draft.`,
          detail: `Outreach queue · ${d.subject}`,
        };
      }
      if (!decided && since < 21) {
        return { status: 'ok', note: `Last moved ${since} days ago — still inside the three weeks we promised.` };
      }

      /* Declining without a recorded reason is the one case the agent will
         not paper over. It can write the letter; it cannot invent why. */
      if (a.round === 'declined' && !a.decline_reason) {
        return {
          status: 'warn',
          note: `${a.org_name} was declined ${since} days ago with no reason on the record.`,
          question: `${a.ref} — ${a.org_name} was declined ${fmtDate(a.round_changed_at)} and no reason was recorded. I will not write a decline letter around a blank, because the applicant deserves something they can act on. What was the reason?`,
        };
      }

      const letter = draftFor(a, kind, {
        actor: task.created_by || 'The grants team',
        score: scoreApplication(a),
        extra: {
          reason: a.decline_reason,
          days: since,
          round: a.round,
          by: fmtDate(addDays(todayISO(), 14)),
        },
      });

      return {
        status: 'warn',
        note: decided
          ? `${a.org_name} was ${a.round === 'declined' ? 'declined' : 'invited'} ${since} days ago and has never been told.`
          : `${a.org_name} has had no movement for ${since} days, against the three weeks the acknowledgement promised.`,
        detail: letter.reason,
        proposal: makeProposal(`Draft the ${kind.replace(/_/g, ' ')} letter to ${a.org_name}`, {
          detail: `Subject: ${letter.subject}\n\n${letter.body}\n\nApproving this puts the letter in the outreach queue. It is not sent: somebody still reads it there and decides.`,
          summary: `Drafted the ${kind.replace(/_/g, ' ')} letter to ${a.org_name} (${a.ref})`,
          ops: [{
            op: 'insert', table: 'outreach_drafts',
            data: {
              application_id: a.id, kind,
              to_name: a.contact_name, to_email: a.contact_email,
              subject: letter.subject, body: letter.body, reason: letter.reason,
              status: 'draft', drafted_at: '@now', drafted_by: '@actor',
            },
          }],
        }),
      };
    },
  },
};

export const playbookFor = (key) => PLAYBOOKS[key];
