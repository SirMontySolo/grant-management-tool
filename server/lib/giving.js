/* --------------------------------------------------------------------------
   Employee giving: what the company will match, and why not.

   The premise this file is built on is that a matched gift is a charitable
   contribution by the company. Not a benefit, not a perk, not payroll. It is
   the company giving money to a charity because an employee did, and it has to
   stand up to exactly the questions any other grant does: is the recipient a
   charity we can give to, did anyone get something back for it, is there a
   receipt, and is it inside the budget.

   That is why the refusals here are so specific. "Your gift is not eligible"
   is the standard corporate answer and it is useless — the employee cannot
   tell whether they made a mistake, whether the charity did, or whether the
   policy is simply mean. Every refusal below names the actual rule and, where
   there is one, the thing the employee could do instead.
   -------------------------------------------------------------------------- */

import { all, one } from '../db.js';

export const policy = () => one('SELECT * FROM giving_policy WHERE id = 1') ?? {
  fiscal_year: new Date().getFullYear(), match_ratio: 1, annual_cap_usd: 25000,
  minimum_gift_usd: 25, volunteer_rate_usd: 30, volunteer_hours_cap: 40,
};

/* What kind of recipient this is, and what that means for a match.

   Every one of these is a real exclusion in a real matching programme, and
   every one of them catches a gift that was made in good faith. The notes are
   written for the person who made it. */
const RECIPIENT = {
  public_charity: { ok: true },
  foreign_charity: {
    ok: true,
    caution: 'A charity outside the US. We can match it, but the company’s deduction works differently and Finance records it separately — nothing for you to do.',
  },
  daf: {
    ok: false,
    code: 'DAF_CONTRIBUTION',
    why: 'This is a contribution into a donor-advised fund rather than a gift to a charity doing the work. Your own deduction happens at that moment, but the money has not reached a charity yet, so there is nothing for the company to match.',
    instead: 'Once you recommend a grant out of the fund to a specific charity, send us that and we will match it.',
  },
  political: {
    ok: false,
    code: 'POLITICAL',
    why: 'Political campaigns, parties, PACs and 501(c)(4) lobbying organisations are outside the programme. This is a line the company does not get to blur, whatever the cause.',
  },
  individual: {
    ok: false,
    code: 'INDIVIDUAL_OR_CROWDFUND',
    why: 'Gifts to individuals, including personal crowdfunding pages, are not charitable contributions in the tax sense, however good the reason. There is no charity on the other side to make the grant to.',
    instead: 'If a 501(c)(3) is administering the fund, give through them and we can match that.',
  },
  religious_sectarian: {
    ok: false,
    code: 'SECTARIAN',
    why: 'We match gifts to religious organisations for their charitable programmes — a food bank, a shelter, a school open to all — but not for worship, religious education or the upkeep of a congregation.',
    instead: 'If the gift was restricted to a charitable programme, tell us which and we will look again.',
  },
  school_tuition: {
    ok: false,
    code: 'TUITION',
    why: 'Tuition, fees and anything that buys a place or a service is not a gift. The school may be a charity, but you received the education.',
  },
  membership: {
    ok: false,
    code: 'DUES',
    why: 'Membership dues buy you membership. Where part of a subscription is a genuine gift, the charity will say so on the receipt and we will match that part.',
  },
  unknown: {
    ok: false,
    code: 'STATUS_UNKNOWN',
    why: 'We have not been able to establish that this organisation is a 501(c)(3) public charity.',
    instead: 'Send us their EIN and we will check it ourselves — this is usually a two-minute fix.',
  },
};

/**
 * Work out what the company will match on one gift, and say why in terms the
 * person who made it can act on.
 *
 * `usedThisYear` is what this employee has already had matched in the same
 * fiscal year, so the cap is applied against a real figure rather than
 * discovered at the end.
 */
export function assessMatch(gift, { policy: p = policy(), usedThisYear = 0, failedChecks = [] } = {}) {
  const reasons = [];
  /* Two kinds of stop, and the difference matters more than it looks. A gift
     to a political campaign is refused and that is the end of it. A gift with
     no receipt yet is not refused at all — it is waiting on one email. Writing
     "declined" on the second kind closes something the employee could have
     fixed in a minute, so the flag travels with the reason and the agent and
     the screen both read it. */
  const FIXABLE = new Set(['NO_RECEIPT', 'STATUS_UNKNOWN']);
  const stop = (code, label, detail, instead) =>
    reasons.push({ kind: 'stop', code, label, detail, instead, fixable: FIXABLE.has(code) });
  const note = (code, label, detail) => reasons.push({ kind: 'note', code, label, detail });

  /* Volunteering is a different arithmetic: hours, not dollars, and the grant
     goes to the charity rather than to the volunteer. */
  if (gift.kind === 'volunteer_hours') {
    const hours = Number(gift.hours ?? 0);
    const rate = p.volunteer_rate_usd;
    const usedHours = Number(gift.hours_used_this_year ?? 0);
    const left = Math.max(0, p.volunteer_hours_cap - usedHours);
    const payable = Math.min(hours, left);
    if (hours <= 0) stop('NO_HOURS', 'No hours logged', 'There is nothing to pay against.');
    if (payable < hours) {
      note('HOURS_CAP', `Capped at ${left} hours`,
        `The programme pays for up to ${p.volunteer_hours_cap} volunteer hours each year and ${usedHours} have already been claimed. The rest of your time is still your time — it is just not billed to the company.`);
    }
    const recipient = RECIPIENT[gift.org_kind ?? 'unknown'] ?? RECIPIENT.unknown;
    if (!recipient.ok) stop(recipient.code, labelFor(recipient.code), recipient.why, recipient.instead);
    if (failedChecks.length) {
      stop('OUR_DILIGENCE_FAILED', 'Our own screening failed this organisation',
        `The company's ${failedChecks.map((c) => CHECK_WORDS[c] ?? c).join(' and ')} on this organisation came back failed, so the company cannot pay anything there. Nothing about this is a judgement on your time.`,
        'Keep volunteering — the hours are yours either way; it is only the payment we cannot make.');
    }
    const amount = reasons.some((r) => r.kind === 'stop') ? 0 : Math.round(payable * rate);
    return {
      eligible: amount > 0,
      amount,
      basis: `${payable} hours at $${rate} an hour`,
      reasons,
    };
  }

  /* --------------------------------------------------------- money gifts */
  const given = Number(gift.amount_usd ?? 0);
  const benefit = Number(gift.benefit_received ?? 0);
  const deductible = Math.max(0, given - benefit);

  const recipient = RECIPIENT[gift.org_kind ?? 'unknown'] ?? RECIPIENT.unknown;
  if (!recipient.ok) stop(recipient.code, labelFor(recipient.code), recipient.why, recipient.instead);
  else if (recipient.caution) note('FOREIGN', 'Charity outside the US', recipient.caution);

  if (failedChecks.length) {
    stop('OUR_DILIGENCE_FAILED', 'Our own screening failed this organisation',
      `The company's ${failedChecks.map((c) => CHECK_WORDS[c] ?? c).join(' and ')} on this organisation came back failed, so the company cannot send money there. Nothing about this is a judgement on the gift.`,
      'Give to them yourself with our blessing — the match is the only part we cannot do.');
  }

  if (!gift.receipt_ref) {
    stop('NO_RECEIPT', 'No receipt on file',
      'We need the charity’s acknowledgement before the company can pay anything — it is what makes this a contribution rather than a transfer.',
      'Forward the receipt email and we will take it from there.');
  }

  if (given < p.minimum_gift_usd) {
    stop('BELOW_MINIMUM', `Below the $${p.minimum_gift_usd} minimum`,
      `The programme matches gifts of $${p.minimum_gift_usd} and over. Below that the paperwork costs more than the match.`);
  }

  /* The quid pro quo rule. The commonest honest mistake in employee giving is
     the gala ticket: a real gift, with a dinner inside it. */
  if (benefit > 0) {
    if (deductible <= 0) {
      stop('BENEFIT_EXCEEDS', 'You received as much as you gave',
        `The value of what you got back (${money(benefit)}) is the whole of the payment, so none of it is a charitable gift.`);
    } else {
      note('BENEFIT_RECEIVED', 'Matched on the deductible part only',
        `${money(given)} paid, less ${money(benefit)} for ${gift.benefit_note ?? 'what you received'}, leaves ${money(deductible)} that is actually a gift. That is the part we match.`);
    }
  }
  if (benefit === 0 && /gala|auction|raffle|ticket|table|dinner|tournament/i.test(gift.note ?? '')) {
    stop('BENEFIT_UNSTATED', 'Was anything received for this?',
      'This looks like an event or an auction. If you got a ticket, a dinner, a place or an item, only the part above its value is a gift, and we need that figure before we can match anything.',
      'The charity’s receipt will state the deductible amount — send that and this resolves itself.');
  }

  /* The cap, applied against what has actually been matched already. */
  const wanted = Math.round(deductible * p.match_ratio);
  const left = Math.max(0, p.annual_cap_usd - usedThisYear);
  let amount = Math.min(wanted, left);
  if (reasons.some((r) => r.kind === 'stop')) amount = 0;
  else if (left <= 0) {
    stop('CAP_REACHED', 'Annual match already used',
      `You have had the full ${money(p.annual_cap_usd)} matched this year. The cap is per employee per fiscal year and resets on 1 January.`);
    amount = 0;
  } else if (wanted > left) {
    note('CAP_PARTIAL', 'Capped by what is left of your allowance',
      `${money(wanted)} would be the full match; ${money(left)} is what remains of your ${money(p.annual_cap_usd)} for the year.`);
  }

  return {
    eligible: amount > 0,
    amount,
    /* The arithmetic is "× 1", but nobody says that out loud. */
    basis: benefit > 0
      ? `${money(deductible)} of it is a gift, ${ratioWord(p)}`
      : `${money(given)}, ${ratioWord(p)}`,
    reasons,
  };
}

const ratioWord = (p) =>
  (p.match_ratio === 1 ? 'matched dollar for dollar' : `matched at ${p.match_ratio}×`);

const CHECK_WORDS = {
  irs_pub78: 'IRS Pub. 78 check',
  irs_auto_revocation: 'IRS auto-revocation screen',
  ofac_sdn: 'sanctions screen',
  financial_review: 'financial review',
  equivalency_determination: 'equivalency determination',
};

const LABELS = {
  DAF_CONTRIBUTION: 'A donor-advised fund contribution',
  POLITICAL: 'Political or lobbying organisation',
  INDIVIDUAL_OR_CROWDFUND: 'A gift to an individual',
  SECTARIAN: 'Religious, and not for a charitable programme',
  TUITION: 'Tuition or fees',
  DUES: 'Membership dues',
  STATUS_UNKNOWN: 'Charitable status not established',
};
const labelFor = (code) => LABELS[code] ?? code;
const money = (n) => `$${Math.round(n).toLocaleString('en-US')}`;

/* -------------------------------------------------------------- summaries */

/** What one employee has given and had matched this year. */
export function employeeYear(email, fiscalYear) {
  const p = policy();
  const gifts = all(
    'SELECT * FROM employee_gifts WHERE staff_email = ? AND fiscal_year = ? ORDER BY occurred_at DESC',
    email, fiscalYear);

  const matched = gifts
    .filter((g) => ['approved', 'paid'].includes(g.match_status))
    .reduce((s, g) => s + g.match_amount_usd, 0);
  const hoursUsed = gifts
    .filter((g) => g.kind === 'volunteer_hours' && ['approved', 'paid'].includes(g.match_status))
    .reduce((s, g) => s + (g.hours ?? 0), 0);

  const given = gifts.filter((g) => g.kind !== 'volunteer_hours').reduce((s, g) => s + g.amount_usd, 0);
  const hours = gifts.filter((g) => g.kind === 'volunteer_hours').reduce((s, g) => s + (g.hours ?? 0), 0);

  const pledges = all(
    'SELECT * FROM payroll_pledges WHERE staff_email = ? AND (ended_at IS NULL OR ended_at > ?) ORDER BY started_at DESC',
    email, `${fiscalYear}-01-01`);

  const failed = failedDiligence();

  return {
    policy: p,
    gifts: gifts.map((g) => ({
      ...g,
      assessment: assessMatch(
        { ...g, hours_used_this_year: hoursUsed },
        { policy: p, usedThisYear: matched, failedChecks: failed.get(g.org_id) ?? [] }),
    })),
    pledges,
    totals: {
      given,
      matched,
      hours,
      hoursUsed,
      capRemaining: Math.max(0, p.annual_cap_usd - matched),
      hoursRemaining: Math.max(0, p.volunteer_hours_cap - hoursUsed),
      pledgedPerYear: pledges.reduce((s, q) => s + q.per_period_usd * q.periods_per_yr, 0),
      waiting: gifts.filter((g) => g.match_status === 'pending').length,
    },
  };
}

/* Organisations our own screening failed. An employee may give wherever they
   like; the company may not follow them there, so a match to one of these is
   refused on the company's account rather than on the employee's judgement.
   This is the one refusal in the programme that is not about the gift. */
function failedDiligence() {
  const rows = all(
    `SELECT c.org_id, c.check_type, o.legal_name
       FROM diligence_checks c JOIN organizations o ON o.id = c.org_id
      WHERE c.status = 'failed'`);
  const m = new Map();
  for (const r of rows) {
    if (!m.has(r.org_id)) m.set(r.org_id, []);
    m.get(r.org_id).push(r.check_type);
  }
  return m;
}

/** The programme as the grants manager has to run it. */
export function programmeYear(fiscalYear) {
  const p = policy();
  const gifts = all('SELECT * FROM employee_gifts WHERE fiscal_year = ? ORDER BY created_at DESC', fiscalYear);

  /* Each employee's running total, so a pending request is assessed against
     the cap as it actually stands rather than as it stood at submission. */
  const used = {};
  const hoursUsed = {};
  for (const g of gifts) {
    if (['approved', 'paid'].includes(g.match_status)) {
      used[g.staff_email] = (used[g.staff_email] ?? 0) + g.match_amount_usd;
      if (g.kind === 'volunteer_hours') hoursUsed[g.staff_email] = (hoursUsed[g.staff_email] ?? 0) + (g.hours ?? 0);
    }
  }

  const failed = failedDiligence();
  const assessed = gifts.map((g) => ({
    ...g,
    assessment: assessMatch(
      { ...g, hours_used_this_year: hoursUsed[g.staff_email] ?? 0 },
      { policy: p, usedThisYear: used[g.staff_email] ?? 0, failedChecks: failed.get(g.org_id) ?? [] }),
  }));

  const pending = assessed.filter((g) => g.match_status === 'pending');
  const approved = assessed.filter((g) => ['approved', 'paid'].includes(g.match_status));

  /* Grouped by the rule that caught them — the view that tells you whether
     the policy is doing its job or just annoying people. */
  const refusals = {};
  for (const g of pending) {
    for (const r of g.assessment.reasons.filter((x) => x.kind === 'stop')) {
      refusals[r.code] = refusals[r.code] ?? { code: r.code, label: r.label, n: 0, detail: r.detail };
      refusals[r.code].n += 1;
    }
  }

  const byOrg = {};
  for (const g of approved) {
    const k = g.org_name;
    byOrg[k] = byOrg[k] ?? { name: k, employees: new Set(), given: 0, matched: 0 };
    byOrg[k].employees.add(g.staff_email);
    byOrg[k].given += g.amount_usd;
    byOrg[k].matched += g.match_amount_usd;
  }

  return {
    policy: p,
    fiscalYear,
    gifts: assessed,
    pending,
    totals: {
      participants: new Set(gifts.map((g) => g.staff_email)).size,
      given: gifts.filter((g) => g.kind !== 'volunteer_hours').reduce((s, g) => s + g.amount_usd, 0),
      matched: approved.reduce((s, g) => s + g.match_amount_usd, 0),
      unpaid: assessed.filter((g) => g.match_status === 'approved').reduce((s, g) => s + g.match_amount_usd, 0),
      hours: gifts.filter((g) => g.kind === 'volunteer_hours').reduce((s, g) => s + (g.hours ?? 0), 0),
      waiting: pending.length,
      blocked: pending.filter((g) => g.assessment.reasons.some((r) => r.kind === 'stop')).length,
      payable: pending.filter((g) => g.assessment.eligible).reduce((s, g) => s + g.assessment.amount, 0),
    },
    refusals: Object.values(refusals).sort((a, b) => b.n - a.n),
    byOrg: Object.values(byOrg)
      .map((o) => ({ name: o.name, employees: o.employees.size, given: o.given, matched: o.matched }))
      .sort((a, b) => (b.given + b.matched) - (a.given + a.matched)),
  };
}
