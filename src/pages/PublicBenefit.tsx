import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '../lib/api';
import { num, pct, place, titleCase, usd, usdShort } from '../lib/format';
import type { GivingProgramme, Grant, Metric } from '../lib/types';
import { Badge, Btn, Callout, Card, Empty, Loading, Segmented, Stat } from '../components/ui';
import { RankedBars } from '../components/charts';
import { IconDownload, IconGlobe } from '../components/icons';

interface PBData {
  fiscalYear: number;
  availableYears: number[];
  totals: { grantTotal: number; nonGrantTotal: number; combined: number; granteeCount: number; grantCount: number; countries: number; paid: number };
  byProgram: { name: string; value: number }[];
  byGeography: { name: string; value: number }[];
  grants: (Grant & { paid: number; publishable: boolean; consentIssue: boolean })[];
  metrics: Metric[];
  nonGrant: { id: number; category: string; description: string; owning_team: string; quantity: number; unit: string; usd_value: number; verified: number; org_name: string | null }[];
  consentOutstanding: number;
}

export default function PublicBenefit() {
  const thisYear = new Date().getUTCFullYear();
  const [fy, setFy] = useState(thisYear);
  const { data, loading } = useQuery<PBData>(`/public-benefit?fy=${fy}`);
  const [tab, setTab] = useState<'narrative' | 'grants' | 'beyond'>('narrative');
  const { data: giving } = useQuery<GivingProgramme>(`/giving/programme?fy=${fy}`);

  if (loading && !data) return <Loading rows={6} />;
  if (!data) return <Empty title="Could not load the data" />;

  const t = data.totals;
  const unverified = data.nonGrant.filter((e) => !e.verified);

  /* Matched employee giving only reaches these figures once it is paid, which
     is the right rule — the report says what went out, not what was agreed —
     but it means the one moment somebody compiles the report is the one moment
     they need telling that an approved pile is sitting outside it. */
  const owed = giving?.totals.unpaid ?? 0;

  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="page-head">
        <div className="page-head-text">
          <h1 className="page-title">Public benefit</h1>
          <p className="page-sub">
            The source data for the annual Public Benefit Report — grants plus everything else the company gives
            that is not a cheque. Pull it from here rather than rebuilding it in a spreadsheet each year.
          </p>
        </div>
        <div className="page-actions">
          <select className="ctl" value={fy} onChange={(e) => setFy(Number(e.target.value))} aria-label="Fiscal year">
            {data.availableYears.map((y) => <option key={y} value={y}>FY{y}</option>)}
          </select>
          <Btn onClick={() => window.open('/fund', '_blank', 'noopener')}>
            <IconGlobe size={14} /> View the public page
          </Btn>
          <Btn onClick={() => window.print()}><IconDownload size={14} /> Print / PDF</Btn>
        </div>
      </div>

      <div className="grid grid-5">
        <Stat label="Total public benefit" value={usdShort(t.combined)} note={`FY${data.fiscalYear}`} />
        <Stat label="Grants" value={usdShort(t.grantTotal)} note={`${t.grantCount} grants to ${t.granteeCount} organisations`} />
        <Stat label="Beyond grants" value={usdShort(t.nonGrantTotal)} note="Credits, volunteering, pro bono, matching" />
        <Stat label="Countries" value={t.countries} note="Where funded work takes place" />
        <Stat
          label="Consent outstanding"
          value={data.consentOutstanding}
          tone={data.consentOutstanding ? 'warn' : undefined}
          note="Grantees not yet confirmed as nameable"
        />
      </div>

      {(data.consentOutstanding > 0 || unverified.length > 0 || owed > 0) && (
        <Callout tone="warn">
          <strong>Before this goes to print:</strong>{' '}
          {data.consentOutstanding > 0 && `${data.consentOutstanding} grantee${data.consentOutstanding === 1 ? ' has' : 's have'} not confirmed whether they may be named. `}
          {unverified.length > 0 && `${unverified.length} non-grant entr${unverified.length === 1 ? 'y has' : 'ies have'} not been verified with the owning team. `}
          {owed > 0 && (
            <>
              {usd(owed, { maximumFractionDigits: 0 })} of matched employee giving is approved and
              unpaid, so it is not in these figures yet —{' '}
              <Link className="linkish" to="/giving">pay it</Link> and it will be.
            </>
          )}
        </Callout>
      )}

      <div className="filters">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: 'narrative', label: 'Summary' },
            { value: 'grants', label: `Grants (${data.grants.length})` },
            { value: 'beyond', label: `Beyond grants (${data.nonGrant.length})` },
          ]}
        />
      </div>

      {tab === 'narrative' && (
        <>
          <div className="grid grid-2">
            <Card title="Giving by programme" sub={`${usd(t.grantTotal)} across ${data.byProgram.length} areas`}>
              <RankedBars data={data.byProgram.map((p) => ({ ...p, sub: 'Committed' }))} />
            </Card>
            <Card title="Giving by geography" sub="US grants by state; others by country">
              <RankedBars data={data.byGeography.slice(0, 8).map((p) => ({ ...p, sub: 'Committed' }))} color="var(--b350)" />
            </Card>
          </div>

          <Card title="What the money did" sub="Reported results, straight from accepted grantee reports" flush>
            {data.metrics.length ? (
              <div className="table-wrap">
                <table className="t">
                  <thead>
                    <tr><th>Programme</th><th>Grantee</th><th>Measure</th><th>Period</th><th className="num">Target</th><th className="num">Reported</th><th className="num">Against target</th></tr>
                  </thead>
                  <tbody>
                    {data.metrics.map((m) => {
                      const r = m.target_value ? (m.reported_value ?? 0) / m.target_value : null;
                      return (
                        <tr key={m.id}>
                          <td className="t-sub">{m.program_area}</td>
                          <td className="t-primary">{m.org_name}</td>
                          <td>{m.name}{m.unit ? <span className="t-sub"> ({m.unit})</span> : null}</td>
                          <td className="t-sub">{m.period_label ?? '—'}</td>
                          <td className="num">{num(m.target_value)}</td>
                          <td className="num t-primary">{num(m.reported_value)}</td>
                          <td className="num">
                            {r != null ? <Badge tone={r >= 1 ? 'good' : r >= 0.75 ? 'neutral' : 'warn'}>{pct(r)}</Badge> : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty title="No reported results yet for this year" />
            )}
          </Card>

          <Card title="Draft narrative" sub="A starting point for the report copy — figures update with the data">
            <div className="prose">
              <p>
                In FY{data.fiscalYear}, Anthropic committed <strong>{usd(t.grantTotal)}</strong> across{' '}
                <strong>{t.grantCount} grants</strong> to <strong>{t.granteeCount} organisations</strong> working in{' '}
                <strong>{t.countries} {t.countries === 1 ? 'country' : 'countries'}</strong>, of which{' '}
                <strong>{usd(t.paid)}</strong> was disbursed during the year.
              </p>
              <p>
                The largest programme was <strong>{data.byProgram[0]?.name}</strong> at{' '}
                <strong>{usd(data.byProgram[0]?.value)}</strong> ({pct((data.byProgram[0]?.value ?? 0) / (t.grantTotal || 1))} of
                giving), followed by <strong>{data.byProgram[1]?.name}</strong> at{' '}
                <strong>{usd(data.byProgram[1]?.value)}</strong>.
              </p>
              <p>
                Beyond grantmaking, the company contributed a further <strong>{usd(t.nonGrantTotal)}</strong> in
                model credits, employee volunteering, pro bono work, matched employee giving and discounted access —
                bringing total public benefit to <strong>{usd(t.combined)}</strong>.
              </p>
            </div>
          </Card>
        </>
      )}

      {tab === 'grants' && (
        <Card
          title={`FY${data.fiscalYear} grants`}
          sub={`${data.grants.filter((g) => g.publishable).length} of ${data.grants.length} may be named publicly`}
          flush
        >
          <div className="table-wrap">
            <table className="t">
              <thead>
                <tr><th>Grantee</th><th>Grant</th><th>Programme</th><th>Location</th><th className="num">Committed</th><th className="num">Paid</th><th>Name publicly</th></tr>
              </thead>
              <tbody>
                {data.grants.map((g) => (
                  <tr key={g.id} className={g.consentIssue ? 'flagged-warn' : ''}>
                    <td className="t-primary">{g.org_name}</td>
                    <td>
                      <div>{g.title}</div>
                      <div className="t-sub"><Link to={`/grants/${g.id}`}>{g.grant_number}</Link></div>
                    </td>
                    <td className="t-sub">{g.program_area}</td>
                    <td className="t-sub">{place(g.country, g.city, g.state)}</td>
                    <td className="num">{usd(g.usd_amount)}</td>
                    <td className="num" style={{ color: 'var(--ink-2)' }}>{usd(g.paid)}</td>
                    <td>
                      <Badge tone={g.publishable ? 'good' : g.publicity_consent === 'withheld' ? 'crit' : 'warn'}>
                        {g.publicity_consent === 'granted' ? 'Consented' : g.publicity_consent === 'withheld' ? 'Withheld' : 'Not asked'}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={4}>{data.grants.length} grants</td>
                  <td className="num">{usd(t.grantTotal)}</td>
                  <td className="num">{usd(t.paid)}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        </Card>
      )}

      {tab === 'beyond' && (
        <Card
          title="Public benefit beyond grants"
          sub="Collected from across the company — the part that otherwise lives in five different spreadsheets"
          flush
        >
          <div className="table-wrap">
            <table className="t">
              <thead>
                <tr><th>Category</th><th>What</th><th>Owning team</th><th className="num">Quantity</th><th className="num">Value</th><th>Verified</th></tr>
              </thead>
              <tbody>
                {data.nonGrant.map((e) => (
                  <tr key={e.id} className={e.verified ? '' : 'flagged-warn'}>
                    <td><Badge tone="plain">{titleCase(e.category)}</Badge></td>
                    <td>
                      <div className="t-primary">{e.description}</div>
                      {e.org_name && <div className="t-sub">{e.org_name}</div>}
                    </td>
                    <td className="t-sub">{e.owning_team}</td>
                    <td className="num">{num(e.quantity)} <span className="t-sub">{e.unit}</span></td>
                    <td className="num">{usd(e.usd_value)}</td>
                    <td>
                      <Badge tone={e.verified ? 'good' : 'warn'}>{e.verified ? 'Verified' : 'Unverified'}</Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={4}>{data.nonGrant.length} entries</td>
                  <td className="num">{usd(t.nonGrantTotal)}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
