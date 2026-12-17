/* --------------------------------------------------------------------------
   Inbound applications: eligibility, scoring, rounds, and drafted outreach.

   Two things this file is careful not to do.

   It does not score merit. Whether a project is worth funding is the Corporate
   Philanthropy Lead's judgement, made by reading the proposal. What is
   mechanical — and what eats a grants manager's week — is working out which
   requests can be funded at all, which are in the right place, which have
   arrived with enough paper to assess, and which are asking for money that is
   not there. That is what the score measures, and the labels say so. A
   high-scoring application is one that is ready to be read, not one that is
   good.

   And it does not treat eligibility as a score. A for-profit company is not a
   weak applicant; it is one we cannot make a charitable grant to. Those are
   gates, returned separately, and no amount of points gets past them. It is
   the same distinction the rules engine draws between a blocker and a warning.
   -------------------------------------------------------------------------- */

import { all, one } from '../db.js';
import { todayISO, fmtDate } from './dates.js';

/* ------------------------------------------------------------------ rounds */

export const ROUNDS = [
  { key: 'received', label: 'Received', sub: 'Logged, not yet looked at' },
  { key: 'screening', label: 'Screening', sub: 'Eligibility and fit' },
  { key: 'shortlist', label: 'Shortlist', sub: 'With the Lead for a funding view' },
  { key: 'diligence', label: 'Diligence', sub: 'Tax status, financials, compliance' },
  { key: 'invited', label: 'Invited', sub: 'Converted to a grant in the pipeline' },
  { key: 'declined', label: 'Declined', sub: 'Answered, with a reason' },
  { key: 'withdrawn', label: 'Withdrawn', sub: 'Pulled by the applicant' },
];

export const OPEN_ROUNDS = ['received', 'screening', 'shortlist', 'diligence'];
const FORWARD = ['received', 'screening', 'shortlist', 'diligence', 'invited'];

export const roundLabel = (k) => ROUNDS.find((r) => r.key === k)?.label ?? k;

/** The round after this one, or null at the end of the line. */
export function nextRound(round) {
  const i = FORWARD.indexOf(round);
  return i >= 0 && i < FORWARD.length - 1 ? FORWARD[i + 1] : null;
}

/* ------------------------------------------------------------- eligibility */

/* What we can and cannot make a charitable grant to, and what each answer
   means for the work rather than just whether it passes.

   `stop` means the application cannot proceed as submitted. `route` means it
   can, but it brings a requirement with it that has to be planned for — and
   those requirements are the expensive ones, so they are worth knowing on day
   one rather than at the agreement stage. */
const ELIGIBILITY = {
  public_charity: { ok: true },
  fiscally_sponsored: {
    ok: true,
    route: 'fiscal_sponsor',
    note: (a) => a.fiscal_sponsor_name
      ? `Routed through ${a.fiscal_sponsor_name}. The agreement, the payment and the diligence all follow the sponsor, not the project.`
      : 'Says it is fiscally sponsored but has not named the sponsor. We cannot pay a project; we pay its sponsor, so we need to know who that is.',
    incomplete: (a) => !a.fiscal_sponsor_name,
  },
  foreign_charity: {
    ok: true,
    route: 'ed_or_er',
    note: () => 'Outside the US, so no Pub. 78 listing will exist. Funding needs either an equivalency determination or expenditure responsibility — both add weeks and cost, and both have to be budgeted before anything is promised.',
  },
  government: {
    ok: true,
    route: 'government',
    note: () => 'A government body or public institution. Grantable, but the agreement and the public-purpose language are different from a 501(c)(3) grant.',
  },
  unsure: {
    ok: true,
    route: 'unknown_status',
    note: () => 'The applicant does not know their own tax status. Not a mark against them — small organisations often do not — but nothing can move until it is established.',
  },
  individual: {
    ok: false,
    note: () => 'A grant to an individual is not something this programme makes. Individual grants carry their own rules and approval path, and we do not run one.',
  },
  for_profit: {
    ok: false,
    note: () => 'A for-profit company cannot receive a charitable grant from this programme. If there is a genuine charitable purpose here it would have to run through a charitable intermediary, or be a sponsorship, which is a different budget and a different agreement.',
  },
};

/** The hard and soft gates on an application, in the order they matter. */
export function gatesFor(app) {
  const out = [];
  const rule = ELIGIBILITY[app.stated_org_type] ?? ELIGIBILITY.unsure;

  if (!rule.ok) {
    out.push({ kind: 'stop', code: 'INELIGIBLE_ENTITY', label: 'Not an entity this programme can fund', note: rule.note(app) });
  } else if (rule.route) {
    out.push({
      kind: rule.incomplete?.(app) ? 'stop' : 'route',
      code: `ROUTE_${rule.route.toUpperCase()}`,
      label: rule.route === 'fiscal_sponsor' ? 'Pays through a fiscal sponsor'
        : rule.route === 'ed_or_er' ? 'Needs equivalency determination or expenditure responsibility'
        : rule.route === 'government' ? 'Government or public institution'
        : 'Tax status not established',
      note: rule.note(app),
    });
  }

  /* A US charity with no EIN cannot be looked up at all — not in Pub. 78, not
     on the Auto-Revocation List, nowhere. */
  if (app.country === 'US' && app.stated_org_type === 'public_charity' && !app.stated_ein) {
    out.push({
      kind: 'stop', code: 'NO_EIN',
      label: 'No EIN given',
      note: 'A US public charity has an EIN, and without it there is no registration to verify. Either it was missed on the form or the organisation is not what it says it is — and those need different answers.',
    });
  }

  /* An ask far larger than the applicant's whole year is not disqualifying,
     but it changes what funding them responsibly looks like. */
  if (app.annual_budget > 0 && app.amount_requested > app.annual_budget * 0.5) {
    const share = Math.round((app.amount_requested / app.annual_budget) * 100);
    out.push({
      kind: 'flag', code: 'CONCENTRATION',
      label: `Ask is ${share}% of their annual budget`,
      note: 'A grant this large relative to the organisation makes us a dominant funder, which is a real risk to them as much as to us. Worth a conversation about size and phasing before it goes further.',
    });
  }

  return out;
}

/* ---------------------------------------------------------------- scoring */

/* The vocabulary each programme is actually described by. Matching on these
   is keyword matching and nothing more — it says an application is probably in
   the right pile, not that it is any good. The score's label says as much. */
const PROGRAM_WORDS = {
  'AI Literacy & Education': ['literacy', 'curriculum', 'teacher', 'student', 'school', 'classroom', 'learner', 'training', 'educator', 'college', 'university', 'adult education', 'digital skills'],
  'Economic Resilience': ['worker', 'workforce', 'retraining', 'reskilling', 'displaced', 'employment', 'job', 'wage', 'labour', 'labor', 'automation', 'livelihood', 'union', 'apprenticeship'],
  'Civil Society & Accountability': ['accountability', 'oversight', 'audit', 'journalism', 'reporting', 'transparency', 'civil rights', 'legal aid', 'court', 'litigant', 'government', 'public interest', 'watchdog'],
  'Health & Science Access': ['health', 'clinic', 'patient', 'clinical', 'research', 'scientist', 'laboratory', 'disease', 'care', 'medical', 'compute access', 'science'],
  'Local Communities': ['neighbourhood', 'neighborhood', 'community', 'food', 'housing', 'shelter', 'local', 'resident', 'mutual aid', 'youth', 'elder', 'older adults'],
  'Rapid Response': ['emergency', 'disaster', 'flood', 'fire', 'relief', 'urgent', 'crisis', 'recovery', 'displaced people'],
};

/** Which programme the words in a summary point at, strongest first. */
export function programGuess(text) {
  const t = (text ?? '').toLowerCase();
  return Object.entries(PROGRAM_WORDS)
    .map(([name, words]) => ({ name, hits: words.filter((w) => t.includes(w)) }))
    .filter((r) => r.hits.length > 0)
    .sort((a, b) => b.hits.length - a.hits.length);
}

/* What a complete application has arrived with. Each line is something a
   person would otherwise have to notice was missing and write an email about,
   which is the whole job this is trying to take off their desk. */
const COMPLETENESS = [
  {
    key: 'tax_id', points: 8, label: 'Tax identification',
    has: (a) => a.stated_org_type === 'fiscally_sponsored' ? !!a.fiscal_sponsor_name : !!a.stated_ein,
    missing: (a) => a.stated_org_type === 'fiscally_sponsored'
      ? 'the name of the fiscal sponsor that would receive the grant'
      : 'an EIN or charity registration number',
  },
  { key: 'amount', points: 5, label: 'Amount requested', has: (a) => a.amount_requested > 0, missing: () => 'the amount requested' },
  { key: 'period', points: 5, label: 'Grant period', has: (a) => !!a.period_months, missing: () => 'how many months the work would run for' },
  { key: 'org_budget', points: 5, label: 'Organisation budget', has: (a) => a.annual_budget > 0, missing: () => 'the organisation’s annual budget, so we can size the grant sensibly' },
  {
    key: 'summary', points: 7, label: 'Description of the work',
    has: (a) => (a.summary ?? '').trim().length >= 240,
    missing: () => 'a fuller description of the work — a few sentences is not enough to assess',
  },
  { key: 'proposal_doc', points: 5, label: 'Proposal or project plan', has: (a) => attached(a).some((d) => /proposal|plan|proyecto/i.test(d)), missing: () => 'a proposal or project plan' },
  { key: 'budget_doc', points: 5, label: 'Project budget', has: (a) => attached(a).some((d) => /budget|presupuesto/i.test(d)), missing: () => 'a project budget' },
  { key: 'contact', points: 3, label: 'Named contact with a role', has: (a) => !!a.contact_email && !!a.contact_role, missing: () => 'a named contact and their role' },
  { key: 'website', points: 2, label: 'Website', has: (a) => !!a.website, missing: () => 'a website or other public presence' },
];

const attached = (a) => {
  try { return JSON.parse(a.attachments ?? '[]'); } catch { return []; }
};

const MAX_COMPLETE = COMPLETENESS.reduce((s, c) => s + c.points, 0); // 45

/** Budget headroom in a programme for a year: allocated, less what is already committed. */
export function headroom(fiscalYear, programArea) {
  const allocation = one(
    'SELECT COALESCE(SUM(allocation),0) t FROM budgets WHERE fiscal_year = ? AND program_area = ?',
    fiscalYear, programArea)?.t ?? 0;
  const committed = one(`
    SELECT COALESCE(SUM(usd_amount),0) t FROM grants
    WHERE fiscal_year = ? AND program_area = ?
      AND stage NOT IN ('declined','withdrawn','intake','diligence')`,
    fiscalYear, programArea)?.t ?? 0;
  const typical = one(`
    SELECT COALESCE(AVG(usd_amount),0) t FROM grants
    WHERE program_area = ? AND stage NOT IN ('declined','withdrawn')`, programArea)?.t ?? 0;
  return { allocation, committed, remaining: allocation - committed, typical };
}

/**
 * Score an application out of 100 across three things a person would
 * otherwise check by hand. Every component carries the sentence that explains
 * it, so the number is never the whole answer.
 */
export function scoreApplication(app) {
  const components = [];
  const gates = gatesFor(app);
  const blocked = gates.some((g) => g.kind === 'stop');

  /* ------------------------------------------------- 1. the right pile (30) */
  const guesses = programGuess(`${app.project_title} ${app.summary}`);
  const declared = app.program_area;
  const top = guesses[0];
  let fitPoints = 0;
  let fitNote;
  if (declared && top && top.name === declared) {
    fitPoints = 30;
    fitNote = `Reads like ${declared}, which is also what they chose. Matched on: ${top.hits.slice(0, 4).join(', ')}.`;
  } else if (declared && guesses.some((g) => g.name === declared)) {
    fitPoints = 22;
    fitNote = `Chose ${declared}, and the summary supports it, though it reads closer to ${top.name}. Worth a second opinion on where it belongs.`;
  } else if (declared && top) {
    fitPoints = 12;
    fitNote = `Chose ${declared}, but the summary reads like ${top.name}. Either it is in the wrong pile or it is doing something the programme descriptions do not cover.`;
  } else if (top) {
    fitPoints = 15;
    fitNote = `No programme chosen. The summary points at ${top.name}.`;
  } else {
    fitPoints = 0;
    fitNote = 'Nothing in the summary matches the vocabulary of any programme we run. That may mean it is outside what we fund, or that it is described in terms we do not use — it needs a person to read it.';
  }
  components.push({
    key: 'fit', label: 'Lands in a programme', points: fitPoints, max: 30, note: fitNote,
    caveat: 'Keyword match on the programme descriptions. It says which pile, not whether it is any good.',
  });

  /* --------------------------------------------- 2. against the budget (25) */
  const area = declared ?? top?.name ?? null;
  let budgetPoints = 0;
  let budgetNote;
  let head = null;
  if (!area) {
    budgetPoints = 10;
    budgetNote = 'No programme to check the ask against yet.';
  } else {
    head = headroom(app.fiscal_year, area);
    const ask = app.amount_requested;
    if (head.allocation === 0) {
      budgetPoints = 8;
      budgetNote = `No FY${app.fiscal_year} allocation is set for ${area}, so there is nothing to check this against.`;
    } else if (ask <= head.remaining && (head.typical === 0 || ask <= head.typical * 1.5)) {
      budgetPoints = 25;
      budgetNote = `Fits: ${money(head.remaining)} is uncommitted in ${area}, and the ask is in line with what grants there usually are.`;
    } else if (ask <= head.remaining) {
      budgetPoints = 17;
      budgetNote = `Affordable — ${money(head.remaining)} is uncommitted in ${area} — but the ask is well above the ${money(head.typical)} that is typical there. Fundable at this size only if it displaces something else.`;
    } else if (head.remaining > 0) {
      budgetPoints = 7;
      budgetNote = `Asks ${money(ask)} against ${money(head.remaining)} still uncommitted in ${area}. Not impossible, but it would need either a smaller grant or a decision to move money.`;
    } else {
      budgetPoints = 0;
      budgetNote = `${area} is fully committed for FY${app.fiscal_year}. Anything here is next year's budget, and the applicant should be told that rather than left waiting.`;
    }
  }
  components.push({
    key: 'budget', label: 'Fits what is left', points: budgetPoints, max: 25, note: budgetNote,
  });

  /* ------------------------------------------------ 3. arrived complete (45) */
  const gaps = [];
  let completePoints = 0;
  for (const c of COMPLETENESS) {
    if (c.has(app)) completePoints += c.points;
    else gaps.push({ key: c.key, label: c.label, ask: c.missing(app) });
  }
  components.push({
    key: 'complete', label: 'Arrived complete', points: completePoints, max: MAX_COMPLETE,
    note: gaps.length === 0
      ? 'Everything we need to assess it is here.'
      : `${gaps.length} ${gaps.length === 1 ? 'thing is' : 'things are'} missing: ${gaps.map((g) => g.label.toLowerCase()).join(', ')}.`,
  });

  const total = components.reduce((s, c) => s + c.points, 0);

  /* The band is about what to do next, not about quality — which is why a
     decided application has no band at all. Pinecrest's request arrived
     complete, in the right pile and well inside the budget, and was still
     declined, because none of that is what "should we fund this" turns on. */
  const decided = ['declined', 'withdrawn', 'invited'].includes(app.round);
  const band = decided ? 'closed'
    : blocked ? 'blocked'
    : total >= 70 ? 'ready'
    : total >= 45 ? 'incomplete'
    : 'weak';

  return {
    total,
    band,
    bandLabel: {
      closed: 'Decided',
      blocked: 'Cannot proceed as submitted',
      ready: 'Ready for someone to read',
      incomplete: 'Needs more from the applicant',
      weak: 'Thin — read before chasing',
    }[band],
    components,
    gates,
    gaps,
    headroom: head,
    programGuess: top?.name ?? null,
  };
}

const money = (n) => `$${Math.round(n).toLocaleString('en-US')}`;

/* ------------------------------------------------------- drafted outreach */

/* Every draft is written to be answerable: it says where the application is,
   what happens next, and by when. Nothing here is sent — a draft is a proposal
   to a person, who approves it or does not.

   The deadline arithmetic is deliberately conservative. Telling an applicant
   "about four weeks" and taking six is how a programme gets a reputation. */

const SIGNOFF = (actor) => `\n\nWith thanks,\n${actor}\nAnthropic Philanthropic Fund`;

const firstName = (full) => String(full ?? '').trim().split(/\s+/)[0] || 'there';

export function draftFor(app, kind, { actor = 'The grants team', score = null, extra = {} } = {}) {
  const hi = `Dear ${firstName(app.contact_name)},`;
  const ref = app.ref;

  switch (kind) {
    case 'acknowledgement':
      return {
        kind,
        subject: `We have your application — ${app.project_title} (${ref})`,
        reason: 'Sent on receipt so the applicant knows it arrived and what the timetable is.',
        body: `${hi}

Thank you for your application for ${app.project_title}. It reached us on ${fmtDate(app.submitted_at)} and is logged as ${ref}; please quote that reference if you write to us.

We read everything that comes in. Our first pass is on eligibility and whether the work sits inside one of our programmes, and we aim to come back to you within three weeks either way. If we need anything further to assess it, we will ask for that specifically rather than send you a form.

We know how much work goes into a request like this, and we will not leave you wondering.${SIGNOFF(actor)}`,
      };

    case 'request_info': {
      const gaps = score?.gaps ?? [];
      const list = gaps.map((g) => `  • ${g.ask}`).join('\n');
      return {
        kind,
        subject: `A few things we need to assess your application (${ref})`,
        reason: gaps.length
          ? `${gaps.length} ${gaps.length === 1 ? 'item is' : 'items are'} missing, and the application cannot be assessed without them.`
          : 'Something further is needed before this can be assessed.',
        body: `${hi}

Thank you again for your application for ${app.project_title} (${ref}). We would like to take it further, and to do that we need a little more:

${list || '  • the outstanding items noted on the application'}

There is no form for this — an email with the documents attached is fine. If any of it is difficult to produce, tell us and we will work out what we can do without.

Once we have it, we will come back to you within two weeks.${SIGNOFF(actor)}`,
      };
    }

    case 'advanced':
      return {
        kind,
        subject: `Your application is moving forward (${ref})`,
        reason: `Moved to ${roundLabel(extra.to ?? '')}, so the applicant should hear it from us rather than from silence.`,
        body: `${hi}

Your application for ${app.project_title} (${ref}) has moved to ${roundLabel(extra.to ?? '').toLowerCase()}.

${extra.to === 'shortlist'
  ? 'That means it has cleared our eligibility and fit review and is now with our Corporate Philanthropy Lead, who decides what we recommend funding. We expect to come back to you within four weeks.'
  : 'That means we would like to fund this, subject to the checks we run on every grantee — tax status, financial health and compliance screening. We will write separately with the short list of documents we need. Nothing is committed until those are complete and an agreement is signed, and we will be straight with you if anything changes.'}

This is not yet a decision to fund, and we would rather say that plainly than let it be assumed.${SIGNOFF(actor)}`,
      };

    case 'invitation':
      return {
        kind,
        subject: `We would like to fund this — next steps (${ref})`,
        reason: 'The application has been accepted into the pipeline as a grant; the applicant needs the terms and the paperwork.',
        body: `${hi}

We would like to fund ${app.project_title}, and your application (${ref}) has been set up as a grant in our system.

What happens next: we will send a grant agreement drawn from our standard template, together with a request for the tax and banking documents we need before any payment can be made. Nothing is final until that agreement is signed by both sides.

If the amount or the period we have in mind differs from what you asked for, we will say so before sending anything, not after.${SIGNOFF(actor)}`,
      };

    case 'declined':
      return {
        kind,
        subject: `About your application (${ref})`,
        reason: 'A declined applicant is owed a straight answer and a reason they can act on.',
        body: `${hi}

Thank you for your application for ${app.project_title} (${ref}), and for the work that went into it.

We are not able to fund it. ${extra.reason ?? 'It falls outside what this programme is able to support at the moment.'}

That is a decision about fit and about the money we have this year, not a judgement on the work. If our programmes change in a way that makes this a better match, we would be glad to hear from you again.

We are sorry not to have better news.${SIGNOFF(actor)}`,
      };

    /* The acknowledgement promises an answer within three weeks either way.
       An application sitting past that has broken a promise the company made
       in writing, and this is the letter that owns it rather than hoping
       nobody is counting. It makes no new promise it cannot keep: it says
       where the application actually is and when we will next write. */
    case 'holding': {
      const days = extra.days ?? 21;
      /* The internal round names are for us. "Your application is at
         received" is not a sentence anyone says to an applicant. */
      const WHERE = {
        received: 'in the queue to be read',
        screening: 'with us for the eligibility and fit review',
        shortlist: 'with our Corporate Philanthropy Lead for a funding view',
        diligence: 'in the checks we run before any commitment',
      };
      const where = WHERE[extra.round] ?? null;
      return {
        kind,
        subject: `Still with us — ${app.project_title} (${ref})`,
        reason: `No movement for ${days} days, against the three weeks the acknowledgement promised.`,
        body: `${hi}

I am writing about your application for ${app.project_title} (${ref}), which reached us on ${fmtDate(app.submitted_at)}.

We said we would come back to you within three weeks either way, and we have not. That is our fault and I am sorry for it. ${
  where
    ? `Your application is ${where}. Nothing is wrong with it and nothing further is needed from you at this stage.`
    : 'Nothing is wrong with your application and nothing further is needed from you at this stage.'
}

I would rather give you a date than another assurance: we will write again with a decision or a specific question by ${extra.by ?? 'the end of the month'}. If that slips, you will hear from us about the slip rather than hear nothing.${SIGNOFF(actor)}`,
      };
    }

    default:
      throw new Error(`No draft of kind ${kind}`);
  }
}

/* -------------------------------------------------------------- the queue */

/** Applications with their scores attached, newest first. */
export function queue({ round = null, fiscalYear = null } = {}) {
  const where = [];
  const params = [];
  if (round === 'open') where.push(`round IN (${OPEN_ROUNDS.map(() => '?').join(',')})`), params.push(...OPEN_ROUNDS);
  else if (round) where.push('round = ?'), params.push(round);
  if (fiscalYear) where.push('fiscal_year = ?'), params.push(fiscalYear);

  const rows = all(
    `SELECT * FROM applications ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY submitted_at DESC`,
    ...params);

  return rows.map((a) => ({ ...a, score: scoreApplication(a) }));
}

/** How long something has been sitting where it is. */
export const waitingDays = (app) => {
  const since = app.round_changed_at ?? app.submitted_at;
  return Math.max(0, Math.round((Date.parse(todayISO()) - Date.parse(since.slice(0, 10))) / 86400000));
};
