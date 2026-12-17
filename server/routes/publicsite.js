/* --------------------------------------------------------------------------
   The public face of the fund.

   This router is deliberately separate from the internal API, because it is a
   consent boundary rather than a convenience. Everything the internal tool
   serves is written for people who are entitled to see the whole file: pending
   diligence, withheld consent, declined applications, officer names. None of
   that may leak onto a page anyone can open, and the safest way to guarantee
   that is to never load it here in the first place.

   So the rule this file keeps is narrow and checkable:

     - Money in aggregate is public. A funder reports what it gave away; a
       total names nobody.
     - A grantee is named only where `publicity_consent = 'granted'` AND
       `public_report_ok = 1`. Pending is not granted. Withheld is not granted.
     - A reported result is quoted only where the grant behind it may be named,
       because a result without its grantee is either meaningless or
       re-identifiable.

   Nothing here accepts a write, and nothing here reads a table that holds
   diligence, payments, approvals or internal correspondence.
   -------------------------------------------------------------------------- */

import { Router } from 'express';
import { all } from '../db.js';
import { placeLabel } from '../lib/places.js';
import { todayISO } from '../lib/dates.js';

export const publicSite = Router();

/* Grants that count toward what the fund gave away this year: everything that
   got past the pipeline, whether or not the grantee may be named. */
const COUNTED = "g.stage NOT IN ('declined','withdrawn','intake','diligence')";

/* The consent test, in one place so it cannot drift between queries. */
const NAMEABLE = "g.publicity_consent = 'granted' AND g.public_report_ok = 1";

publicSite.get('/public/fund', (req, res) => {
  const years = all('SELECT DISTINCT fiscal_year fy FROM grants ORDER BY fy DESC').map((r) => r.fy);
  const asked = Number(req.query.fy);
  /* The reporting year, not the latest year on file. Next year's early
     commitments are real, but a page that opened on them would show a
     two-grant fund. Default to the year being reported on. */
  const current = Number(todayISO().slice(0, 4));
  const fy = years.includes(asked)
    ? asked
    : (years.includes(current) ? current : (years[0] ?? current));

  /* ---------------------------------------------------------- aggregates --
     Computed over every counted grant. No name travels with these. */
  const counted = all(`
    SELECT g.id, g.org_id, g.usd_amount, g.program_area, o.country, o.state
    FROM grants g JOIN organizations o ON o.id = g.org_id
    WHERE g.fiscal_year = ? AND ${COUNTED}`, fy);

  const paid = all(`
    SELECT COALESCE(SUM(p.usd_amount),0) t FROM payments p JOIN grants g ON g.id = p.grant_id
    WHERE g.fiscal_year = ? AND p.status = 'paid' AND ${COUNTED}`, fy)[0]?.t ?? 0;

  const nonGrantRows = all(
    'SELECT category, COALESCE(SUM(usd_value),0) value, COUNT(*) n FROM public_benefit_entries WHERE fiscal_year = ? GROUP BY category ORDER BY value DESC',
    fy);
  const nonGrantTotal = nonGrantRows.reduce((s, r) => s + r.value, 0);

  const byProgram = {};
  const byPlace = {};
  for (const g of counted) {
    byProgram[g.program_area] = (byProgram[g.program_area] || 0) + g.usd_amount;
    const key = placeLabel(g.country, g.state);
    byPlace[key] = (byPlace[key] || 0) + g.usd_amount;
  }
  const committed = counted.reduce((s, g) => s + g.usd_amount, 0);

  /* ------------------------------------------------------------- named ----
     Only here does an organisation's name enter the response. */
  const named = all(`
    SELECT g.id, g.grant_number, g.title, g.program_area, g.grant_type, g.purpose_statement,
           g.usd_amount, g.period_start, g.period_end, g.is_multi_year,
           o.id AS org_id, o.legal_name AS org_name, o.website, o.mission,
           o.country, o.city, o.state
    FROM grants g JOIN organizations o ON o.id = g.org_id
    WHERE g.fiscal_year = ? AND ${COUNTED} AND ${NAMEABLE}
    ORDER BY g.usd_amount DESC`, fy);

  const nameableIds = new Set(named.map((g) => g.id));

  /* Results come from grantee reports that have been accepted. A metric is
     quoted only when its grant may be named. */
  const results = all(`
    SELECT m.name, m.unit, m.target_value, m.reported_value, m.period_label,
           g.id AS grant_id, g.program_area, o.legal_name AS org_name
    FROM metrics m JOIN grants g ON g.id = m.grant_id JOIN organizations o ON o.id = g.org_id
    WHERE g.fiscal_year = ? AND m.reported_value IS NOT NULL AND ${COUNTED} AND ${NAMEABLE}
    ORDER BY g.program_area, m.name`, fy)
    .filter((m) => nameableIds.has(m.grant_id));

  /* How many counted grants are not named here, so the page can say so rather
     than quietly showing a shorter list than the totals imply. */
  const withheldCount = counted.length - named.length;

  res.json({
    fiscalYear: fy,
    availableYears: years,
    headline: {
      committed,
      paid,
      nonGrantValue: nonGrantTotal,
      combined: committed + nonGrantTotal,
      grantCount: counted.length,
      granteeCount: new Set(counted.map((g) => g.org_id)).size,
      placeCount: Object.keys(byPlace).length,
      programCount: Object.keys(byProgram).length,
    },
    byProgram: Object.entries(byProgram)
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value),
    byPlace: Object.entries(byPlace)
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value),
    nonGrant: nonGrantRows,
    recipients: named,
    results,
    withheldCount,
  });
});

export default publicSite;
