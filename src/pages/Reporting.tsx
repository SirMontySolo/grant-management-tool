import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, downloadUrl, useQuery } from '../lib/api';
import { date, dateShort, relativeDays, titleCase, usd } from '../lib/format';
import type { Deliverable, Metric } from '../lib/types';
import { Badge, Btn, Card, Empty, Loading, Segmented, Stat, StatusBadge } from '../components/ui';
import { IconCheck, IconDownload, IconMail } from '../components/icons';

type View = 'overdue' | 'upcoming' | 'review' | 'all';

export default function Reporting() {
  const nav = useNavigate();
  const { data, loading } = useQuery<Deliverable[]>('/deliverables');
  const [view, setView] = useState<View>('overdue');
  const today = new Date().toISOString().slice(0, 10);

  const buckets = useMemo(() => {
    const list = data ?? [];
    const outstanding = list.filter((d) => !['accepted', 'waived'].includes(d.status));
    return {
      overdue: outstanding.filter((d) => d.due_date < today && !['received', 'under_review'].includes(d.status)),
      upcoming: outstanding.filter((d) => d.due_date >= today && (d.days_out ?? 0) <= 90),
      review: outstanding.filter((d) => ['received', 'under_review'].includes(d.status)),
      all: list,
    };
  }, [data, today]);

  if (loading && !data) return <Loading rows={6} />;

  const shown = buckets[view];
  const accepted = (data ?? []).filter((d) => d.status === 'accepted');
  const onTime = accepted.filter((d) => d.received_at && d.received_at <= d.due_date).length;

  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="page-head">
        <div className="page-head-text">
          <h1 className="page-title">Reporting</h1>
          <p className="page-sub">
            Everything grantees owe us back. Chase early and kindly; a late report is usually a capacity problem,
            not a compliance one.
          </p>
        </div>
        <div className="page-actions">
          <a href={downloadUrl('/export/deliverables.csv')} download>
            <Btn><IconDownload size={14} /> Export</Btn>
          </a>
        </div>
      </div>

      <div className="grid grid-4">
        <Stat label="Overdue" value={buckets.overdue.length} tone={buckets.overdue.length ? 'crit' : undefined} note="Past due, nothing received" />
        <Stat label="Due in 90 days" value={buckets.upcoming.length} note="Send the template early" />
        <Stat label="Awaiting my review" value={buckets.review.length} tone={buckets.review.length ? 'warn' : undefined} note="Received but not yet accepted" />
        <Stat
          label="On-time rate"
          value={accepted.length ? `${Math.round((onTime / accepted.length) * 100)}%` : '—'}
          note={`${onTime} of ${accepted.length} accepted reports arrived by the due date`}
        />
      </div>

      <div className="filters">
        <Segmented
          value={view}
          onChange={setView}
          options={[
            { value: 'overdue', label: `Overdue (${buckets.overdue.length})` },
            { value: 'upcoming', label: `Upcoming (${buckets.upcoming.length})` },
            { value: 'review', label: `To review (${buckets.review.length})` },
            { value: 'all', label: 'All' },
          ]}
        />
      </div>

      <Card flush>
        <div className="table-wrap">
          <table className="t">
            <thead>
              <tr>
                <th>Due</th><th>Deliverable</th><th>Grantee</th><th>Kind</th>
                <th>Status</th><th>Last chased</th><th style={{ width: 240 }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((d) => {
                const late = d.due_date < today && !['received', 'under_review', 'accepted', 'waived'].includes(d.status);
                return (
                  <tr key={d.id} className={late ? 'flagged' : ''}>
                    <td style={{ whiteSpace: 'nowrap', fontWeight: late ? 600 : undefined, color: late ? 'var(--crit-ink)' : undefined }}>
                      {dateShort(d.due_date)}
                      <div className="t-sub" style={{ color: late ? 'var(--crit-ink)' : undefined }}>{relativeDays(d.days_out ?? 0)}</div>
                    </td>
                    <td>
                      <div className="t-primary">{d.title}</div>
                      <div className="t-sub">
                        <a onClick={() => nav(`/grants/${d.grant_id}`)} style={{ cursor: 'pointer' }}>{d.grant_number}</a>
                        {' · '}{usd(d.usd_amount)}
                      </div>
                    </td>
                    <td>{d.org_name}</td>
                    <td className="t-sub">{titleCase(d.kind)}</td>
                    <td><StatusBadge status={late ? 'overdue' : d.status} label={late ? `${Math.abs(d.days_out ?? 0)}d late` : titleCase(d.status)} /></td>
                    <td className="t-sub">{d.reminder_sent_at ? date(d.reminder_sent_at) : <span style={{ color: 'var(--ink-3)' }}>never</span>}</td>
                    <td>
                      <div className="row" style={{ gap: 5, flexWrap: 'wrap' }}>
                        {['scheduled', 'requested'].includes(d.status) && (
                          <>
                            <Btn size="sm" onClick={() => api.post(`/deliverables/${d.id}/remind`)}>
                              <IconMail size={12} /> {d.reminder_sent_at ? 'Chase again' : 'Remind'}
                            </Btn>
                            <Btn size="sm" onClick={() => api.patch(`/deliverables/${d.id}`, { status: 'received' })}>Received</Btn>
                          </>
                        )}
                        {['received', 'under_review'].includes(d.status) && (
                          <>
                            <Btn size="sm" variant="accent" onClick={() => api.patch(`/deliverables/${d.id}`, { status: 'accepted' })}>
                              <IconCheck size={12} /> Accept
                            </Btn>
                            <Btn size="sm" onClick={() => api.patch(`/deliverables/${d.id}`, { status: 'returned', review_note: 'Returned with questions.' })}>
                              Return
                            </Btn>
                          </>
                        )}
                        {d.status === 'accepted' && <span className="t-sub">Accepted {date(d.reviewed_at)}</span>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {!shown.length && (
          <Empty title={view === 'overdue' ? 'Nothing overdue' : 'Nothing here'}>
            {view === 'overdue' && 'Every grantee is current on their reporting.'}
          </Empty>
        )}
      </Card>
    </div>
  );
}
