import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '../lib/api';
import { country, date, dateTime, pct, titleCase, usd } from '../lib/format';
import type { Communication, DiligenceCheck, Finding, Grant, GrantDoc, Organization } from '../lib/types';
import { Badge, Btn, Card, Callout, Defn, Empty, KV, KVRow, Loading, StagePill, StatusBadge } from '../components/ui';
import { FindingList } from '../components/FindingRow';

interface OrgDetail {
  organization: Organization;
  contacts: { id: number; name: string; title: string; email: string; phone: string; is_primary: number }[];
  grants: Grant[];
  checks: DiligenceCheck[];
  documents: GrantDoc[];
  communications: Communication[];
  requiredChecks: string[];
  sponsor: Organization | null;
  findings: Finding[];
}

const CHECK_LABELS: Record<string, string> = {
  irs_pub78: 'IRS Pub. 78 / BMF verification',
  irs_auto_revocation: 'Auto-Revocation List screen',
  ofac_sdn: 'OFAC / sanctions screen',
  equivalency_determination: 'Equivalency determination',
  financial_review: 'Financial health review',
  fiscal_sponsorship: 'Fiscal sponsorship verification',
  banking_verification: 'Banking verification (callback)',
  w9: 'Form W-9',
  w8ben_e: 'Form W-8BEN-E',
  anti_terrorism_cert: 'Anti-terrorism certification',
  grant_history: 'Prior grant history',
};

export default function GranteeDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const { data, loading } = useQuery<OrgDetail>(`/organizations/${id}`);
  const today = new Date().toISOString().slice(0, 10);

  if (loading && !data) return <Loading rows={6} />;
  if (!data) return <Empty title="Grantee not found" />;

  const o = data.organization;
  const committed = data.grants.filter((g) => !['declined', 'withdrawn'].includes(g.stage)).reduce((s, g) => s + g.usd_amount, 0);
  const open = data.findings.filter((f) => !f.waived);

  const latest = (type: string) =>
    data.checks.filter((c) => c.check_type === type).sort((a, b) => String(b.performed_at).localeCompare(String(a.performed_at)))[0];

  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="breadcrumb">
        <Link to="/grantees">Grantees</Link> <span>/</span> <span>{o.legal_name}</span>
      </div>

      <div className="page-head">
        <div className="page-head-text">
          <h1 className="page-title">{o.legal_name}</h1>
          <p className="page-sub">{o.mission}</p>
          <div className="row row-wrap" style={{ marginTop: 8, gap: 6 }}>
            <Badge tone={o.org_type === 'public_charity' ? 'good' : o.org_type === 'unincorporated_association' ? 'crit' : 'plain'}>
              {titleCase(o.org_type)}
            </Badge>
            {o.foundation_status && <Badge tone="plain">{o.foundation_status}</Badge>}
            {o.country !== 'US' && <Badge tone="info">{country(o.country)}</Badge>}
            {!!o.is_fiscal_sponsor && <Badge tone="plain">Fiscal sponsor</Badge>}
            {!!o.is_daf_sponsor && <Badge tone="plain">DAF sponsoring organisation</Badge>}
            <Badge tone={o.risk_tier === 'elevated' ? 'warn' : 'plain'}>{titleCase(o.risk_tier)} risk</Badge>
          </div>
        </div>
      </div>

      {open.some((f) => f.severity === 'blocker') && (
        <Callout tone="crit">
          <strong>Diligence is not complete.</strong> Payments to this grantee are held until the items below are
          resolved or the risk is accepted in writing.
        </Callout>
      )}

      <div className="grid grid-main">
        <div className="stack">
          <Card title="Diligence file" sub={`${data.requiredChecks.length} checks required given this grantee's open grants`}>
            <div className="checklist">
              {data.requiredChecks.map((t) => {
                const c = latest(t);
                const expired = c?.expires_at ? c.expires_at < today : false;
                const cls = !c || c.status === 'pending' ? '' : c.status === 'failed' ? 'fail' : expired ? 'stale' : 'pass';
                const mark = !c || c.status === 'pending' ? '–' : c.status === 'failed' ? '✕' : expired ? '!' : '✓';
                return (
                  <div className="check-row" key={t}>
                    <span className={`check-icon ${cls}`}>{mark}</span>
                    <div className="check-main">
                      <div className="check-name">{CHECK_LABELS[t] ?? titleCase(t)}</div>
                      <div className="check-meta">
                        {c
                          ? `${expired ? 'Expired' : titleCase(c.status)} · ${c.performed_at ? date(c.performed_at) : '—'}${c.performed_by ? ` · ${c.performed_by}` : ''}${c.expires_at ? ` · expires ${date(c.expires_at)}` : ''}`
                          : 'Never run'}
                      </div>
                      {c?.result_summary && <div className="check-meta" style={{ marginTop: 3, color: 'var(--ink-2)' }}>{c.result_summary}</div>}
                    </div>
                  </div>
                );
              })}
            </div>
            {data.checks.some((c) => !data.requiredChecks.includes(c.check_type)) && (
              <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--border)' }}>
                <div className="defn-label" style={{ marginBottom: 7 }}>Also on file</div>
                <div className="row row-wrap" style={{ gap: 6 }}>
                  {[...new Set(data.checks.map((c) => c.check_type))]
                    .filter((t) => !data.requiredChecks.includes(t))
                    .map((t) => (
                      <span className="chip" key={t}>{CHECK_LABELS[t] ?? titleCase(t)}</span>
                    ))}
                </div>
              </div>
            )}
          </Card>

          <Card title="Grant history" sub={`${data.grants.length} grants · ${usd(committed)} committed`} flush>
            {data.grants.length ? (
              <div className="table-wrap">
                <table className="t">
                  <thead><tr><th>Grant</th><th>Programme</th><th>Stage</th><th className="num">Amount</th><th>Period</th></tr></thead>
                  <tbody>
                    {data.grants.map((g) => (
                      <tr key={g.id} className="clickable" onClick={() => nav(`/grants/${g.id}`)}>
                        <td>
                          <div className="t-primary">{g.title}</div>
                          <div className="t-sub">{g.grant_number} · FY{g.fiscal_year}</div>
                        </td>
                        <td className="t-sub">{g.program_area}</td>
                        <td><StagePill stage={g.stage} /></td>
                        <td className="num">{usd(g.usd_amount)}</td>
                        <td className="t-sub" style={{ whiteSpace: 'nowrap' }}>
                          {g.period_start ? `${date(g.period_start)} – ${date(g.period_end)}` : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty title="No grants yet" />
            )}
          </Card>

          {open.length > 0 && (
            <Card title="Findings" sub="Everything the rules engine raises against this grantee" flush>
              <FindingList findings={data.findings} />
            </Card>
          )}
        </div>

        <div className="stack">
          <Card title="Record">
            <KV>
              {o.ein && <KVRow k="EIN"><span className="t-mono">{o.ein}</span></KVRow>}
              {o.registration_id && <KVRow k="Registration"><span className="t-mono">{o.registration_id}</span></KVRow>}
              <KVRow k="Location">{[o.address, o.city, o.state, o.postal_code].filter(Boolean).join(', ') || o.city || '—'}{o.country !== 'US' ? `, ${country(o.country)}` : ''}</KVRow>
              {o.website && <KVRow k="Website"><span style={{ color: 'var(--ink-2)' }}>{o.website}</span></KVRow>}
              <KVRow k="Payment method">{titleCase(o.payment_method)}</KVRow>
              {data.sponsor && <KVRow k="Fiscal sponsor"><Link to={`/grantees/${data.sponsor.id}`}>{data.sponsor.legal_name}</Link></KVRow>}
            </KV>
          </Card>

          {data.contacts.length > 0 && (
            <Card title="Contacts">
              <div className="stack" style={{ gap: 11 }}>
                {data.contacts.map((c) => (
                  <div key={c.id}>
                    <div style={{ fontWeight: 600, fontSize: 12.5 }}>
                      {c.name} {!!c.is_primary && <Badge tone="plain">Primary</Badge>}
                    </div>
                    <div className="t-sub">{c.title}</div>
                    <div className="t-sub"><a href={`mailto:${c.email}`}>{c.email}</a> · {c.phone}</div>
                  </div>
                ))}
              </div>
            </Card>
          )}

          <Card title="Financial health" sub={o.fh_fiscal_year ? `FY${o.fh_fiscal_year}` : 'Not reviewed'}>
            {o.fh_fiscal_year ? (
              <>
                <div className="grid grid-2" style={{ gap: 10 }}>
                  <Defn label="Revenue">{usd(o.fh_total_revenue)}</Defn>
                  <Defn label="Expenses">{usd(o.fh_total_expenses)}</Defn>
                  <Defn label="Net assets">{usd(o.fh_net_assets)}</Defn>
                  <Defn label="Reserve">{o.fh_months_reserve ?? '—'} months</Defn>
                  <Defn label="Programme ratio">{o.fh_program_ratio ? pct(o.fh_program_ratio) : '—'}</Defn>
                  <Defn label="Audit">{titleCase(o.fh_audit_opinion)}</Defn>
                </div>
                {(o.fh_total_expenses ?? 0) > (o.fh_total_revenue ?? 0) && (
                  <div style={{ marginTop: 12 }}>
                    <Callout tone="warn">
                      Expenses exceeded revenue in FY{o.fh_fiscal_year}. Not disqualifying on its own — a deficit
                      year is normal when a large restricted grant was recognised earlier — but worth a question.
                    </Callout>
                  </div>
                )}
              </>
            ) : (
              <Empty title="No financial review on file" />
            )}
          </Card>

          <Card title="Documents" flush>
            {data.documents.length ? (
              <div className="table-wrap">
                <table className="t">
                  <thead><tr><th>Document</th><th>Filed</th></tr></thead>
                  <tbody>
                    {data.documents.map((d) => (
                      <tr key={d.id}>
                        <td>
                          <div className="t-primary">{d.title}</div>
                          <div className="t-sub">{titleCase(d.doc_type)}</div>
                        </td>
                        <td className="t-sub" style={{ whiteSpace: 'nowrap' }}>{date(d.uploaded_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty title="No documents" />
            )}
          </Card>

          {data.communications.length > 0 && (
            <Card title="Correspondence" flush>
              <div style={{ padding: '12px 14px' }}>
                <div className="timeline">
                  {data.communications.slice(0, 8).map((c) => (
                    <div key={c.id} className="tl-item">
                      <div>{c.subject}</div>
                      <div className="tl-time">{titleCase(c.direction)} {c.channel} · {dateTime(c.occurred_at)}</div>
                    </div>
                  ))}
                </div>
              </div>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
