import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, useQuery } from '../lib/api';
import { pct, usd, usdShort } from '../lib/format';
import type { BudgetLine } from '../lib/types';
import { Badge, Btn, Callout, Card, Empty, Field, Loading, Modal, Stat } from '../components/ui';
import { BudgetBullets, CashColumns } from '../components/charts';

interface BudgetData {
  fiscalYear: number;
  lines: BudgetLine[];
  totals: { allocation: number; committed: number; pipeline: number; paid: number; scheduled: number };
  cashByMonth: { month: string; paid: number; forecast: number }[];
  availableYears: number[];
}

export default function Budget() {
  const nav = useNavigate();
  const thisYear = new Date().getUTCFullYear();
  const [fy, setFy] = useState(thisYear);
  const { data, loading } = useQuery<BudgetData>(`/budget?fy=${fy}`);
  const [editing, setEditing] = useState<BudgetLine | null>(null);

  if (loading && !data) return <Loading rows={6} />;
  if (!data) return <Empty title="Could not load the budget" />;

  const t = data.totals;
  const over = data.lines.filter((l) => l.committed > l.allocation);
  const under = data.lines.filter((l) => l.allocation > 0 && l.committed / l.allocation < 0.6);

  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="page-head">
        <div className="page-head-text">
          <h1 className="page-title">Budget</h1>
          <p className="page-sub">
            Allocation against commitments and cash out, reconciled to the ledger. Commitments include everything
            past diligence; the pipeline is shown separately so a year-end forecast does not quietly count grants
            that may never happen.
          </p>
        </div>
        <div className="page-actions">
          <select className="ctl" value={fy} onChange={(e) => setFy(Number(e.target.value))} aria-label="Fiscal year">
            {data.availableYears.map((y) => <option key={y} value={y}>FY{y}</option>)}
          </select>
        </div>
      </div>

      <div className="grid grid-5">
        <Stat label="Allocation" value={usdShort(t.allocation)} note={`FY${data.fiscalYear}`} />
        <Stat label="Committed" value={usdShort(t.committed)} note={pct(t.committed / (t.allocation || 1)) + ' of allocation'} meter={t.committed / (t.allocation || 1)} />
        <Stat label="Paid" value={usdShort(t.paid)} note={`${usdShort(t.committed - t.paid)} still to disburse`} />
        <Stat
          label="Uncommitted"
          value={usdShort(t.allocation - t.committed)}
          tone={t.allocation - t.committed < 0 ? 'crit' : undefined}
          note={t.allocation - t.committed < 0 ? 'Over budget' : 'Available to commit'}
        />
        <Stat label="In pipeline" value={usdShort(t.pipeline)} note="At intake or diligence, not yet counted" />
      </div>

      {over.length > 0 && (
        <Callout tone="crit">
          <strong>{over.length} programme{over.length === 1 ? '' : 's'} over allocation:</strong>{' '}
          {over.map((l) => `${l.program_area} by ${usdShort(l.committed - l.allocation)}`).join('; ')}.
        </Callout>
      )}
      {under.length > 0 && (
        <Callout tone="warn">
          <strong>Tracking well under:</strong>{' '}
          {under.map((l) => `${l.program_area} at ${pct(l.utilization)}`).join('; ')}. Decide now whether to
          accelerate something from the pipeline or hand the money back.
        </Callout>
      )}

      <div className="grid grid-main">
        <Card title="Allocation against commitments" sub="The bar is the allocation; the fills are committed and paid">
          <BudgetBullets lines={data.lines} onSelect={(area) => nav(`/grants?area=${encodeURIComponent(area)}&fy=${fy}`)} />
        </Card>

        <Card title="Cash out by month" sub="Paid and forecast">
          <CashColumns data={data.cashByMonth} height={400} />
        </Card>
      </div>

      <Card title={`FY${data.fiscalYear} by programme`} flush>
        <div className="table-wrap">
          <table className="t">
            <thead>
              <tr>
                <th>Programme</th>
                <th className="num">Allocation</th>
                <th className="num">Committed</th>
                <th className="num">Paid</th>
                <th className="num">Scheduled</th>
                <th className="num">Uncommitted</th>
                <th className="num">Pipeline</th>
                <th className="num">Grants</th>
                <th className="num">Used</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.lines.map((l) => (
                <tr key={l.id} className={l.committed > l.allocation ? 'flagged' : ''}>
                  <td className="t-primary">{l.program_area}</td>
                  <td className="num">{usd(l.allocation)}</td>
                  <td className="num">{usd(l.committed)}</td>
                  <td className="num" style={{ color: 'var(--ink-2)' }}>{usd(l.paid)}</td>
                  <td className="num" style={{ color: 'var(--ink-2)' }}>{usd(l.scheduled)}</td>
                  <td className="num" style={{ color: l.remaining < 0 ? 'var(--crit-ink)' : undefined }}>{usd(l.remaining)}</td>
                  <td className="num" style={{ color: 'var(--ink-3)' }}>{usd(l.pipeline)}</td>
                  <td className="num">{l.grants}</td>
                  <td className="num">
                    <Badge tone={l.utilization > 1 ? 'crit' : l.utilization > 0.85 ? 'good' : l.utilization < 0.6 ? 'warn' : 'neutral'}>
                      {pct(l.utilization)}
                    </Badge>
                  </td>
                  <td>
                    <Btn size="sm" variant="ghost" onClick={() => setEditing(l)}>Adjust</Btn>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td>Total</td>
                <td className="num">{usd(t.allocation)}</td>
                <td className="num">{usd(t.committed)}</td>
                <td className="num">{usd(t.paid)}</td>
                <td className="num">{usd(t.scheduled)}</td>
                <td className="num">{usd(t.allocation - t.committed)}</td>
                <td className="num">{usd(t.pipeline)}</td>
                <td className="num">{data.lines.reduce((s, l) => s + l.grants, 0)}</td>
                <td className="num">{pct(t.committed / (t.allocation || 1))}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      </Card>

      {editing && <EditAllocation line={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function EditAllocation({ line, onClose }: { line: BudgetLine; onClose: () => void }) {
  const [v, setV] = useState(String(line.allocation));
  const [note, setNote] = useState(line.note ?? '');
  return (
    <Modal
      title={`Adjust ${line.program_area}`}
      sub={`FY${line.fiscal_year} · ${usd(line.committed)} already committed`}
      onClose={onClose}
      footer={
        <>
          <Btn onClick={onClose}>Cancel</Btn>
          <Btn
            variant="primary"
            onClick={async () => {
              await api.patch(`/budget/${line.id}`, { allocation: Number(v), note });
              onClose();
            }}
          >
            Save
          </Btn>
        </>
      }
    >
      <div className="stack">
        <Field label="Allocation (USD)">
          <input className="ctl" type="number" value={v} onChange={(e) => setV(e.target.value)} />
        </Field>
        {Number(v) < line.committed && (
          <Callout tone="crit">
            {usd(line.committed)} is already committed. Setting the allocation below that puts the programme over
            budget immediately.
          </Callout>
        )}
        <Field label="Note" hint="Written to the audit trail with the change.">
          <textarea className="ctl" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Reallocated $200k from Rapid Response at the Q4 review." />
        </Field>
      </div>
    </Modal>
  );
}
