# Running note

Where the build has got to, so a session picking this up cold knows what is
done and what is next. Newest first.

## Done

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

1. **Inbound grant intake.** Public application form and landing page; an
   inbound queue in the internal tool; scoring on fit, eligibility, amount
   against budget, and completeness; rounds; outreach drafted — never sent —
   when an application advances, queued for a person to approve. Reuse the
   agent proposal/approval machinery rather than building a second one.
2. **Employee giving dashboard.** What staff can give to, the matching-gift
   policy and remaining match budget, payroll giving, volunteering hours, and
   their own history. Matched amounts roll into the public benefit totals the
   way `public_benefit_entries` already do (`matching_gifts` category exists).
3. Backlog: both-theme passes on each new screen, print styles, rules coverage
   for the new tables, screenshots, README and DOMAIN updates.

## Conventions worth not rediscovering

- `node:sqlite` via `server/db.js` (`all` / `one` / `run` / `insert` / `update`).
- Restart the API with `fuser -k 5174/tcp` — `pkill -f "node server/index.js"`
  does not match.
- Reseed: `rm -f data/grants.db*; node --no-warnings server/seed.js --force`.
- `GMS_TODAY` pins today; the demo is built around 2026-12-17.
- Charts: reuse `RankedBars` / `StageBars` etc. rather than new colour choices.
- Every mutating route writes to the activity log with a before/after diff.
