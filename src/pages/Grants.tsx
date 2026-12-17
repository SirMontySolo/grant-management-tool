import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api, downloadUrl, useQuery } from '../lib/api';
import { country, date, place, titleCase, usd, usdShort } from '../lib/format';
import type { Bootstrap, Grant } from '../lib/types';
import { Badge, Btn, Card, Empty, Field, Loading, Modal, Segmented, StagePill } from '../components/ui';
import { IconAlert, IconDownload, IconPlus, IconShield } from '../components/icons';

const PIPELINE = ['intake', 'diligence', 'approval', 'agreement', 'active', 'closeout'];

export default function GrantsPage() {
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const { data: grants, loading } = useQuery<Grant[]>('/grants');
  const { data: boot } = useQuery<Bootstrap>('/bootstrap');
  const [view, setView] = useState<'table' | 'board'>('table');
  const [creating, setCreating] = useState(false);

  const stage = params.get('stage') ?? 'open';
  const area = params.get('area') ?? 'all';
  const fy = params.get('fy') ?? 'all';
  const q = params.get('q') ?? '';
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (!v || v === 'all') next.delete(k);
    else next.set(k, v);
    setParams(next, { replace: true });
  };

  const filtered = useMemo(() => {
    let list = grants ?? [];
    if (stage === 'open') list = list.filter((g) => !['closed', 'declined', 'withdrawn'].includes(g.stage));
    else if (stage !== 'all') list = list.filter((g) => g.stage === stage);
    if (area !== 'all') list = list.filter((g) => g.program_area === area);
    if (fy !== 'all') list = list.filter((g) => String(g.fiscal_year) === fy);
    if (q) {
      const t = q.toLowerCase();
      list = list.filter(
        (g) => g.title.toLowerCase().includes(t) || (g.org_name ?? '').toLowerCase().includes(t) || g.grant_number.toLowerCase().includes(t),
      );
    }
    return list;
  }, [grants, stage, area, fy, q]);

  const total = filtered.reduce((s, g) => s + g.usd_amount, 0);
  const paid = filtered.reduce((s, g) => s + (g.paid_amount ?? 0), 0);

  if (loading && !grants) return <Loading rows={6} />;

  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="page-head">
        <div className="page-head-text">
          <h1 className="page-title">Grants</h1>
          <p className="page-sub">
            {filtered.length} grants · {usd(total)} committed · {usd(paid)} paid
          </p>
        </div>
        <div className="page-actions">
          <a href={downloadUrl(`/export/grants.csv${fy !== 'all' ? `?fy=${fy}` : ''}`)} download>
            <Btn><IconDownload size={14} /> Export</Btn>
          </a>
          <Btn variant="primary" onClick={() => setCreating(true)}>
            <IconPlus size={14} /> New grant
          </Btn>
        </div>
      </div>

      <div className="filters">
        <input
          className="ctl"
          style={{ width: 230 }}
          placeholder="Filter by title, grantee or number"
          value={q}
          onChange={(e) => set('q', e.target.value)}
        />
        <select className="ctl" value={stage} onChange={(e) => set('stage', e.target.value)} aria-label="Stage">
          <option value="open">Open grants</option>
          <option value="all">All stages</option>
          {[...PIPELINE, 'closed', 'declined'].map((s) => (
            <option key={s} value={s}>{titleCase(s)}</option>
          ))}
        </select>
        <select className="ctl" value={area} onChange={(e) => set('area', e.target.value)} aria-label="Programme">
          <option value="all">All programmes</option>
          {boot?.programAreas.map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
        <select className="ctl" value={fy} onChange={(e) => set('fy', e.target.value)} aria-label="Fiscal year">
          <option value="all">All years</option>
          {boot?.fiscalYears.map((y) => <option key={y} value={String(y)}>FY{y}</option>)}
        </select>
        <div className="spacer" />
        <Segmented
          value={view}
          onChange={setView}
          options={[{ value: 'table', label: 'Table' }, { value: 'board', label: 'Board' }]}
        />
      </div>

      {view === 'board' ? (
        <div className="kanban">
          {PIPELINE.map((s) => {
            const col = filtered.filter((g) => g.stage === s);
            return (
              <div className="kanban-col" key={s}>
                <div className="kanban-head">
                  <span className="kanban-title">{titleCase(s)}</span>
                  <span className="kanban-sum">{col.length} · {usdShort(col.reduce((a, g) => a + g.usd_amount, 0))}</span>
                </div>
                <div className="kanban-list">
                  {col.map((g) => (
                    <div key={g.id} className="kanban-card" onClick={() => nav(`/grants/${g.id}`)}>
                      <div className="kanban-card-title">{g.title}</div>
                      <div className="kanban-card-org">{g.org_name}</div>
                      <div className="kanban-card-foot">
                        <strong>{usdShort(g.usd_amount)}</strong>
                        <span style={{ color: 'var(--ink-3)' }}>{g.grant_number}</span>
                        <span className="spacer" />
                        {!!g.findings?.blocker && <Badge tone="crit">{g.findings.blocker}</Badge>}
                        {!g.findings?.blocker && !!g.findings?.warning && <Badge tone="warn">{g.findings.warning}</Badge>}
                      </div>
                    </div>
                  ))}
                  {!col.length && <div style={{ fontSize: 11.5, color: 'var(--ink-3)', padding: '6px 2px' }}>Empty</div>}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <Card flush>
          <div className="table-wrap">
            <table className="t">
              <thead>
                <tr>
                  <th>Grant</th>
                  <th>Grantee</th>
                  <th>Programme</th>
                  <th>Stage</th>
                  <th className="num">Committed</th>
                  <th className="num">Paid</th>
                  <th>Period</th>
                  <th>Flags</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((g) => (
                  <tr
                    key={g.id}
                    className={`clickable${g.findings?.blocker ? ' flagged' : g.findings?.warning ? ' flagged-warn' : ''}`}
                    onClick={() => nav(`/grants/${g.id}`)}
                  >
                    <td>
                      <div className="t-primary">{g.title}</div>
                      <div className="t-sub">
                        {g.grant_number}
                        {g.vehicle !== 'direct' && ` · via ${titleCase(g.vehicle)}`}
                        {!!g.requires_er && ' · ER'}
                        {!!g.requires_ed && ' · ED'}
                      </div>
                    </td>
                    <td>
                      <div>{g.org_name}</div>
                      <div className="t-sub">{place(g.country, g.city, g.state)}</div>
                    </td>
                    <td style={{ color: 'var(--ink-2)' }}>{g.program_area}</td>
                    <td><StagePill stage={g.stage} /></td>
                    <td className="num">
                      {usd(g.usd_amount)}
                      {g.currency !== 'USD' && <div className="t-sub">{g.amount.toLocaleString()} {g.currency}</div>}
                    </td>
                    <td className="num" style={{ color: 'var(--ink-2)' }}>{usd(g.paid_amount ?? 0)}</td>
                    <td className="t-sub" style={{ whiteSpace: 'nowrap' }}>
                      {g.period_start ? `${date(g.period_start)} – ${date(g.period_end)}` : '—'}
                    </td>
                    <td>
                      {/* The icon carries the severity, not the colour alone: this
                          column is scanned fast and often printed in mono. */}
                      <div className="row" style={{ gap: 4 }}>
                        {!!g.findings?.blocker && (
                          <Badge tone="crit" title={`${g.findings.blocker} blocker${g.findings.blocker === 1 ? '' : 's'}`}>
                            <IconShield size={11} />{g.findings.blocker}
                          </Badge>
                        )}
                        {!!g.findings?.warning && (
                          <Badge tone="warn" title={`${g.findings.warning} warning${g.findings.warning === 1 ? '' : 's'}`}>
                            <IconAlert size={11} />{g.findings.warning}
                          </Badge>
                        )}
                        {!g.findings?.blocker && !g.findings?.warning && <span style={{ color: 'var(--ink-3)' }}>—</span>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
              {filtered.length > 0 && (
                <tfoot>
                  <tr>
                    <td colSpan={4}>{filtered.length} grants</td>
                    <td className="num">{usd(total)}</td>
                    <td className="num">{usd(paid)}</td>
                    <td colSpan={2} />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
          {!filtered.length && <Empty title="No grants match these filters" />}
        </Card>
      )}

      {creating && boot && <NewGrant boot={boot} onClose={() => setCreating(false)} onDone={(id) => nav(`/grants/${id}`)} />}
    </div>
  );
}

/* --------------------------------------------------------------- intake --- */

function NewGrant({ boot, onClose, onDone }: { boot: Bootstrap; onClose: () => void; onDone: (id: number) => void }) {
  const [f, setF] = useState({
    org_id: '',
    title: '',
    program_area: boot.programAreas[0] ?? '',
    grant_type: 'project_support',
    vehicle: 'direct',
    amount: '',
    currency: 'USD',
    fx_rate: '1',
    fiscal_year: String(new Date(boot.today).getUTCFullYear()),
    period_start: '',
    period_end: '',
    purpose_statement: '',
    coi_disclosed: false,
    coi_description: '',
  });
  const [busy, setBusy] = useState(false);
  const org = boot.organizations.find((o) => String(o.id) === f.org_id);
  const foreign = org && org.country !== 'US';
  const needsER = org && !['public_charity', 'fiscally_sponsored_project'].includes(org.org_type) && !foreign && f.vehicle === 'direct';

  const up = (k: string, v: any) => setF((p) => ({ ...p, [k]: v }));
  const ok = f.org_id && f.title.trim() && Number(f.amount) > 0;

  return (
    <Modal
      title="New grant"
      sub="Intake creates the record, opens the diligence file and routes the reviews this grant needs."
      wide
      onClose={onClose}
      footer={
        <>
          <Btn onClick={onClose}>Cancel</Btn>
          <Btn
            variant="primary"
            disabled={!ok || busy}
            onClick={async () => {
              setBusy(true);
              try {
                const r = await api.post<{ id: number }>('/grants', {
                  ...f,
                  org_id: Number(f.org_id),
                  amount: Number(f.amount),
                  fx_rate: Number(f.fx_rate) || 1,
                  fiscal_year: Number(f.fiscal_year),
                  requires_ed: !!foreign,
                  requires_er: !!needsER,
                  stage: 'intake',
                });
                onDone(r.id);
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? 'Creating…' : 'Create grant'}
          </Btn>
        </>
      }
    >
      <div className="stack">
        <div className="grid grid-2">
          <Field label="Grantee">
            <select className="ctl" value={f.org_id} onChange={(e) => up('org_id', e.target.value)}>
              <option value="">Select an organisation…</option>
              {boot.organizations.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.legal_name}{o.country !== 'US' ? ` (${country(o.country)})` : ''}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Programme area">
            <select className="ctl" value={f.program_area} onChange={(e) => up('program_area', e.target.value)}>
              {boot.programAreas.map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
          </Field>
        </div>

        <Field label="Title">
          <input className="ctl" value={f.title} onChange={(e) => up('title', e.target.value)} placeholder="What this grant funds, in a line" />
        </Field>

        <Field label="Charitable purpose" hint="This text goes into the agreement and the audit file. Be specific about what the funds may be used for.">
          <textarea className="ctl" value={f.purpose_statement} onChange={(e) => up('purpose_statement', e.target.value)} />
        </Field>

        <div className="grid grid-4">
          <Field label="Amount">
            <input className="ctl" type="number" value={f.amount} onChange={(e) => up('amount', e.target.value)} />
          </Field>
          <Field label="Currency">
            <select className="ctl" value={f.currency} onChange={(e) => up('currency', e.target.value)}>
              {['USD', 'EUR', 'GBP', 'JPY', 'ZAR', 'CAD'].map((c) => <option key={c}>{c}</option>)}
            </select>
          </Field>
          <Field label="FX to USD" hint={f.currency === 'USD' ? undefined : 'Rate used for the commitment'}>
            <input className="ctl" type="number" step="0.0001" value={f.fx_rate} onChange={(e) => up('fx_rate', e.target.value)} disabled={f.currency === 'USD'} />
          </Field>
          <Field label="Fiscal year">
            <input className="ctl" type="number" value={f.fiscal_year} onChange={(e) => up('fiscal_year', e.target.value)} />
          </Field>
        </div>

        <div className="grid grid-4">
          <Field label="Grant type">
            <select className="ctl" value={f.grant_type} onChange={(e) => up('grant_type', e.target.value)}>
              {['project_support', 'general_operating', 'sponsorship', 'capacity_building', 'rapid_response', 'matching_gift'].map((t) => (
                <option key={t} value={t}>{titleCase(t)}</option>
              ))}
            </select>
          </Field>
          <Field label="Vehicle">
            <select className="ctl" value={f.vehicle} onChange={(e) => up('vehicle', e.target.value)}>
              {['direct', 'daf', 'fiscal_sponsor', 'intermediary'].map((v) => (
                <option key={v} value={v}>{v === 'daf' ? 'Donor-advised fund' : titleCase(v)}</option>
              ))}
            </select>
          </Field>
          <Field label="Period start">
            <input className="ctl" type="date" value={f.period_start} onChange={(e) => up('period_start', e.target.value)} />
          </Field>
          <Field label="Period end">
            <input className="ctl" type="date" value={f.period_end} onChange={(e) => up('period_end', e.target.value)} />
          </Field>
        </div>

        <label className="toggle">
          <input type="checkbox" checked={f.coi_disclosed} onChange={(e) => up('coi_disclosed', e.target.checked)} />
          A conflict of interest has been disclosed
        </label>
        {f.coi_disclosed && (
          <Field label="Conflict description">
            <textarea className="ctl" value={f.coi_description} onChange={(e) => up('coi_description', e.target.value)} placeholder="Who, what relationship, and what they will recuse from." />
          </Field>
        )}

        {(foreign || needsER) && (
          <div className="callout info">
            <div>
              {foreign && (
                <>
                  <strong>Cross-border grant.</strong> This will be flagged for equivalency determination, and the
                  international agreement template will be suggested.{' '}
                </>
              )}
              {needsER && (
                <>
                  <strong>Not a verified public charity.</strong> This will be flagged for expenditure
                  responsibility, which means ER clauses in the agreement and an annual report for each year the
                  grant is outstanding.
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
