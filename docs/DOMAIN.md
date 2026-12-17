# The domain

Notes on the charitable-giving mechanics this system models, and why the data
model looks the way it does. Nothing here is legal advice; it is a description
of the rules the software encodes.

---

## Who we can pay, and how

A corporate giving programme does not simply send money to good causes. Each
grant takes one of a handful of **routes**, and the route determines the
paperwork, the diligence and the tax treatment.

### Direct to a US public charity

The common case. The payee is a 501(c)(3) organisation classified as a public
charity under §509(a). We confirm that before the money moves:

- **IRS Pub. 78 / Business Master File** — listed, and contributions
  deductible. The BMF also carries the subsection and foundation classification
  the agreement will cite.
- **Automatic Revocation List** — the organisation has not lost exemption for
  failing to file a Form 990 for three consecutive years. A charity can appear
  in a stale Pub. 78 extract and be revoked; both checks are run.
- **OFAC / SDN screening** — the organisation and its principals are not on the
  Specially Designated Nationals or consolidated sanctions lists.
- **Form W-9** — the taxpayer identification number on file matches the legal
  name.
- **Financial health review** — audited financials, going-concern language,
  reserve months, programme ratio. Required above $50,000.
- **Banking verification** — ACH or wire details confirmed by callback to a
  known number, never by replying to the email that supplied them. This is the
  control that stops payment-redirection fraud, and the system treats it as a
  blocker on any payment we originate.

Each of these expires. The system stores them as dated records with their own
freshness windows rather than as flags, so "verified" and "verified fourteen
months ago" are different states.

### Expenditure responsibility

When the payee is **not** a verified US public charity — a private foundation,
a for-profit social enterprise, an LLC, an individual — a corporate donor can
still fund the work, but must exercise *expenditure responsibility*: a defined
set of obligations that follow the money.

The agreement must carry all of it:

1. **Separate account** — the funds are held and accounted for apart from the
   grantee's other money.
2. **Use restriction** — the funds may be used only for the stated charitable
   purpose, and not for lobbying, electioneering or regranting to individuals.
3. **Repayment** — any portion not used for the purpose is returned.
4. **Records** — the grantee keeps records and makes them available.
5. **Reporting** — a written report for each year the grant is outstanding, and
   a final report at the end.

The system treats an ER-flagged grant whose agreement lacks those clauses as a
blocker (`ER_TERMS_MISSING`), and an ER grant with no annual report scheduled
as a blocker too (`ER_REPORT_NOT_SCHEDULED`) — the obligation is to *collect*
the report, and nothing collects itself.

### International grantmaking

A foreign organisation will not appear in Pub. 78, so a US funder needs another
basis. Two routes:

- **Equivalency determination (ED)** — a qualified practitioner opines that the
  foreign organisation is the equivalent of a US public charity. An ED is
  *dated*: it rests on the organisation's financial data for a period, and
  expires. The system tracks the expiry and raises `ED_EXPIRING` well before
  it lapses, because renewing one takes weeks.
- **Expenditure responsibility** — as above, applied cross-border.

Either way the foreign payee needs a **W-8BEN-E** rather than a W-9, and an
**anti-terrorism certification**. OFAC screening runs on a shorter window (180
days rather than 365) for international payees. The system requires one of ED
or ER on every foreign grant, and a grant with neither raises
`NO_CHARITABLE_ROUTE`.

### Fiscal sponsorship

A project without its own exemption operates under a sponsor that does have
one. In **Model A** (comprehensive) sponsorship the project is not a separate
legal entity at all — it is a programme of the sponsor, and the sponsor must
hold **variance power**: the discretion to redirect the funds to a comparable
purpose. Without variance power the arrangement is a conduit, and the deduction
and the charitable character of the grant are both at risk.

The consequence for the system is that **diligence follows the payee**. The
sponsor is the grantee of record: its W-9, its banking details, its Pub. 78
listing. Asking the sponsored project for a W-9 is asking the wrong party, and
the system does not require one.

### Donor-advised funds

A grant may be *recommended* to a DAF sponsor rather than paid directly. The
sponsor makes the grant; we recommend it. Two consequences the system enforces:

- We are not the payer, so our banking verification and W-9 are not required.
- A DAF grant may not provide **more than incidental benefit** to the advisor.
  A naming right, a table at a gala, tickets, or any other return benefit puts
  the recommendation out of bounds. The system flags any DAF-routed grant with
  a recorded return benefit as a blocker (`DAF_RETURN_BENEFIT`).

### Regranting and intermediaries

Where the grantee will pass funds onward, the selection criteria, downstream
diligence and reporting obligations have to travel with the money. The
regranting template pushes them to the intermediary; the diligence we run is on
the intermediary.

### Sponsorships

A payment to a charity in exchange for *acknowledgement* is a **qualified
sponsorship payment** under §513(i) and is not taxable to the recipient. A
payment in exchange for **advertising** — a message with qualitative claims,
pricing, or a call to action — is unrelated business income for them and a
different thing entirely for us.

The line sits in what the acknowledgement actually says, which makes it a
Communications question and a Tax question at the same time. The system routes
every sponsorship to both, and flags one that reaches agreement without them
(`SPONSORSHIP_UNREVIEWED`).

---

## The lifecycle

```
intake → diligence → approval → agreement → active → closeout → closed
```

Each stage has an entry condition, and the rules engine is what enforces it.
Advancing a grant is a gated transition: the API returns the blockers rather
than the new stage.

| Stage | What has to be true to leave it |
|---|---|
| **Intake** | A payee, an amount, a purpose, a programme, a period |
| **Diligence** | Every required check for this payee current and passed |
| **Approval** | Every required approver has signed off |
| **Agreement** | An executed agreement on file, conditions precedent recorded |
| **Active** | Payments on schedule, reports collected and reviewed |
| **Closeout** | Final report accepted, final payment made or released, unspent funds resolved |

Grants also leave the pipeline sideways — `declined`, `withdrawn`, `on_hold`
— and the system keeps them, because "what did we turn down" is a question
leadership asks.

---

## Conditions and deliverables

Two things look similar and behave differently.

A **condition** is something that must be true before money moves: a signed
countersignature, a revised budget, a board resolution, a matching-funds
confirmation. Conditions are modelled as first-class records with a type
(`precedent_to_payment`, `ongoing`, `reporting`, `closeout`), a due date and a
satisfied-by and satisfied-at, and an instalment can be tied to the specific
condition that releases it. An instalment whose condition is still open warns
at thirty days out and blocks at ten — close enough that moving the date is
still possible, late enough that it is a real problem.

A **deliverable** is something the grantee owes us back: an interim narrative,
a financial report, a final report, an ER annual report. Deliverables have a
due date, a received date, an accepted date and a reviewer. The distinction
between *received* and *accepted* matters: a report that arrived and has sat
unread for six weeks is not the same as one that has been reviewed, and the
system says so (`REPORT_UNREVIEWED`).

Both are first-class so that the rules engine can reason about them without
pattern-matching free text in a notes field.

---

## Measures

Monitoring and evaluation lives or dies on whether the grantee can actually
report the number. The system stores measures per grant with a name, a unit, a
target, a period and a reported value — deliberately a small, flat shape.
Three to five measures a grant that a programme officer can collect are worth
more than a framework nobody fills in.

Reported values flow straight through to the public benefit report, so the
number leadership reads is the number the grantee wrote down, not a
re-keyed one.

---

## Money

**Commitment** is the full award. **Payments** are instalments against it, each
with a scheduled date, a status and — once paid — a ledger reference from
Finance. A commitment is not cash out; the budget screen shows both, and the
pipeline (grants at intake or diligence) separately, so a year-end forecast
does not quietly count grants that may never happen.

**Dates.** Payment dates are checked against US Federal Reserve bank holidays.
The observance rule matters: a holiday falling on a Sunday is observed the
following Monday, and the Federal Reserve does **not** shift a Saturday holiday
to the preceding Friday — banks are closed Saturday anyway. A payment dated on
a weekend or holiday is not an error, but the system shows where it will
actually settle so that a grantee expecting money on the 19th is not left
waiting until the 21st without being told.

**Reconciliation.** A payment marked paid without a ledger reference from
Finance is an open loop. It raises `PAY_UNRECONCILED`, because the month it is
discovered is the month the audit finds it.

---

## Audit readiness

Audit readiness is not a report you run in March. It is a property of the
record, and it comes from three things the system does continuously:

1. **Every mutating route writes to an append-only activity log** with the
   actor, the entity, a summary and a before/after diff.
2. **Diligence is evidence, not a flag** — who ran the check, on what date,
   what the source said, and when it expires.
3. **Waivers are decisions with names on them.** Overriding a blocker requires
   a written rationale and records who accepted the risk; the finding stays
   visible, marked accepted, rather than disappearing.

The audit pack assembles one grant's complete file — record, payee and
diligence, approvals, agreement, conditions, payments, deliverables and
results, documents, and the activity log — into a single document.

---

## What may be delegated

A grants manager's working day is mostly checking: which diligence has gone
stale, which report has not arrived, which payment date lands on a bank
holiday. That is the part worth handing to an agent. The part that is *not*
worth handing over is the decision at the end of it, because every one of those
decisions is an attestation.

So the line this system draws is at the record, not at the task:

- An agent may **read** anything, and may **prepare** anything.
- An agent may not **assert**. A diligence check is a statement by a named
  person that they looked and this is what they found; recording one on an
  agent's say-so would make the diligence file worthless to an auditor,
  whatever it said inside.

In practice that means a run's output is a set of proposals, each naming the
table it would write to, and the approval is what performs the write. The
placeholders `@now` and `@actor` are resolved at approval time, so the
`performed_by` on a diligence check and the actor on its activity-log entry are
the person who approved it. The `auto` autonomy level exists for genuinely
clerical work — an internal note, a reminder flag — and is refused outright on
`payments`, `grants`, `diligence_checks` and `agreements`.

The second rule is that an agent asks rather than guesses. The three cases
planted in the demo data are the ones that matter: a grantee with no EIN (there
is no 501(c)(3) registration to look up, so no check can pass), a check that
previously came back `failed` (an agent must not paper over it), and an
equivalency determination still pending (it cannot be asserted as current).
Each becomes a question against that grantee, the rest of the run continues,
and the task lands in *needs input* with the question attached.

The third rule follows from the first two. If an agent may not assert a fact
about a grantee, it may not assert a fact about itself either — and "here is
what I would do if you ran me" is a claim of exactly that kind. So the
pre-run briefing does not describe the run; it *performs* it, against the live
portfolio, inside a transaction that is rolled back, and reports what came
back. The proposals quoted beforehand are the proposals, the questions are the
questions, and a count that would be wrong at run time is wrong in the briefing
too, where it can still be argued with. The conversation is then filed onto the
task, because what a run was authorised on is part of the record of it.

---

## A note on the vocabulary

| Term | Meaning here |
|---|---|
| **Commitment** | The full award, approved and papered |
| **Payment / instalment** | One scheduled disbursement against a commitment |
| **Vehicle** | How the money travels: direct, DAF, fiscal sponsor, intermediary |
| **Grant type** | What it funds: general operating, project, capacity building, research, sponsorship |
| **Payee** | The organisation that receives the money and owes the diligence |
| **Grantee** | The organisation doing the work (the same as the payee, unless fiscally sponsored) |
| **ER** | Expenditure responsibility |
| **ED** | Equivalency determination |
| **DAF** | Donor-advised fund |
| **Pub. 78 / BMF** | The IRS listings used to verify charitable status |
