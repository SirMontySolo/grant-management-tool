import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ApiError, api, downloadUrl, useQuery } from '../lib/api';
import { date, dateShort, money, relativeDays, titleCase, usd, usdShort } from '../lib/format';
import type { Payment } from '../lib/types';
import { Badge, Btn, Callout, Card, Confirm, Empty, Loading, Segmented, Stat, StatusBadge } from '../components/ui';
import { IconAlert, IconCheck, IconDownload } from '../components/icons';

interface RunData {
  through: string;
  items: Payment[];
  totals: { all: number; releasable: number; held: number; count: number; heldCount: number };
}

export default function Payments() {
  const nav = useNavigate();
  const [horizon, setHorizon] = useState('30');
  const through = useMemo(() => {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() + Number(horizon));
    return d.toISOString().slice(0, 10);
  }, [horizon]);

  const { data, loading } = useQuery<RunData>(`/payment-run?through=${through}`);
  const { data: all } = useQuery<Payment[]>('/payments');
  const [view, setView] = useState<'run' | 'ledger'>('run');
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [confirming, setConfirming] = useState(false);

  if (loading && !data) return <Loading rows={6} />;
  if (!data) return <Empty title="Could not load payments" />;

  const releasable = data.items.filter((i) => i.releasable);
  const held = data.items.filter((i) => !i.releasable);
  const dateProblems = data.items.filter((i) => !i.banking_day);
  const unreconciled = (all ?? []).filter((p) => p.status === 'paid' && !p.reconciled_at);

  const toggle = (id: number) => {
    const next = new Set(selected);
    next.has(id) ? next.delete(id) : next.add(id);
    setSelected(next);
  };
  const selectedTotal = releasable.filter((i) => selected.has(i.id)).reduce((s, i) => s + i.usd_amount, 0);

  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="page-head">
        <div className="page-head-text">
          <h1 className="page-title">Payments</h1>
          <p className="page-sub">
            {data.totals.count} instalments scheduled through {date(data.through)} · {usd(data.totals.all)}
          </p>
        </div>
        <div className="page-actions">
          <a href={downloadUrl('/export/payments.csv')} download>
            <Btn><IconDownload size={14} /> Export for Finance</Btn>
          </a>
          <Btn
            variant="primary"
            disabled={!selected.size}
            onClick={() => setConfirming(true)}
          >
            Submit {selected.size || ''} to Finance {selected.size ? `· ${usdShort(selectedTotal)}` : ''}
          </Btn>
        </div>
      </div>

      <div className="grid grid-4">
        <Stat label="Ready to release" value={usdShort(data.totals.releasable)} note={`${releasable.length} instalments`} />
        <Stat label="Held" value={usdShort(data.totals.held)} tone={data.totals.held ? 'crit' : undefined} note={`${data.totals.heldCount} blocked or conditional`} />
        <Stat label="Date problems" value={dateProblems.length} tone={dateProblems.length ? 'warn' : undefined} note="Weekend or US bank holiday" />
        <Stat label="Unreconciled" value={unreconciled.length} note={`${usdShort(unreconciled.reduce((s, p) => s + p.usd_amount, 0))} paid, not tied to the ledger`} />
      </div>

      <div className="filters">
        <Segmented value={view} onChange={setView} options={[{ value: 'run', label: 'Payment run' }, { value: 'ledger', label: 'All instalments' }]} />
        {view === 'run' && (
          <>
            <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>Horizon</span>
            <select className="ctl" value={horizon} onChange={(e) => { setHorizon(e.target.value); setSelected(new Set()); }}>
              <option value="14">Next 14 days</option>
              <option value="30">Next 30 days</option>
              <option value="60">Next 60 days</option>
              <option value="90">Next 90 days</option>
            </select>
          </>
        )}
      </div>

      {view === 'run' ? (
        <>
          {held.length > 0 && (
            <Card
              title={`Held — ${held.length} instalment${held.length === 1 ? '' : 's'}, ${usd(data.totals.held)}`}
              sub="These cannot go out until the reason is resolved, or the risk is accepted on the grant"
              flush
            >
              <div className="table-wrap">
                <table className="t">
                  <thead>
                    <tr><th>Due</th><th>Grantee</th><th className="num">Amount</th><th>Why it is held</th><th /></tr>
                  </thead>
                  <tbody>
                    {held.map((p) => (
                      <tr key={p.id} className="flagged clickable" onClick={() => nav(`/grants/${p.grant_id}`)}>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          {dateShort(p.scheduled_date)}
                          <div className="t-sub">{relativeDays(p.days_out ?? 0)}</div>
                        </td>
                        <td>
                          <div className="t-primary">{p.org_name}</div>
                          <div className="t-sub">{p.grant_number} · instalment {p.installment_no}</div>
                        </td>
                        <td className="num">{usd(p.usd_amount)}</td>
                        <td>
                          <div className="stack" style={{ gap: 3 }}>
                            {p.condition_open && (
                              <span style={{ fontSize: 12 }}>
                                <Badge tone="warn">Condition open</Badge> {p.condition_description}
                              </span>
                            )}
                            {(p.blockers ?? []).map((b) => (
                              <span key={b.code} style={{ fontSize: 12 }}>
                                <Badge tone="crit">Blocker</Badge> {b.title}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td><Btn size="sm">Open grant</Btn></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          <Card
            title={`Ready to release — ${releasable.length} instalment${releasable.length === 1 ? '' : 's'}, ${usd(data.totals.releasable)}`}
            sub="Select what goes in this run, then submit the batch to Finance"
            actions={
              <Btn size="sm" onClick={() => setSelected(selected.size === releasable.length ? new Set() : new Set(releasable.map((i) => i.id)))}>
                {selected.size === releasable.length && releasable.length ? 'Clear' : 'Select all'}
              </Btn>
            }
            flush
          >
            {releasable.length ? (
              <div className="table-wrap">
                <table className="t">
                  <thead>
                    <tr>
                      <th style={{ width: 34 }} />
                      <th>Due</th><th>Grantee</th><th className="num">Amount</th><th>Method</th><th>Settles</th><th>Grant</th>
                    </tr>
                  </thead>
                  <tbody>
                    {releasable.map((p) => (
                      <tr key={p.id} className={!p.banking_day ? 'flagged-warn' : ''}>
                        <td onClick={(e) => e.stopPropagation()}>
                          <input type="checkbox" checked={selected.has(p.id)} onChange={() => toggle(p.id)} aria-label={`Select ${p.grant_number}`} />
                        </td>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          {dateShort(p.scheduled_date)}
                          <div className="t-sub">{relativeDays(p.days_out ?? 0)}</div>
                        </td>
                        <td>
                          <div className="t-primary">{p.org_name}</div>
                          <div className="t-sub">instalment {p.installment_no} · {p.program_area}</div>
                        </td>
                        <td className="num">
                          {usd(p.usd_amount)}
                          {p.currency !== 'USD' && <div className="t-sub">{money(p.amount, p.currency)}</div>}
                        </td>
                        <td>{titleCase(p.method ?? p.org_payment_method)}</td>
                        <td>
                          {p.banking_day ? (
                            <span className="t-sub">same day</span>
                          ) : (
                            <Badge tone="warn">
                              <IconAlert size={11} /> {p.holiday ?? 'weekend'} → {dateShort(p.settles_on)}
                            </Badge>
                          )}
                        </td>
                        <td>
                          <a onClick={() => nav(`/grants/${p.grant_id}`)} style={{ cursor: 'pointer' }}>{p.grant_number}</a>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td colSpan={3}>{selected.size} selected</td>
                      <td className="num">{usd(selectedTotal)}</td>
                      <td colSpan={3} />
                    </tr>
                  </tfoot>
                </table>
              </div>
            ) : (
              <Empty title="Nothing is ready to release in this window" />
            )}
          </Card>

          {dateProblems.length > 0 && (
            <Callout tone="warn">
              <strong>{dateProblems.length} instalment{dateProblems.length === 1 ? ' is' : 's are'} dated on a day banks do not settle.</strong>{' '}
              The grantee will not see the money until the next business day — worth moving the date rather than
              explaining it later. Affected: {dateProblems.map((p) => p.grant_number).join(', ')}.
            </Callout>
          )}
        </>
      ) : (
        <Card flush>
          <div className="table-wrap">
            <table className="t">
              <thead>
                <tr>
                  <th>Scheduled</th><th>Grantee</th><th>Grant</th><th className="num">Amount</th>
                  <th>Status</th><th>Paid</th><th>Reference</th><th>Reconciled</th>
                </tr>
              </thead>
              <tbody>
                {(all ?? []).map((p) => (
                  <tr key={p.id} className="clickable" onClick={() => nav(`/grants/${p.grant_id}`)}>
                    <td style={{ whiteSpace: 'nowrap' }}>{dateShort(p.scheduled_date)}</td>
                    <td className="t-primary">{p.org_name}</td>
                    <td className="t-sub">{p.grant_number} · {p.installment_no}</td>
                    <td className="num">{usd(p.usd_amount)}</td>
                    <td><StatusBadge status={p.status} label={titleCase(p.status)} /></td>
                    <td className="t-sub">{p.paid_date ? dateShort(p.paid_date) : '—'}</td>
                    <td className="t-mono">{p.reference ?? '—'}</td>
                    <td>
                      {p.status !== 'paid' ? (
                        <span style={{ color: 'var(--ink-3)' }}>—</span>
                      ) : p.reconciled_at ? (
                        <Badge tone="good"><IconCheck size={11} /> Yes</Badge>
                      ) : (
                        <Btn
                          size="sm"
                          onClick={(e) => { e.stopPropagation(); api.post(`/payments/${p.id}/reconcile`); }}
                        >
                          Reconcile
                        </Btn>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {confirming && (
        <Confirm
          title={`Submit ${selected.size} instalment${selected.size === 1 ? '' : 's'} to Finance`}
          sub={`${usd(selectedTotal)} across ${new Set(releasable.filter((i) => selected.has(i.id)).map((i) => i.org_id)).size} grantees`}
          confirmLabel="Create batch"
          tone="accent"
          onConfirm={async () => {
            await api.post('/batches', { payment_ids: [...selected] });
            setSelected(new Set());
          }}
          onClose={() => setConfirming(false)}
        >
          <div className="stack" style={{ gap: 8 }}>
            <p style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-2)' }}>
              This creates a batch reference, marks each instalment as submitted, and writes the submission to each
              grant's audit trail. Finance posts the actual disbursement.
            </p>
            <div className="table-wrap" style={{ maxHeight: 220 }}>
              <table className="t">
                <thead><tr><th>Grantee</th><th>Grant</th><th className="num">Amount</th></tr></thead>
                <tbody>
                  {releasable.filter((i) => selected.has(i.id)).map((i) => (
                    <tr key={i.id}>
                      <td>{i.org_name}</td>
                      <td className="t-sub">{i.grant_number}</td>
                      <td className="num">{usd(i.usd_amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </Confirm>
      )}
    </div>
  );
}
