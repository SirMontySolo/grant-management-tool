# Running note

Where the build has got to, so a session picking this up cold knows what is
done and what is next. Newest first.

## Done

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
