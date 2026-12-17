import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '../lib/api';
import { pct, place, titleCase, usd, usdShort } from '../lib/format';
import type { Organization } from '../lib/types';
import { Badge, Btn, Card, Empty, Loading, Segmented, Stat, StatusBadge } from '../components/ui';

type Filter = 'all' | 'attention' | 'international' | 'intermediary';

export default function Grantees() {
  const nav = useNavigate();
  const { data, loading } = useQuery<Organization[]>('/organizations');
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');

  const rows = useMemo(() => {
    let list = data ?? [];
    if (filter === 'attention') list = list.filter((o) => (o.findings?.blocker ?? 0) + (o.findings?.warning ?? 0) > 0);
    if (filter === 'international') list = list.filter((o) => o.country !== 'US');
    if (filter === 'intermediary') list = list.filter((o) => o.is_fiscal_sponsor || o.is_daf_sponsor);
    if (q) {
      const t = q.toLowerCase();
      list = list.filter((o) => o.legal_name.toLowerCase().includes(t) || (o.ein ?? '').includes(t));
    }
    return [...list].sort((a, b) => (b.total_committed ?? 0) - (a.total_committed ?? 0));
  }, [data, filter, q]);

  if (loading && !data) return <Loading rows={6} />;

  const all = data ?? [];
  const attention = all.filter((o) => (o.findings?.blocker ?? 0) > 0).length;

  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="page-head">
        <div className="page-head-text">
          <h1 className="page-title">Grantees</h1>
          <p className="page-sub">
            {all.length} organisations on file · {all.filter((o) => o.country !== 'US').length} outside the US ·{' '}
            {usd(all.reduce((s, o) => s + (o.total_committed ?? 0), 0))} committed to date
          </p>
        </div>
      </div>

      <div className="grid grid-4">
        <Stat label="Organisations" value={all.length} note={`${all.filter((o) => (o.grant_count ?? 0) > 0).length} have been funded`} />
        <Stat label="Diligence blocked" value={attention} tone={attention ? 'crit' : undefined} note="Cannot be paid as things stand" />
        <Stat label="International" value={all.filter((o) => o.country !== 'US').length} note="Equivalency determination route" />
        <Stat label="Intermediaries" value={all.filter((o) => o.is_fiscal_sponsor || o.is_daf_sponsor).length} note="Fiscal sponsors and DAF sponsors" />
      </div>

      <div className="filters">
        <input className="ctl" style={{ width: 240 }} placeholder="Filter by name or EIN" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="spacer" />
        <Segmented
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: 'All' },
            { value: 'attention', label: 'Needs attention' },
            { value: 'international', label: 'International' },
            { value: 'intermediary', label: 'Intermediaries' },
          ]}
        />
      </div>

      <Card flush>
        <div className="table-wrap">
          <table className="t">
            <thead>
              <tr>
                <th>Organisation</th>
                <th>Status</th>
                <th>Location</th>
                <th>Diligence</th>
                <th>Financial health</th>
                <th className="num">Grants</th>
                <th className="num">Committed</th>
                <th className="num">Paid</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((o) => (
                <tr
                  key={o.id}
                  className={`clickable${o.findings?.blocker ? ' flagged' : o.findings?.warning ? ' flagged-warn' : ''}`}
                  onClick={() => nav(`/grantees/${o.id}`)}
                >
                  <td>
                    <div className="t-primary">{o.legal_name}</div>
                    <div className="t-sub">
                      {o.ein ? `EIN ${o.ein}` : o.registration_id ? o.registration_id : 'No registration on file'}
                      {o.is_fiscal_sponsor && ' · fiscal sponsor'}
                      {o.is_daf_sponsor && ' · DAF sponsor'}
                    </div>
                  </td>
                  <td>
                    <Badge tone={o.org_type === 'public_charity' ? 'good' : o.org_type === 'unincorporated_association' ? 'crit' : 'plain'}>
                      {titleCase(o.org_type)}
                    </Badge>
                    {o.foundation_status && <div className="t-sub">{o.foundation_status}</div>}
                  </td>
                  <td className="t-sub">{place(o.country, o.city, o.state)}</td>
                  <td>
                    {o.diligence_status === 'blocked' && <Badge tone="crit">{o.findings?.blocker} blocking</Badge>}
                    {o.diligence_status === 'attention' && <Badge tone="warn">{o.findings?.warning} to refresh</Badge>}
                    {o.diligence_status === 'cleared' && <Badge tone="good">Clear</Badge>}
                    {o.diligence_status === 'none' && <span style={{ color: 'var(--ink-3)' }}>—</span>}
                  </td>
                  <td>
                    {o.financial_health ? (
                      <>
                        <StatusBadge
                          status={o.financial_health === 'strong' ? 'passed' : o.financial_health === 'concern' ? 'failed' : o.financial_health === 'watch' ? 'pending' : 'received'}
                          label={titleCase(o.financial_health)}
                        />
                        {o.fh_months_reserve != null && <div className="t-sub">{o.fh_months_reserve} mo reserve</div>}
                      </>
                    ) : (
                      <span style={{ color: 'var(--ink-3)' }}>Not reviewed</span>
                    )}
                  </td>
                  <td className="num">{o.grant_count}</td>
                  <td className="num">{usd(o.total_committed ?? 0)}</td>
                  <td className="num" style={{ color: 'var(--ink-2)' }}>{usd(o.total_paid ?? 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!rows.length && <Empty title="No organisations match" />}
      </Card>
    </div>
  );
}
