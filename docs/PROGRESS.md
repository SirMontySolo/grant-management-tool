# Running note

Where the build has got to, so a session picking this up cold knows what is
done and what is next. Newest first.

## Done

### Two more registers, and the briefing's guard sentence
- `/export/applications.csv` and `/export/employee-giving.csv`, listed in the
  Library. The inbound register carries a **Verified** column that reads
  *"No — self-reported until diligence runs"* on every row.
- The briefing's "what won't you touch" answer was a hand-written list of four
  tables and had already fallen a table behind. It now reads from
  `PROTECTED_TABLES`, so it cannot drift — the failure mode being telling
  somebody a table is guarded when it is not.
- Confirmed the briefing dry run still writes nothing on the two new agents:
  pending gifts, drafts, tasks, gifts and application events all identical
  before and after briefing both.

### An eighth agent: applicant replies
Silence, found and answered. Two cases, and a third that is the interesting
one.

- **Decided and never told** → draft the decline or invitation letter.
- **Open and left waiting** → a new `holding` letter kind. The
  acknowledgement promises an answer within three weeks either way, so an
  application past that has broken a promise the company made in writing. The
  letter owns it, says where the application actually is in plain words (not
  "your application is at received"), and gives a date rather than another
  assurance.
- **Written but never approved** → the agent proposes *nothing* and says so.
  A second draft would be worse than useless; the applicant is waiting on a
  person, not on a draft. It stays in the pick list rather than being filtered
  out, because leaving it out would let a run report that everyone has been
  answered.
- A decline with no reason on the record raises a **question**, not a letter.
  The agent can write the letter; it cannot invent why.
- Nothing is sent. Approving a change puts a draft in the outreach queue where
  a person still reads it — two gates on an email going outside the company.
- Also fixed: the acknowledgement and holding letters printed a raw ISO date
  (`2026-11-22`) at the applicant.

### A seventh agent: the giving queue reviewer
Works the matching-gift pile. Three outcomes per request, and the third is
the one worth having.

- **Qualifies** → propose the match at the policy's figure. The amount is read
  from `programmeYear()`, the same view the screen and the approve route use,
  so the agent cannot reach a different answer from the one a person sees.
- **Refused** → propose a decline *and write the paragraph the employee will
  read*. "Not eligible" on its own tells someone who gave their own money
  nothing.
- **Only waiting** → neither. A gift with no receipt yet is not refused, it is
  waiting on one email, and writing *declined* on it closes something the
  employee could have fixed in a minute. `assessMatch` now flags
  `fixable` on `NO_RECEIPT` and `STATUS_UNKNOWN`; the agent proposes a task to
  ask, and the request stays pending. The screen reads the same flag: the
  reason is drawn in warn rather than crit, and the disabled button says
  *Waiting on them* rather than *Cannot match*.
- `employee_gifts` added to `PROTECTED`, so an agent on `auto` may never match
  or decline on its own. **Verified**: an auto task over the whole queue ended
  `needs_review` with `changes_applied: 0` and the gift untouched.
- Two bugs this turned up. The briefing keeps its own copy of the protected
  list and the startup assertion caught the drift immediately — which is what
  it was written for. And `employee_gifts` was protected but not *writable*,
  so the proposal could not be approved by anyone: a new startup check now
  asserts `PROTECTED ⊆ WRITABLE`, because a protected table that is not
  writable produces proposals nobody can accept.
- **Verified in the browser**: ran it over all 10 requests, approved the
  $570 Harbor Light match, and the record reads `match_decided_by: Jordan
  Reyes` — the person who approved it, not the agent that drafted it.

### Print styles
Printing is a supported output, not an accident: a grant record carried into a
meeting, the payment run taken to Finance, Needs attention worked through on
paper.

- A reader in dark mode gets the light palette back — the whole dark token
  block is overridden inside `@media print`.
- The shell is sized to content rather than the viewport (`html, body, #root,
  .app, .main`), or an empty grid reserves a whole page before anything is
  read. That was the bug that made a printed drawer start on page 2.
- An overlay open at print time **becomes** the document:
  `body:has(.scrim) .content { display: none }`, and the scrim and drawer go
  static. Printing the record you are looking at is what you meant.
- The topbar survives, stripped, because that is where the synthetic-data
  marker lives. A printed page outlives the tab it came from, and a sheet of
  invented EINs with nothing on it to say so is the one artefact here that
  could mislead somebody.
- `break-inside: avoid` on the small things only — a card holding a long
  register flows, because forcing forty items onto one page only produces a
  blank one before it. `thead` repeats. External link URLs print after the
  link. The narrow-viewport grid collapse is undone: small tiles sit side by
  side on A4.
- Verified by rendering `/compliance`, `/payments`, `/fund` and an open
  drawer to PDF **from dark mode**.

### Inbound rules, and findings that link somewhere
Three rules in the engine (now 40), all of them about silence.

- `APPLICATION_STALE` and `OUTREACH_DRAFT_HELD` are aggregated — one visit to
  one queue. `DECISION_NOT_COMMUNICATED` is a **blocker, per application**:
  decided, recorded, and the applicant never told. On our side it looks
  finished; on theirs nothing has happened since the acknowledgement.
- Seeded `APP-2026-0011` (Fernwood Reentry Project) for it: declined 36 days
  ago with the letter written and never approved. Nothing on the inbound
  screen is red about it.
- `FindingRow` now resolves targets for `application`, `inbound`,
  `employee_gift` / `employee_giving` and `public_benefit`. `/inbound` takes
  `?app=<id>&round=all` and opens that drawer, with the round widened so a
  decided application is actually in the list.
- Fixed: the drawer offered *Missing — Draft the ask* on a declined
  application. Writing to an organisation we turned down five weeks ago to ask
  for its website is the email this screen exists to prevent.

### Employee giving — `/giving`
What staff give themselves, and what the company matches. Two tabs on one
screen: *My giving* for anyone, *The programme* for whoever runs it.

- `server/lib/giving.js` — the policy (`giving_policy`, one row) and
  `assessMatch()`, which returns `{eligible, amount, basis, reasons[]}`. Every
  refusal names the rule, explains it, and where there is one gives the thing
  to do instead. The volunteer-hours branch returns early: no receipt test, no
  deductible, hours capped rather than dollars.
- Refusal codes: `DAF_CONTRIBUTION`, `POLITICAL`, `INDIVIDUAL_OR_CROWDFUND`,
  `SECTARIAN`, `TUITION`, `DUES`, `STATUS_UNKNOWN`, `NO_RECEIPT`,
  `BELOW_MINIMUM`, `OUR_DILIGENCE_FAILED`; notes for `FOREIGN`,
  `BENEFIT_UNSTATED`, `HOURS_CAP`, `CAP_PARTIAL`, `CAP_REACHED`.
- `OUR_DILIGENCE_FAILED` reads the `diligence_checks` table: a match to an
  organisation our own screening failed is refused on the company's account,
  and the wording says the employee did nothing wrong. The approve route has
  **no fallback assessment** — if the year view cannot assess the gift it
  refuses, because the weaker test is the one that must never pay.
- `server/routes/giving.js` — `/giving/me`, `/giving/programme`, log a gift,
  payroll pledges, approve (amount comes from the policy, never from the
  request body), decline (reason required), and `/giving/pay`, which **upserts
  one** `public_benefit_entries` row keyed on `source = 'employee_giving'` so a
  second run cannot double-count.
- Three tables: `giving_policy`, `employee_gifts`, `payroll_pledges`.
- `src/pages/Giving.tsx` and the `.gift-*` / `.reason` / `.pledge` / `.sugg` /
  `.refusal` styles.
- Four new rules (engine now 37): `GIVING_MATCH_WAITING` and
  `GIVING_APPROVED_UNPAID` are deliberately **one finding each**, not one per
  gift — a queue is one visit and eight unpaid matches are one payment run.
  `GIVING_ORG_FAILED_DILIGENCE` stays per gift, because each needs its own
  written refusal. `GIVING_UNRECONCILED` compares matches paid against the
  figure the annual report reads.
- Sixteen seeded gifts across seven staff, each exercising a branch, including
  a $750 gala ticket against $180 of dinner (matches at $570) and a gift to
  Ridgeline Mutual Aid Collective, whose Pub. 78 check failed — everything
  about that gift is in order and it still cannot be matched.
- Verified in the browser in both themes: logged a gift, approved one (waiting
  11 → 10), declined one (the button stays disabled until a reason is typed,
  10 → 9), ran the payment ($19,340 across 8 matches) and confirmed a second
  run is refused and the public benefit entry is written once. No console
  errors. Compliance 50 → 53 findings (blocker 15 → 16).

### Inbound intake — `/apply` (public) and `/inbound` (internal)
Public application form, scoring, rounds, and outreach drafted for approval.

- `server/lib/intake.js` — eligibility gates (stop / route / flag), scoring out
  of 100 on three dimensions (lands in a programme 30, fits what is left 25,
  arrived complete 45), the round ladder, and the five letter templates.
  Eligibility is a gate, never points.
- `server/routes/intake.js` — the public POST (the only thing it can create is
  an application) and the internal queue, round moves, drafts, approval and
  conversion to a grant.
- Three new tables: `applications`, `application_events`, `outreach_drafts`.
  A draft is **not** a row in `communications`; only approving it writes there.
- `src/pages/Apply.tsx` (eligibility asked and answered first),
  `src/pages/Inbound.tsx` (queue + drawer), `.apply-*` / `.score-*` / `.gate` /
  `.draft` styles.
- Ten seeded applications, each exercising a different branch: ineligible
  company, individual, fiscally sponsored with no sponsor named, foreign
  charity needing ED/ER, arrived-without-documents, over-budget ask,
  concentration risk, one sitting untouched for 25 days, one declined with the
  letter already approved.
- Verified end to end in the browser: submitted through the public form,
  scored 100, advanced twice, the letter drafted and approved, then converted
  to `GR-2026-0020` with the organisation created from the applicant's own
  account and a note saying so.

### The public page — `/fund`
*Anthropic* **Philanthropic Fund**: the external front door. Current Public
Benefit Report, key recipients, where the money went by programme and place,
headline figures, giving beyond grants.

- `server/routes/publicsite.js` — the only endpoint that applies the consent
  test. Aggregates cover every counted grant; names and reported results appear
  only where `publicity_consent = 'granted'` and `public_report_ok = 1`. It
  reads no diligence, payment, approval or correspondence table.
- `src/pages/Fund.tsx`, `.pub-*` styles in `styles.css`.
- Routed above the app shell in `App.tsx`, so a visitor never triggers the
  internal queries.
- Seed now holds two FY2026 grants that may not be named: one consent pending
  (raises `PUBLICITY_CONSENT_PENDING`), one withheld (raises nothing, because
  it is a decision). Findings moved 49 → 50; blockers unchanged at 15.
- Demonstration marker above the masthead and in the footer, including that it
  is not affiliated with, endorsed by, or operated by Anthropic.

## Next

1. **Employee giving dashboard.** What staff can give to, the matching-gift
   policy and remaining match budget, payroll giving, volunteering hours, and
   their own history. Matched amounts roll into the public benefit totals the
   way `public_benefit_entries` already do (`matching_gifts` category exists).
2. Backlog: both-theme passes on each new screen, print styles, rules coverage
   for the new tables, screenshots, README and DOMAIN updates.

## Conventions worth not rediscovering

- `node:sqlite` via `server/db.js` (`all` / `one` / `run` / `insert` / `update`).
- Restart the API with `fuser -k 5174/tcp` — `pkill -f "node server/index.js"`
  does not match.
- Reseed: `rm -f data/grants.db*; node --no-warnings server/seed.js --force`.
- `GMS_TODAY` pins today; the demo is built around 2026-12-17.
- Charts: reuse `RankedBars` / `StageBars` etc. rather than new colour choices.
- Every mutating route writes to the activity log with a before/after diff.
