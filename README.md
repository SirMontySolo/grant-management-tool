# Grants

A grants management system for a corporate giving programme: intake, diligence,
agreement, payment, reporting, closeout — and a rules engine that reads the
whole portfolio continuously so that the missing document, the wrong payment
date and the unmet condition surface before they become a problem.

It is built for one person. A grants manager running a corporate programme
alone needs the system to hold the detail they cannot: which of 113 diligence
checks has quietly expired, which payment lands on a bank holiday, which grant
is one signature short of the money going out the door.

![Needs attention](docs/img/compliance.png)

---

## Running it

```bash
npm install
npm run dev        # API on :5174, Vite on :5173
```

Open http://localhost:5173. The database seeds itself on first run.

```bash
npm run build && npm run preview   # production build served from :5174
npm run seed                       # reseed from scratch
npm run typecheck
```

No native dependencies and no database server: storage is `node:sqlite`, built
into Node 22, writing to `data/grants.db`. Node &ge;22.5 is the only requirement
(developed on 22.23).

The seeded date is fixed at 2026-12-17 so that overdue reports stay overdue and
the demo reads the same tomorrow. Set `GMS_TODAY=YYYY-MM-DD` to move it.

> **All data in this repository is invented.** Every organisation, EIN, person,
> amount and document is synthetic, written to exercise the rules. The app
> shows a "Synthetic demo data" marker in the top bar and on every audit pack
> so that no one mistakes it for a record of real grantmaking.

---

## What it does

### The rules engine

Thirty-three rules run over every grant, payee, payment, approval, condition,
deliverable and budget line. Each finding carries a severity, the specific
detail, the remedy, and links to everything it affects.

| Severity | Meaning |
|---|---|
| **Blocker** | Stops a stage change or a disbursement until cleared or waived in writing |
| **Warning** | Will become a blocker if ignored |
| **Advisory** | Housekeeping, or an opportunity |

They are not a report that someone has to remember to run. Two real state
transitions are gated by them:

- `POST /grants/:id/stage` returns **409** with the blocker list rather than
  advancing a grant that is not ready.
- `POST /payments/:id/approve` returns **409** rather than releasing money
  against an unexecuted agreement, an unmet condition, stale diligence, or a
  payee whose banking details were never verified.

Both can be overridden, and the override is the point: it demands a written
rationale, records who accepted the risk and when, and the finding stays
visible on the grant marked as accepted. A waiver is a decision with a name on
it, not a dismissed notification.

The rule groups:

| Group | Catches |
|---|---|
| Money before paperwork | Payment before execution, against an open condition, on a weekend or US bank holiday, outside the grant period, out of step with the agreement schedule, unreconciled with Finance |
| Diligence | Missing, stale or failed checks; expiring equivalency determination; no charitable route to the payee; expenditure-responsibility terms absent; unverified fiscal sponsor |
| Routing | Approvals outstanding or past SLA, changes requested, uncleared conflict of interest, DAF recommendation carrying a return benefit, unreviewed sponsorship |
| Deliverables | Overdue, due soon, received but unreviewed, nothing scheduled at all |
| Documents | No executed agreement on file, no IRS determination letter |
| Lifecycle | Ready to close, overrunning, stalled in intake, publicity consent outstanding |
| Budget | Over-committed, or under-committed with the year closing |
| Employee giving | Match requests left undecided, approved matches never paid, a match queued to an organisation our own screening failed, matched giving that does not reconcile with the public benefit report |
| Inbound | An applicant left waiting three weeks, a drafted letter held unapproved for a week, and — the one that matters — a decision made, recorded, and never communicated |

One underlying problem produces one finding. A missing W-9 at an organisation
with three open grants is one piece of work, and the finding lists all three
grants it holds up.

### Diligence that can go stale

Diligence is stored as individual dated check records, not as flags on the
organisation. Each type has its own freshness window — IRS Pub. 78 and
Auto-Revocation at 365 days, OFAC at 365 (180 for international payees),
financial review at 18 months, banking verification at 24 months — so the
system can tell the difference between *never run*, *run and passed*, and *ran
clean fourteen months ago*. An auditor gets who ran what, when, and what came
back.

Which checks are required follows the **payee**, not the beneficiary. A
fiscally sponsored project does not need its own W-9; its sponsor does. A
DAF-routed grant does not need our banking verification, because we are not the
one paying. A foreign grantee needs a W-8BEN-E, an anti-terrorism certification
and either an equivalency determination or expenditure responsibility — not a
Pub. 78 lookup that will never find them.

### Approval routing

Legal and Finance on everything. Tax where the structure needs it: a DAF
recommendation, expenditure responsibility, an equivalency determination, or a
sponsorship that needs a qualified-sponsorship-payment analysis. Communications
where there is something to say publicly: a sponsorship, a return benefit, or a
grant large enough that we announce it. Conflicts where one is disclosed.
Executive above $250k.

### Agreements

Seven templates — general operating, project, expenditure responsibility,
international/ED, fiscal sponsorship, regranting, sponsorship — with merge
fields filled from the grant record. The system suggests the right one from the
grant's vehicle, type and the payee's status, and refuses to pretend a field is
filled: anything unresolved comes back in an `unresolved` list rather than
silently rendering `{{grant.period_end}}` into a document someone signs.

### The payment run

Everything scheduled through a chosen horizon, split into what can go out and
what is held, with the reason on each held row. Dates are checked against US
Federal Reserve bank holidays with Sunday-to-Monday observance, and a payment
landing on a non-banking day shows where it will actually settle. Selected
instalments become a batch submitted to Finance.

![The payment run](docs/img/payments.png)

### Agent tasks

The grants manager can hand work to an agent, and the whole design rests on one
line: **agents read anything and decide nothing.** A run produces *proposals* —
described changes with an Approve and a Decline beside them — and the count of
what is waiting on a person is the most prominent number on the page.

Six agents, each a readable playbook (`suggest` / `plan` / `execute`) rather
than a black box:

| Agent | What it does |
|---|---|
| **Diligence refresher** | Finds checks that expired or were never run, works out which ones that grantee actually needs, and prepares the dated record |
| **Report chaser** | Drafts a chase per grantee for reports late or nearly due, written to be easy to answer |
| **Payment date reviewer** | Checks each instalment against the Federal Reserve calendar and proposes a working date |
| **Agreement drafter** | Picks the template, fills the merge fields, flags what it cannot fill |
| **Closeout reviewer** | Checks whether a grant past its period is genuinely finished |
| **Finance reconciler** | Finds disbursements paid but never tied to the ledger |
| **Giving queue reviewer** | Works the matching-gift queue: the policy's arithmetic on the ones that qualify, a written reason on the ones that do not, and a request for what is missing on the ones that are only waiting |
| **Applicant replies** | Finds applicants who have heard nothing — decided and never told, or simply left waiting — and drafts what to send |

- **Create** a task from scratch — pick the agent, tick the scope (what the
  agent says is outstanding is pre-ticked, urgent ones flagged), set autonomy,
  schedule and notifications.
- **Talk to it before running it** — the new-task screen opens a conversation
  beside the scope list. Ask what it would do, what it would change, why it
  picked these, what it would have to ask about, what it will not touch, how
  long it would take by hand. An answer can act on the task you are about to
  create: narrow the selection to the urgent ones, drop the items that would
  come back with nothing, keep a remark as a note for whoever reviews it.
- **Create from a selection** — tick several tasks and build a follow-up whose
  scope is their union, re-tested against the portfolio as it stands now, so
  the follow-up covers what is still wrong rather than repeating settled work.
- **Monitor** — live status and a step-by-step timeline while a run is in
  flight; the list polls only while something is actually moving.
- **Interact** — message the agent, answer its questions, approve or decline
  each change (declining takes a written reason), pause, resume, cancel, re-run.
- **Notify** — per task, over **Slack, email and text**, on the moments worth an
  interruption. Nothing leaves the machine in this build: every send is recorded
  in `agent_notifications` and the UI says so.

Two rules the runner enforces whatever the task is set to. An agent on
`auto` autonomy may apply its own low-risk changes, but **never** to
`payments`, `grants`, `diligence_checks` or `agreements` — those always stop
for a person. And an approval resolves `@now` and `@actor` at the moment of
approval, so the activity log names the human who accepted the change, not the
agent that drafted it.

An agent that cannot support a claim asks instead of guessing. The seeded run
is a worked example: the diligence refresher will not record a Pub. 78 pass for
a grantee with no EIN, will not write `passed` over a prior `failed`, and will
not assert an equivalency determination that is still pending — each becomes a
question, one per grantee, and the rest of the run carries on.

The briefing is answered the only way it can be answered honestly: by
**dry-running the same playbook that would do the work**, inside a transaction
that is rolled back. The figures quoted before the run are the run's own
figures, not a second description of it that could drift. Nothing is written —
the only thing a briefing leaves behind is the conversation itself, filed onto
the created task ahead of the plan, so whoever reviews the task later can see
the terms it was started on. An unmatched question gets *"I do not understand
that one"* rather than a confident guess.

![Agent tasks](docs/img/agent-tasks.png)

![Talking to an agent before running it](docs/img/agent-brief.png)

![Changes waiting on a decision](docs/img/agent-task-changes.png)

### Inbound

Requests arrive through a public form at **`/apply`** and land in a queue at
**Inbound**. The thing worth getting right on the form is not the form, it is
the order of the questions: asking an organisation to write eight hundred words
and only then telling them we cannot fund their legal form is the rudest thing
a grants programme does. So eligibility is asked first and answered
immediately — a for-profit is told plainly, a fiscally sponsored project is
told the grant goes to its sponsor, a charity outside the US is told that
funding it is possible but slower — before anyone has spent an evening on the
rest.

Each application is **scored out of 100 on whether it can be assessed**, which
is not the same as whether it is any good:

| | |
|---|---|
| **Lands in a programme** (30) | Which pile it belongs in, by keyword match against the programme descriptions. The screen says that is all it is. |
| **Fits what is left** (25) | The ask against the uncommitted allocation in that programme, and against what a grant there usually costs. |
| **Arrived complete** (45) | Tax identification, amount, period, organisation budget, a description of substance, a proposal, a budget, a named contact. Each gap is a sentence you could paste into an email. |

**Eligibility is a gate, not a score.** A for-profit company is not a weak
applicant; it is one we cannot make a charitable grant to. Gates come back
separately and advancing past one needs a written reason, exactly as overriding
a blocker does elsewhere. A fiscally sponsored project that has not named its
sponsor is stopped too — and that one is fixable by asking.

The loudest number on the screen is **how long someone has been waiting**, not
how many applications there are.

**Outreach is drafted, never sent.** Moving an application to shortlist or
diligence, declining it, or converting it to a grant writes the message that
should go with it, and a person approves or edits it. Only approval writes to
the correspondence log — a draft lives in its own table, because that log is a
record of what was said, and filling it with what we meant to say is worse than
useless at audit. Moving from *received* to *screening* drafts nothing, because
an email about our own internal bookkeeping is noise dressed up as
transparency.

Converting an invited application creates the organisation record from what the
applicant told us, with a note on the file saying exactly that: none of it is
verified until diligence runs.

![The inbound queue](docs/img/inbound.png)

![A drafted letter waiting on a person](docs/img/inbound-draft.png)

### Employee giving

Staff give their own money, and the company matches it. That match is a
charitable contribution by the company — it leaves the same account as a grant,
lands on the same tax return, and is counted in the same annual report — so it
is approved, paid and reported on the same terms, and refused for the same
reasons.

The screen the employee sees is the one that mattered to get right. A matching
programme that says *not eligible* and stops has communicated nothing: the
person cannot tell whether they made a mistake, the charity did, or the policy
is simply mean. Every refusal here names the rule, explains it in a sentence,
and where there is something to do instead, says what:

- A **contribution into a donor-advised fund** is not yet a gift to a charity.
  *Once you recommend a grant out of the fund to a specific charity, send us
  that and we will match it.*
- A **gift to an individual or a crowdfunding page** has no charity on the
  other side to make the grant to. *If a 501(c)(3) is administering the fund,
  give through them and we can match that.*
- **Political and lobbying organisations** are outside the programme. *This is
  a line the company does not get to blur, whatever the cause.*
- A **religious congregation** is matched for its charitable programmes — a
  food bank, a shelter, a school open to all — but not for worship or the
  upkeep of a congregation.
- **No receipt on file.** The charity's acknowledgement is what makes this a
  contribution rather than a transfer.

Two rules carry the most weight. If the employee **received something** for
their gift — a dinner, a ticket, an auction item — only the part above its
value is a gift, and only that part is matched: a $750 gala gift with $180 of
dinner matches at $570, and the card says so in those words. And if the
company's **own diligence failed** the organisation, the match is refused on
the company's account, not the employee's judgement — the person did nothing
wrong, and the refusal has to say so.

Approving never takes a typed amount. The approver may refuse an eligible gift,
but the figure comes from the policy, so a generous mood cannot quietly become
a precedent. Paying the approved matches writes a single `matching_gifts` row
into the public benefit entries, keyed on its source, so a second payment run
cannot double-count what the annual report then reads.

Volunteering is the other arithmetic: hours rather than dollars, paid to the
charity at an hourly rate, capped per year, and assessed without a receipt
check because there is nothing to receipt.

![What an employee sees](docs/img/giving-mine.png)

![The programme, and what the rules caught](docs/img/giving-programme.png)

### The public page

The fund has a front door of its own at **`/fund`** — *Anthropic* **Philanthropic
Fund** — for people who do not work here: a grantee deciding whether to apply, a
journalist checking a figure, an employee showing their family what the company
funds. The current Public Benefit Report, the key recipients, where the money
went by programme and place, and the headline numbers.

It is a different site that happens to share a bundle, not the internal tool
with the sidebar hidden. It is routed above the app shell, so none of the
internal queries — findings, the payment run, overdue reports, agent tasks — are
ever issued for a visitor.

The reason it has its own API is consent, not convenience:

- **Money in aggregate is public.** A funder reports what it gave away; a total
  names nobody, so the headline figures cover every grant.
- **A grantee is named only where consent was granted** and the grant is cleared
  for the report. Pending is not granted. Withheld is not granted.
- **A reported result is quoted only where the grant behind it may be named**,
  because a result without its grantee is either meaningless or
  re-identifiable.

`server/routes/publicsite.js` is the only place those tests live, and it never
loads a diligence, payment, approval or correspondence table. In the demo data
two FY2026 grants are held back: one whose consent form went out with the
agreement and never came back — which the rules engine raises as
`PUBLICITY_CONSENT_PENDING` for someone to chase — and one where the grantee
asked not to be listed, which is a decision rather than an omission and so
raises nothing. The page states the difference rather than quietly showing a
shorter list than its own totals imply.

Because the page carries a real company's name, the demonstration marker is
unmissable by design: a band above the masthead, and a footer that says plainly
it is not affiliated with, endorsed by, or operated by Anthropic.

![The public page](docs/img/fund-home.png)

### Reporting out

- **Public benefit** — grants plus everything else the company gives that is
  not a cheque (credits, volunteering, pro bono, matching), by programme and by
  place, with reported results pulled straight from accepted grantee reports,
  and a draft narrative to start from.
- **Audit pack** — one grant's complete file as a single markdown document:
  record, payee and diligence, approvals, agreement, conditions, payments,
  deliverables and results, documents, and the full activity log.
- **Registers** — grants, payments, deliverables, inbound applications, matched
  employee giving, findings and the audit log as CSV. The inbound register is
  marked unverified on every row, because nothing an applicant tells us is
  checked until diligence runs and a register that does not say so invites
  somebody to read a self-reported EIN as a confirmed one.

Every mutating route writes to an append-only activity log with the actor, the
entity, and a before/after diff.

---

## Screens

| | |
|---|---|
| **Today** | What is on fire, what is on my list, what is coming |
| **Needs attention** | Every finding, filterable, with Accept risk |
| **Payments** | The run: held vs releasable, batch to Finance |
| **Reporting** | Overdue, upcoming, awaiting review; on-time rate |
| **Grants** | Table or board, filters held in the URL |
| **Grant** | Lifecycle strip and seven tabs — overview, diligence, review & agreement, payments, reporting, file & activity, findings |
| **Grantees** | The payee file: diligence, financial health, documents, history |
| **Budget** | Allocation against commitments and cash out, by programme |
| **Public benefit** | Source data for the annual report |
| **Agent tasks** | Delegated work: create, monitor, decide on every change, notify |
| **Inbound** | Applications from the public form: scored, staged, with the letter drafted |
| **Employee giving** | What staff give and what the company matches — with every refusal explained |
| **The fund** (`/fund`) | The public page: current report, key recipients, where it went |
| **Apply** (`/apply`) | The public application form: eligibility answered first |
| **Library** | Templates, registers, the complete change log |

![A grant](docs/img/grant-detail.png)

Light and dark, keyboard search on ⌘K, and print styles for the pages that get
printed.

---

## How it is built

```
server/
  schema.sql        31 tables; the design notes are in the header
  db.js             node:sqlite wrapper
  lib/rules.js      the rules engine — 40 rules, one evaluator
  lib/dates.js      bank holidays, banking days, fiscal years
  lib/templates.js  7 agreement templates and the merge-field renderer
  lib/places.js     state and country names for reporting
  lib/audit.js      activity log and diffing
  lib/agents.js     the eight agent playbooks — suggest / plan / execute
  lib/runner.js     the task loop, autonomy guards, proposal application
  lib/briefing.js   the pre-run briefing — a dry run, rolled back
  lib/intake.js     eligibility gates, scoring, rounds, drafted outreach
  lib/giving.js     the matching-gift policy and what it refuses, with reasons
  routes/           core · money · ops · insight · agents · publicsite ·
                    intake · giving
src/
  pages/            one file per screen
  components/       ui.tsx · charts.tsx · FindingRow.tsx · BriefChat.tsx · icons.tsx
  lib/              api.ts (fetch + revalidation) · format.ts · types.ts
  styles.css        the whole design system
```

React 18, TypeScript, Vite, Express 4, `node:sqlite`. Charts are hand-written
SVG — one hue for magnitude, a validated categorical palette elsewhere, no
second y-axis, and a legend whenever there is more than one series.

See [`docs/DOMAIN.md`](docs/DOMAIN.md) for the charitable-giving mechanics the
model is built on, and `server/schema.sql` for the data model itself.
