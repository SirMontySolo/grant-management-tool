import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '../lib/api';
import { date, dateShort, dateTime, relativeDays, titleCase, usd, usdShort } from '../lib/format';
import type { Activity, Deliverable, Finding, Payment, Task } from '../lib/types';
import { Badge, Btn, Card, Empty, Loading, Stat, StatusBadge } from '../components/ui';
import { FindingList } from '../components/FindingRow';
import { CashColumns, StageBars } from '../components/charts';
import { IconAlert, IconArrowRight, IconCheck, IconClock } from '../components/icons';

interface DashboardData {
  today: string;
  fiscalYear: number;
  headline: {
    allocation: number; committed: number; pipeline: number; paid: number;
    uncommitted: number; outstanding: number;
    activeGrants: number; openGrants: number; grantees: number;
  };
  findings: { blocker: number; warning: number; advisory: number; top: Finding[] };
  stageCounts: { stage: string; n: number; amount: number }[];
  byProgram: { program_area: string; allocation: number; committed: number; paid: number }[];
  upcomingPayments: Payment[];
  reportsDue: Deliverable[];
  cashByMonth: { month: string; paid: number; forecast: number }[];
  tasks: Task[];
  activity: Activity[];
}

const STAGE_ORDER = ['intake', 'diligence', 'approval', 'agreement', 'active', 'closeout'];

export default function Dashboard() {
  const nav = useNavigate();
  const { data, loading } = useQuery<DashboardData>('/dashboard');

  if (loading && !data) return <Loading rows={6} />;
  if (!data) return <Empty title="Could not load the dashboard" />;

  const h = data.headline;
  const daysLeft = Math.round(
    (Date.parse(`${data.fiscalYear}-12-31T00:00:00Z`) - Date.parse(`${data.today}T00:00:00Z`)) / 86400000,
  );

  const stages = STAGE_ORDER.map((s) => {
    const row = data.stageCounts.find((x) => x.stage === s);
    return { stage: s, label: titleCase(s), n: row?.n ?? 0, amount: row?.amount ?? 0 };
  }).filter((s) => s.n > 0);

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="page-head">
        <div className="page-head-text">
          <h1 className="page-title">Today</h1>
          <p className="page-sub">
            {date(data.today)} · FY{data.fiscalYear} closes in {daysLeft} days · {h.openGrants} open grants across{' '}
            {h.grantees} grantees
          </p>
        </div>
        <div className="page-actions">
          <Link to="/payments"><Btn>Payment run</Btn></Link>
          <Link to="/compliance"><Btn variant="primary">Review {data.findings.blocker} blockers</Btn></Link>
        </div>
      </div>

      {/* Headline numbers ------------------------------------------------ */}
      <div className="grid grid-5">
        <Stat
          label={`FY${data.fiscalYear} budget`}
          value={usdShort(h.allocation)}
          note={`${usdShort(h.uncommitted)} uncommitted`}
          meter={h.allocation ? h.committed / h.allocation : 0}
        />
        <Stat
          label="Committed"
          value={usdShort(h.committed)}
          note={`${Math.round((h.committed / (h.allocation || 1)) * 100)}% of budget`}
        />
        <Stat label="Paid out" value={usdShort(h.paid)} note={`${usdShort(h.outstanding)} still to disburse`} />
        <Stat
          label="Blockers"
          value={data.findings.blocker}
          tone={data.findings.blocker ? 'crit' : undefined}
          note={`${data.findings.warning} warnings · ${data.findings.advisory} advisories`}
        />
        <Stat label="In pipeline" value={usdShort(h.pipeline)} note={`${stages.find((s) => s.stage === 'intake')?.n ?? 0} at intake`} />
      </div>

      {/* What needs me -------------------------------------------------- */}
      <div className="grid grid-main">
        <Card
          title="Needs attention"
          sub="Ranked by severity, then by how soon it bites"
          actions={<Link to="/compliance"><Btn size="sm" variant="ghost">All findings <IconArrowRight size={13} /></Btn></Link>}
          flush
        >
          <FindingList findings={data.findings.top} />
        </Card>

        <div className="stack">
          <Card title="My list" sub={`${data.tasks.length} open`} flush>
            {data.tasks.length ? (
              <div style={{ padding: '4px 0' }}>
                {data.tasks.map((t) => {
                  const d = t.due_date
                    ? Math.round((Date.parse(`${t.due_date}T00:00:00Z`) - Date.parse(`${data.today}T00:00:00Z`)) / 86400000)
                    : null;
                  return (
                    <div key={t.id} style={{ display: 'flex', gap: 9, padding: '8px 14px', alignItems: 'flex-start' }}>
                      <span className={`dot ${t.priority === 'high' ? 'crit' : 'neutral'}`} style={{ marginTop: 6 }} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 12.5 }}>{t.title}</div>
                        <div className="t-sub">
                          {t.grant_number && <Link to={`/grants/${t.grant_id}`}>{t.grant_number}</Link>}
                          {t.grant_number && t.due_date ? ' · ' : ''}
                          {t.due_date && <span style={{ color: d !== null && d < 3 ? 'var(--crit-ink)' : undefined }}>due {relativeDays(d!)}</span>}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <Empty title="Clear" />
            )}
          </Card>

          <Card title="Pipeline" sub="Open grants by stage" >
            <StageBars data={stages} onSelect={(s) => nav(`/grants?stage=${s}`)} />
          </Card>
        </div>
      </div>

      {/* Money and reports ---------------------------------------------- */}
      <div className="grid grid-2">
        <Card
          title="Next payments"
          sub="Scheduled within 45 days"
          actions={<Link to="/payments"><Btn size="sm" variant="ghost">Payment run</Btn></Link>}
          flush
        >
          {data.upcomingPayments.length ? (
            <div className="table-wrap">
              <table className="t">
                <thead>
                  <tr>
                    <th>Due</th>
                    <th>Grantee</th>
                    <th className="num">Amount</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {data.upcomingPayments.map((p) => (
                    <tr key={p.id} className="clickable" onClick={() => nav(`/grants/${p.grant_id}`)}>
                      <td style={{ whiteSpace: 'nowrap' }}>{dateShort(p.scheduled_date)}</td>
                      <td>
                        <div className="t-primary">{p.org_name}</div>
                        <div className="t-sub">{p.grant_number}</div>
                      </td>
                      <td className="num">{usd(p.usd_amount)}</td>
                      <td><StatusBadge status={p.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title="Nothing due in the next 45 days" />
          )}
        </Card>

        <Card
          title="Reports due"
          sub="Overdue first"
          actions={<Link to="/reporting"><Btn size="sm" variant="ghost">All reporting</Btn></Link>}
          flush
        >
          {data.reportsDue.length ? (
            <div className="table-wrap">
              <table className="t">
                <thead>
                  <tr>
                    <th>Due</th>
                    <th>Deliverable</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {data.reportsDue.map((d) => {
                    const days = Math.round((Date.parse(`${d.due_date}T00:00:00Z`) - Date.parse(`${data.today}T00:00:00Z`)) / 86400000);
                    const late = days < 0 && !['received', 'under_review', 'accepted'].includes(d.status);
                    return (
                      <tr key={d.id} className={`clickable${late ? ' flagged' : ''}`} onClick={() => nav(`/grants/${d.grant_id}`)}>
                        <td style={{ whiteSpace: 'nowrap', color: late ? 'var(--crit-ink)' : undefined, fontWeight: late ? 600 : undefined }}>
                          {dateShort(d.due_date)}
                        </td>
                        <td>
                          <div className="t-primary">{d.title}</div>
                          <div className="t-sub">{d.org_name}</div>
                        </td>
                        <td><StatusBadge status={late ? 'overdue' : d.status} label={late ? `${Math.abs(days)}d late` : undefined} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title="Nothing due" />
          )}
        </Card>
      </div>

      {/* Cash and activity ---------------------------------------------- */}
      <div className="grid grid-main">
        <Card title="Cash out by month" sub={`Disbursed and forecast across FY${data.fiscalYear}–${data.fiscalYear + 1}`}>
          <CashColumns data={data.cashByMonth} today={data.today} />
        </Card>

        <Card title="Recent activity" sub="Everything is logged" flush>
          <div style={{ padding: '12px 14px' }}>
            <div className="timeline">
              {data.activity.map((a) => (
                <div key={a.id} className="tl-item">
                  <div>{a.summary}</div>
                  <div className="tl-time">
                    {a.actor} · {dateTime(a.at)}
                    {a.grant_number && (
                      <>
                        {' · '}
                        <Link to={`/grants/${a.grant_id}`}>{a.grant_number}</Link>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}
