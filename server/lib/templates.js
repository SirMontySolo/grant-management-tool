/**
 * Grant agreement templates.
 *
 * These are working drafting aids, not legal advice, and every one of them is
 * marked for Legal review before it leaves the building. Merge fields use
 * {{dotted.paths}} resolved against the grant/org/payment context.
 */

const COMMON_TAIL = `
## 6. Records and audit
Grantee shall retain records relating to the use of the Funds for seven (7) years from the end of the Grant Period, and shall make those records available to Anthropic or its representatives on reasonable notice.

## 7. Use of name and publicity
{{publicity.clause}} Neither party shall issue a press release naming the other without that party's prior written consent, such consent not to be unreasonably withheld.

## 8. Non-discrimination
Grantee shall not discriminate on the basis of race, colour, religion, sex, sexual orientation, gender identity, national origin, age, disability, veteran status, or any other characteristic protected by applicable law in the selection of beneficiaries, staff or vendors in connection with the Funds.

## 9. Anti-terrorism and sanctions
Grantee represents that it does not and will not knowingly provide material support or resources to any individual or entity designated under applicable sanctions or counter-terrorism authorities, and that neither it nor its principals appear on any such list.

## 10. No lobbying or political activity
No portion of the Funds shall be used to carry on propaganda or otherwise attempt to influence legislation, to participate in any political campaign on behalf of or in opposition to any candidate for public office, or for any non-charitable purpose.

## 11. Termination and repayment
Anthropic may suspend or terminate this agreement, and require repayment of any unexpended or misapplied Funds, if Grantee materially breaches this agreement, if the Funds are used for a purpose other than the Purpose, or if Grantee's tax status changes materially.

## 12. Independent parties
Nothing in this agreement creates a partnership, joint venture, employment or agency relationship between the parties. Grantee retains sole control over the conduct of its activities.

---

**Anthropic, PBC**

Signature: ______________________  Date: ____________
Name: {{anthropic.signatory}}
Title: {{anthropic.signatory_title}}

**{{org.legal_name}}**

Signature: ______________________  Date: ____________
Name: {{contact.name}}
Title: {{contact.title}}
`;

const HEAD = `# Grant Agreement

**Between:** Anthropic, PBC ("Anthropic"), 548 Market Street, San Francisco, California
**And:** {{org.legal_name}}{{org.ein_clause}} ("Grantee"), {{org.address_line}}

**Grant number:** {{grant.number}}
**Date:** {{today}}

---

## 1. Grant
Anthropic awards Grantee {{grant.amount_words}} ({{grant.amount}}) (the "Funds").

## 2. Purpose
{{grant.purpose}}

{{purpose.restriction}}

## 3. Grant period
{{grant.period_start}} through {{grant.period_end}} (the "Grant Period").

## 4. Payment
{{payment.schedule}}

Payment is conditioned on Grantee's continued compliance with this agreement and on Anthropic's receipt of any documentation reasonably required for disbursement.

## 5. Reporting
{{reporting.schedule}}

Reports shall be submitted to the Grants Manager named above. Anthropic may request reasonable clarification, and acceptance of a report is a condition of any subsequent payment so conditioned.
`;

export const TEMPLATES = [
  {
    code: 'GA-GOS',
    name: 'General operating support',
    version: '3.1',
    description: 'Unrestricted support to a verified US public charity. The lightest template — use it wherever the grant is genuinely unrestricted.',
    applies_to: { vehicle: ['direct'], grant_type: ['general_operating'], org_type: ['public_charity'] },
    requires_legal_review: false,
    body: HEAD.replace('{{purpose.restriction}}', 'The Funds are provided as general operating support. Grantee may apply them to any of its charitable activities consistent with the mission described above and with Section 10 below.') + COMMON_TAIL,
  },
  {
    code: 'GA-PROJ',
    name: 'Project / restricted support',
    version: '3.4',
    description: 'Restricted support for a defined project at a verified US public charity. Carries budget-variance and funds-return language.',
    applies_to: { vehicle: ['direct'], grant_type: ['project_support', 'capacity_building'], org_type: ['public_charity'] },
    requires_legal_review: false,
    body: HEAD.replace('{{purpose.restriction}}', `The Funds are restricted to the Purpose. Grantee shall not reallocate more than ten percent (10%) of any approved budget line without Anthropic's prior written consent. Any Funds unexpended at the end of the Grant Period shall be returned to Anthropic within sixty (60) days, unless Anthropic agrees in writing to an alternative use.`) + COMMON_TAIL,
  },
  {
    code: 'GA-ER',
    name: 'Expenditure responsibility',
    version: '2.2',
    description: 'For grantees that are not verified US public charities — private foundations, for-profits, and others. Carries the full ER clause set. Legal review required, no exceptions.',
    applies_to: { requires_er: true },
    requires_legal_review: true,
    body: HEAD.replace('{{purpose.restriction}}', `The Funds are restricted to the Purpose and to charitable purposes within the meaning of Section 170(c)(2)(B) of the Internal Revenue Code.

**Expenditure responsibility.** This grant is made subject to expenditure responsibility. Accordingly:

(a) **Separate account.** Grantee shall maintain the Funds in a separate account, or shall account for them separately on its books, so that the Funds and any income earned on them are at all times traceable and are not commingled with funds devoted to any non-charitable purpose.

(b) **Use restriction.** Grantee shall use the Funds solely for the Purpose. No portion shall be used to carry on propaganda or otherwise attempt to influence legislation, to influence the outcome of any public election, to carry on any voter registration drive, to make a grant to any individual or organisation that does not itself comply with these restrictions, or for any purpose other than a charitable, educational or scientific purpose.

(c) **Reporting.** Grantee shall submit a full and complete written report to Anthropic at least annually for each year in which any portion of the Funds remains unexpended, and a final report within ninety (90) days of the end of the Grant Period. Each report shall describe the use of the Funds, the progress made toward the Purpose, and shall include an accounting of expenditures made from the Funds.

(d) **Records.** Grantee shall maintain books and records adequate to substantiate each expenditure from the Funds, and shall make them available to Anthropic at reasonable times.

(e) **Repayment.** Any portion of the Funds not used for the Purpose, or used in violation of this Section, shall be repaid to Anthropic on demand, and Anthropic may withhold further payments pending resolution.`) + COMMON_TAIL,
  },
  {
    code: 'GA-INTL',
    name: 'International — equivalency determination',
    version: '2.5',
    description: 'Cross-border grant to a foreign charity supported by a current equivalency determination. Adds currency, FX and local-law terms.',
    applies_to: { international: true, requires_ed: true },
    requires_legal_review: true,
    body: HEAD.replace('{{purpose.restriction}}', `The Funds are restricted to the Purpose and to activities that would be charitable if conducted in the United States.

**Equivalency determination.** This grant is made in reliance on a currently valid determination that Grantee is the equivalent of a United States public charity. Grantee shall notify Anthropic promptly of any change in its legal status, governing documents, or principal activities that might affect that determination, and shall cooperate in any refresh of it.

**Currency and exchange.** The Funds are denominated in {{grant.currency}}. Anthropic bears no responsibility for exchange-rate movement between the date of this agreement and the date of each disbursement. Grantee shall report expenditures in {{grant.currency}} and shall state the exchange rate used for any conversion.

**Local law.** Grantee shall comply with all applicable laws of its jurisdiction, including those governing the receipt of foreign funding, registration, and reporting, and shall notify Anthropic promptly if compliance becomes impossible or unlawful.`) + COMMON_TAIL,
  },
  {
    code: 'GA-FS',
    name: 'Fiscally sponsored project',
    version: '2.0',
    description: 'Grant made to a fiscal sponsor for the benefit of a sponsored project. The sponsor is the legal grantee and must hold variance power.',
    applies_to: { vehicle: ['fiscal_sponsor'] },
    requires_legal_review: false,
    body: HEAD.replace('{{purpose.restriction}}', `The Funds are granted to Grantee as fiscal sponsor of {{project.name}} (the "Project") and are restricted to the Purpose.

**Sponsor responsibility.** Grantee confirms that it exercises, and will continue to exercise, full discretion and control over the Funds, including variance power, and that it is legally and financially responsible for the Project's activities. Grantee is the sole legal grantee; the Project is not a party to this agreement.

**Administrative fee.** Any administrative fee retained by Grantee shall not exceed the rate disclosed to Anthropic in writing before execution, and shall be stated in each financial report.

**Change of sponsorship.** If the sponsorship relationship ends during the Grant Period, Grantee shall notify Anthropic within fifteen (15) days, and shall not transfer the Funds to any successor without Anthropic's prior written consent.`) + COMMON_TAIL,
  },
  {
    code: 'GA-REGRANT',
    name: 'Regranting / intermediary',
    version: '1.6',
    description: 'For grantees that will regrant the Funds onward. Pushes selection criteria, downstream diligence and reporting obligations to the intermediary.',
    applies_to: { vehicle: ['intermediary'] },
    requires_legal_review: true,
    body: HEAD.replace('{{purpose.restriction}}', `The Funds are restricted to the Purpose and are intended for onward regranting by Grantee.

**Downstream selection.** Grantee shall select subgrantees against written criteria shared with Anthropic in advance. Anthropic shall have no right to select, approve or veto any individual subgrantee, and shall not earmark any portion of the Funds for a named subgrantee.

**Downstream diligence.** Grantee shall verify the charitable status of each subgrantee, or shall exercise equivalent diligence where the subgrantee is not a verified public charity, and shall require of each subgrantee terms no less protective than Sections 8 through 11 of this agreement.

**Downstream reporting.** Each report shall list every subgrant made from the Funds, with amount, purpose, period and status, and shall summarise the results reported by subgrantees.`) + COMMON_TAIL,
  },
  {
    code: 'GA-SPONS',
    name: 'Charitable sponsorship',
    version: '1.4',
    description: 'Event or programme sponsorship. Carries qualified-sponsorship-payment language so acknowledgement does not tip into advertising.',
    applies_to: { grant_type: ['sponsorship'] },
    requires_legal_review: true,
    body: HEAD.replace('{{purpose.restriction}}', `The Funds support the activity described above.

**Qualified sponsorship payment.** The parties intend this payment to be a qualified sponsorship payment within the meaning of Section 513(i) of the Internal Revenue Code. Accordingly, any acknowledgement of Anthropic shall be limited to Anthropic's name, logo, and general product or service lines, and shall not include qualitative or comparative language, price information, an inducement to purchase, or an endorsement.

**Return benefits.** The return benefits provided to Anthropic are limited to those listed at Annexe A, with an aggregate fair market value of {{grant.benefits_fmv}}. Grantee shall notify Anthropic before providing any benefit not listed. Anthropic's charitable deduction, if any, will be reduced by the fair market value of benefits received.

**No payment from a donor-advised fund.** This payment shall not be made from, or recommended out of, any donor-advised fund.`) + COMMON_TAIL,
  },
];

const n2w = (n) => {
  // Enough for grant amounts; falls back to digits above a billion.
  const ones = ['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve','thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen'];
  const tens = ['','','twenty','thirty','forty','fifty','sixty','seventy','eighty','ninety'];
  const below1000 = (x) => {
    if (x < 20) return ones[x];
    if (x < 100) return tens[Math.floor(x / 10)] + (x % 10 ? `-${ones[x % 10]}` : '');
    return `${ones[Math.floor(x / 100)]} hundred` + (x % 100 ? ` ${below1000(x % 100)}` : '');
  };
  if (!Number.isFinite(n) || n < 0 || n >= 1e9) return String(n);
  const whole = Math.floor(n);
  const parts = [];
  const mils = Math.floor(whole / 1e6);
  const thous = Math.floor((whole % 1e6) / 1000);
  const rest = whole % 1000;
  if (mils) parts.push(`${below1000(mils)} million`);
  if (thous) parts.push(`${below1000(thous)} thousand`);
  if (rest || !parts.length) parts.push(below1000(rest));
  return parts.join(' ');
};

const fmtMoney = (n, cur = 'USD') =>
  (n ?? 0).toLocaleString('en-US', { style: 'currency', currency: cur, maximumFractionDigits: 0 });

const fmtLongDate = (s) =>
  s ? new Date(`${s}T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '[date]';

/** Build the merge context and render a template body. */
export function render(template, { grant, org, contact, payments = [], deliverables = [], today }) {
  const publicity =
    grant.publicity_consent === 'granted'
      ? 'Grantee consents to being identified as a grantee of Anthropic, including in Anthropic\'s Public Benefit Report, and grants Anthropic a limited licence to use its name and logo for that purpose.'
      : grant.publicity_consent === 'withheld'
      ? 'Grantee has not consented to public identification. Anthropic shall not name Grantee publicly without its prior written consent.'
      : '[Publicity consent not yet recorded — confirm with the grantee before execution.]';

  const schedule = payments.length
    ? payments
        .map((p, i) =>
          `${i + 1}. ${fmtMoney(p.amount, grant.currency)} on or about ${fmtLongDate(p.scheduled_date)}${p.condition_text ? `, conditioned on: ${p.condition_text}` : ''}.`
        )
        .join('\n')
    : `The Funds shall be paid in a single instalment within thirty (30) days of the later of the effective date of this agreement and Anthropic's receipt of Grantee's current payment instructions.`;

  const reporting = deliverables.length
    ? deliverables
        .map((dl) => `- **${dl.title}**, due ${fmtLongDate(dl.due_date)}.`)
        .join('\n')
    : '- A final narrative and financial report, due within ninety (90) days of the end of the Grant Period.';

  const map = {
    'today': fmtLongDate(today),
    'grant.number': grant.grant_number,
    'grant.amount': fmtMoney(grant.amount, grant.currency),
    'grant.amount_words': `${n2w(grant.amount)} ${grant.currency === 'USD' ? 'US dollars' : grant.currency}`,
    'grant.currency': grant.currency,
    'grant.purpose': grant.purpose_statement || '[Purpose statement not yet drafted.]',
    'grant.period_start': fmtLongDate(grant.period_start),
    'grant.period_end': fmtLongDate(grant.period_end),
    'grant.benefits_fmv': fmtMoney(grant.benefits_fmv || 0),
    'org.legal_name': org.legal_name,
    'org.ein_clause': org.ein ? `, a tax-exempt organisation under Section 501(c)(3) of the Internal Revenue Code, EIN ${org.ein}` : org.registration_id ? `, registration number ${org.registration_id}` : '',
    'org.address_line': [org.address, org.city, org.state, org.postal_code, org.country !== 'US' ? org.country : null].filter(Boolean).join(', ') || '[address]',
    'contact.name': contact?.name || '[signatory]',
    'contact.title': contact?.title || '[title]',
    'project.name': org.org_type === 'fiscally_sponsored_project' ? org.legal_name : '[project name]',
    'anthropic.signatory': 'Priya Raman',
    'anthropic.signatory_title': 'Corporate Philanthropy Lead',
    'publicity.clause': publicity,
    'payment.schedule': schedule,
    'reporting.schedule': reporting,
  };

  let body = template.body;
  for (const [k, v] of Object.entries(map)) body = body.split(`{{${k}}}`).join(v);
  const unresolved = [...body.matchAll(/\{\{([^}]+)\}\}/g)].map((m) => m[1]);
  return { body, unresolved: [...new Set(unresolved)] };
}

/** Pick the template that best fits a grant. */
export function suggestTemplate(grant, org) {
  if (grant.requires_er) return 'GA-ER';
  if (org.country && org.country !== 'US') return 'GA-INTL';
  if (grant.vehicle === 'fiscal_sponsor') return 'GA-FS';
  if (grant.vehicle === 'intermediary') return 'GA-REGRANT';
  if (grant.grant_type === 'sponsorship') return 'GA-SPONS';
  if (grant.grant_type === 'general_operating') return 'GA-GOS';
  return 'GA-PROJ';
}
