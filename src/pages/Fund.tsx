/* --------------------------------------------------------------------------
   The public face of the fund.

   This page sits outside the internal shell — no sidebar, no search, no
   counts — because it is for people who do not work here: grantees deciding
   whether to apply, journalists checking a figure, an employee showing their
   family what the company funds.

   It reads from /api/public/fund, which is the only endpoint that applies the
   consent test. Nothing on this page comes from the internal API, so a field
   that should never be public cannot arrive here by accident.
   -------------------------------------------------------------------------- */

import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '../lib/api';
import { num, place, titleCase, usd, usdShort } from '../lib/format';
import { RankedBars } from '../components/charts';
import { IconDoc, IconGlobe, IconMoon, IconSun } from '../components/icons';
import type { FundPage, FundResult } from '../lib/types';

/* The categories of giving that are not a cheque, in the words a reader
   outside the company would use. */
const GIVING_KIND: Record<string, string> = {
  api_credits: 'Model credits',
  volunteer_hours: 'Employee volunteering',
  pro_bono: 'Pro bono work',
  in_kind: 'In-kind support',
  matching_gifts: 'Matched employee giving',
  discounted_access: 'Discounted access',
};

function Wordmark({ size = 'lg' }: { size?: 'lg' | 'sm' }) {
  return (
    <span className={`wordmark ${size}`}>
      <em>Anthropic</em> <strong>Philanthropic Fund</strong>
    </span>
  );
}

/* A reported measure is not always a magnitude. A percentage wants its sign
   against the number, and a yes/no answered "no" has to read as "No" rather
   than as a zero — the fund does not get to quietly round an unmet target
   down into a blank. */
function resultValue(r: FundResult): { value: string; unit: string | null } {
  const v = r.reported_value ?? 0;
  if (r.unit === 'yes/no') return { value: v >= 1 ? 'Yes' : 'No', unit: null };
  if (r.unit === '%') return { value: `${Math.round(v)}%`, unit: null };
  return { value: num(Math.round(v)), unit: r.unit && r.unit !== 'count' ? r.unit : null };
}

function Figure({ value, label, sub }: { value: string; label: string; sub?: string }) {
  return (
    <div className="fig">
      <div className="fig-value">{value}</div>
      <div className="fig-label">{label}</div>
      {sub && <div className="fig-sub">{sub}</div>}
    </div>
  );
}

export default function Fund() {
  const [fy, setFy] = useState<number | null>(null);
  const { data, error } = useQuery<FundPage>(`/public/fund${fy ? `?fy=${fy}` : ''}`);

  const [theme, setTheme] = useState(document.documentElement.dataset.theme ?? 'light');
  const flip = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    localStorage.setItem('gms-theme', next);
    setTheme(next);
  };

  if (error) return <div className="pub"><div className="pub-inner">Could not load the fund.</div></div>;
  if (!data) return <div className="pub"><div className="pub-inner" /></div>;

  const h = data.headline;
  const year = data.fiscalYear;

  /* Results read better grouped by the programme they came from, and a reader
     has no use for twenty of them at once. */
  const byProgram = new Map<string, FundPage['results']>();
  for (const r of data.results) {
    if (!byProgram.has(r.program_area)) byProgram.set(r.program_area, []);
    byProgram.get(r.program_area)!.push(r);
  }

  return (
    <div className="pub">
      {/* The marker goes first, above the masthead, where it cannot be scrolled
          past or mistaken for a footnote. This is a demonstration, and every
          organisation, figure and result below is invented. */}
      <div className="pub-demo" role="note">
        <IconDoc size={13} />
        <strong>Synthetic demo data.</strong>
        <span>
          This is a portfolio demonstration of a grants management system, not a real
          programme. Every organisation, EIN, figure and reported result below is invented.
        </span>
      </div>

      <header className="pub-head">
        <div className="pub-inner pub-head-row">
          <Wordmark />
          <div className="pub-head-right">
            <label className="pub-year">
              <span>Reporting year</span>
              <select
                className="ctl"
                value={year}
                onChange={(e) => setFy(Number(e.target.value))}
                aria-label="Reporting year"
              >
                {data.availableYears.map((y) => (
                  <option key={y} value={y}>FY{y}</option>
                ))}
              </select>
            </label>
            <button className="x-btn" onClick={flip} aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}>
              {theme === 'dark' ? <IconSun size={15} /> : <IconMoon size={15} />}
            </button>
          </div>
        </div>
      </header>

      {/* ------------------------------------------------------------ hero */}
      <section className="pub-hero">
        <div className="pub-inner">
          <h1>
            What we funded in <span className="nowrap">FY{year}</span>
          </h1>
          <p className="pub-lede">
            The fund supports the communities where we work and the places people feel the
            effects of AI most directly. Grants are made to charitable organisations, and the
            figures here are reported as they stand in the grants record — committed,
            disbursed, and what grantees have told us came of it.
          </p>

          <div className="pub-figs">
            <Figure
              value={usdShort(h.committed)}
              label="Committed in grants"
              sub={`${num(h.grantCount)} grants to ${num(h.granteeCount)} organisations`}
            />
            <Figure
              value={usdShort(h.paid)}
              label="Paid out so far"
              sub={h.committed > 0 ? `${Math.round((h.paid / h.committed) * 100)}% of what was committed` : undefined}
            />
            <Figure
              value={usdShort(h.nonGrantValue)}
              label="Given beyond grants"
              sub="Credits, volunteering, pro bono, matched giving"
            />
            <Figure
              value={num(h.placeCount)}
              label="Places funded"
              sub={`Across ${num(h.programCount)} programmes`}
            />
          </div>
        </div>
      </section>

      {/* -------------------------------------------------- current report */}
      <section className="pub-section pub-report">
        <div className="pub-inner pub-report-row">
          <div className="pub-report-main">
            <div className="pub-eyebrow">The current report</div>
            <h2>FY{year} Public Benefit Report</h2>
            <p>
              Our annual account of what the company gave and what it achieved: every grant
              by programme and place, the results grantees reported against the measures they
              agreed to, and the giving that never appears as a cheque — model credits,
              volunteering, pro bono work and matched employee donations.
            </p>
            <dl className="pub-report-facts">
              <div>
                <dt>Total public benefit</dt>
                <dd>{usd(h.combined, { maximumFractionDigits: 0 })}</dd>
              </div>
              <div>
                <dt>Reported results</dt>
                <dd>{num(data.results.length)} measures from grantee reports</dd>
              </div>
              <div>
                <dt>Organisations named</dt>
                <dd>{num(data.recipients.length)} with consent to be listed</dd>
              </div>
            </dl>
            <Link className="pub-btn" to="/public-benefit">
              <IconGlobe size={14} />
              Read the full report
            </Link>
          </div>

          <aside className="pub-results">
            <h3>What grantees reported</h3>
            {[...byProgram.entries()].slice(0, 3).map(([program, rows]) => (
              <div className="pub-result-group" key={program}>
                <div className="pub-result-program">{program}</div>
                {rows.slice(0, 3).map((r, i) => {
                  const rv = resultValue(r);
                  return (
                    <div className="pub-result" key={`${r.grant_id}-${r.name}-${i}`}>
                      <span className="pub-result-value">
                        {rv.value}
                        {rv.unit && <span className="pub-result-unit"> {rv.unit}</span>}
                      </span>
                      <span className="pub-result-name">
                        {r.name} <span className="pub-result-org">— {r.org_name}</span>
                      </span>
                    </div>
                  );
                })}
              </div>
            ))}
            {data.results.length === 0 && (
              <p className="pub-muted">No results have been reported for this year yet.</p>
            )}
          </aside>
        </div>
      </section>

      {/* --------------------------------------------------- where it went */}
      <section className="pub-section">
        <div className="pub-inner">
          <h2>Where it went</h2>
          <div className="pub-split">
            <div>
              <h3>By programme</h3>
              <RankedBars data={data.byProgram} />
            </div>
            <div>
              <h3>By place</h3>
              <RankedBars data={data.byPlace.slice(0, 8)} />
              {data.byPlace.length > 8 && (
                <p className="pub-muted">
                  And {data.byPlace.length - 8} more {data.byPlace.length - 8 === 1 ? 'place' : 'places'}.
                </p>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* -------------------------------------------------- key recipients */}
      <section className="pub-section">
        <div className="pub-inner">
          <h2>Key recipients</h2>
          <p className="pub-section-sub">
            Listed largest first.{' '}
            {data.withheldCount > 0 && (
              <>
                {data.withheldCount} further {data.withheldCount === 1 ? 'grant is' : 'grants are'} included in
                the totals above but not named here, because that grantee has not agreed to be
                listed publicly. The money is reported; the name is theirs to give.
              </>
            )}
          </p>

          <div className="pub-grid">
            {data.recipients.map((g) => (
              <article className="pub-card" key={g.id}>
                <div className="pub-card-top">
                  <h3>{g.org_name}</h3>
                  <span className="pub-amount">{usdShort(g.usd_amount)}</span>
                </div>
                <div className="pub-card-meta">
                  {g.program_area} · {place(g.country, g.city, g.state)}
                  {g.is_multi_year ? ' · multi-year' : ''}
                </div>
                <p className="pub-card-purpose">{g.purpose_statement ?? g.title}</p>
                <div className="pub-card-foot">
                  <span>{titleCase(g.grant_type.replace(/_/g, ' '))}</span>
                  {g.website && (
                    <span className="pub-card-site" title="Example domain — this is demonstration data">
                      {g.website}
                    </span>
                  )}
                </div>
              </article>
            ))}
          </div>
          {data.recipients.length === 0 && (
            <p className="pub-muted">
              No grantee for FY{year} has agreed to be named publicly, so none is listed here.
            </p>
          )}
        </div>
      </section>

      {/* --------------------------------------------------- beyond grants */}
      {data.nonGrant.length > 0 && (
        <section className="pub-section">
          <div className="pub-inner">
            <h2>Beyond grants</h2>
            <p className="pub-section-sub">
              Giving that never appears as a cheque, valued at cost or fair market value and
              counted toward the same annual total.
            </p>
            <div className="pub-kinds">
              {data.nonGrant.map((k) => (
                <div className="pub-kind" key={k.category}>
                  <div className="pub-kind-value">{usdShort(k.value)}</div>
                  <div className="pub-kind-label">{GIVING_KIND[k.category] ?? titleCase(k.category.replace(/_/g, ' '))}</div>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* ------------------------------------------------------------ foot */}
      <footer className="pub-foot">
        <div className="pub-inner">
          <div className="pub-foot-row">
            <Wordmark size="sm" />
            <Link className="pub-foot-link" to="/">Grants team sign-in</Link>
          </div>
          <p className="pub-foot-demo">
            <strong>Synthetic demo data.</strong> This page is part of a portfolio
            demonstration of a grants management system. It is not affiliated with, endorsed
            by, or operated by Anthropic, and no organisation, EIN, amount or reported result
            on it is real. Figures come from a seeded demonstration database.
          </p>
          <p className="pub-foot-note">
            Amounts are stated in US dollars at the rate recorded when each grant was
            committed. Grantees are named only where they have agreed to be.
          </p>
        </div>
      </footer>
    </div>
  );
}
