import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ApiError, api, downloadUrl, useQuery } from '../lib/api';
import { date, dateTime, money, place, pct, relativeDays, sentence, titleCase, usd } from '../lib/format';
import type { Finding, GrantDetail as GD } from '../lib/types';
import {
  Badge, Btn, Callout, Card, Confirm, Defn, Empty, Field, KV, KVRow, Loading, Modal,
  StagePill, StatusBadge, Tabs,
} from '../components/ui';
import { FindingList } from '../components/FindingRow';
import {
  IconAlert, IconCheck, IconClock, IconDoc, IconDownload, IconMail, IconPlus,
} from '../components/icons';

const LIFECYCLE = ['intake', 'diligence', 'approval', 'agreement', 'active', 'closeout', 'closed'];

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

export default function GrantDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const { data, loading } = useQuery<GD>(`/grants/${id}`);
  const [tab, setTab] = useState('overview');
  const [stageTarget, setStageTarget] = useState<string | null>(null);
  const [blockedBy, setBlockedBy] = useState<Finding[] | null>(null);

  if (loading && !data) return <Loading rows={7} />;
  if (!data) return <Empty title="Grant not found" />;

  const { grant: g, organization: org, payments, deliverables, approvals, findings, agreement, conditions } = data;
  const open = findings.filter((f) => !f.waived);
  const blockers = open.filter((f) => f.severity === 'blocker');
  const paid = payments.filter((p) => p.status === 'paid').reduce((s, p) => s + p.usd_amount, 0);
  const stageIdx = LIFECYCLE.indexOf(g.stage);
  const nextStage = stageIdx >= 0 && stageIdx < LIFECYCLE.length - 1 ? LIFECYCLE[stageIdx + 1] : null;

  const advance = async (to: string, force = false, reason?: string) => {
    try {
      await api.post(`/grants/${g.id}/stage`, { stage: to, force, reason });
      setStageTarget(null);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        setBlockedBy(e.payload.blockers as Finding[]);
        setStageTarget(to);
      } else throw e;
    }
  };

  const tabs = [
    { id: 'overview', label: 'Overview' },
    { id: 'diligence', label: 'Diligence' },
    { id: 'review', label: 'Review & agreement', count: approvals.filter((a) => !['approved', 'not_applicable'].includes(a.status)).length },
    { id: 'payments', label: 'Payments', count: payments.filter((p) => !['paid', 'cancelled'].includes(p.status)).length },
    { id: 'reporting', label: 'Reporting', count: deliverables.filter((d) => !['accepted', 'waived'].includes(d.status)).length },
    { id: 'file', label: 'File & activity' },
    { id: 'findings', label: 'Findings', count: open.length, critical: blockers.length > 0 },
  ];

  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="breadcrumb">
        <Link to="/grants">Grants</Link> <span>/</span> <span>{g.grant_number}</span>
      </div>

      <div className="page-head">
        <div className="page-head-text">
          <h1 className="page-title">{g.title}</h1>
          <p className="page-sub">
            <Link to={`/grantees/${org.id}`}>{org.legal_name}</Link> · {g.program_area} · {money(g.amount, g.currency)}
            {g.currency !== 'USD' && ` (${usd(g.usd_amount)})`}
          </p>
          <div className="row row-wrap" style={{ marginTop: 8, gap: 6 }}>
            <StagePill stage={g.stage} />
            <Badge tone="plain">{titleCase(g.grant_type)}</Badge>
            {g.vehicle !== 'direct' && <Badge tone="info">via {g.vehicle === 'daf' ? 'donor-advised fund' : titleCase(g.vehicle)}</Badge>}
            {!!g.requires_er && <Badge tone="warn">Expenditure responsibility</Badge>}
            {!!g.requires_ed && <Badge tone="warn">Equivalency determination</Badge>}
            {!!g.coi_disclosed && <Badge tone={g.coi_cleared_at ? 'good' : 'crit'}>Conflict {g.coi_cleared_at ? 'cleared' : 'disclosed'}</Badge>}
            {!!g.is_multi_year && <Badge tone="plain">Multi-year</Badge>}
          </div>
        </div>
        <div className="page-actions">
          <a href={downloadUrl(`/grants/${g.id}/audit-pack`)} download>
            <Btn><IconDownload size={14} /> Audit pack</Btn>
          </a>
          {nextStage && !['closed', 'declined'].includes(g.stage) && (
            <Btn variant="primary" onClick={() => advance(nextStage)}>
              Move to {titleCase(nextStage)}
            </Btn>
          )}
        </div>
      </div>

      {blockers.length > 0 && (
        <Callout tone="crit">
          <strong>{blockers.length} blocker{blockers.length === 1 ? '' : 's'} on this grant.</strong>{' '}
          Money cannot be released and the stage cannot advance until each is cleared or the risk is accepted in
          writing. <a onClick={() => setTab('findings')} style={{ cursor: 'pointer' }}>See what is outstanding →</a>
        </Callout>
      )}

      {/* lifecycle strip */}
      <div className="lifecycle">
        {LIFECYCLE.map((s, i) => (
          <div key={s} className={`lc-step${i < stageIdx ? ' done' : i === stageIdx ? ' on' : ''}`}>
            <span>{titleCase(s)}</span>
            <span className="lc-when">
              {s === 'intake' && g.requested_at ? date(g.requested_at) : ''}
              {s === 'approval' && g.decision_at ? date(g.decision_at) : ''}
              {s === 'agreement' && agreement?.anthropic_signed_at ? date(agreement.anthropic_signed_at) : ''}
              {s === 'active' && g.period_start ? date(g.period_start) : ''}
              {s === 'closed' && g.closed_at ? date(g.closed_at) : ''}
            </span>
          </div>
        ))}
      </div>

      <Tabs tabs={tabs} value={tab} onChange={setTab} />

      {tab === 'overview' && <Overview d={data} paid={paid} />}
      {tab === 'diligence' && <Diligence d={data} />}
      {tab === 'review' && <Review d={data} />}
      {tab === 'payments' && <Payments d={data} paid={paid} />}
      {tab === 'reporting' && <Reporting d={data} />}
      {tab === 'file' && <FileTab d={data} />}
      {tab === 'findings' && (
        <Card flush>
          <FindingList findings={findings} />
        </Card>
      )}

      {blockedBy && stageTarget && (
        <Confirm
          title={`${blockedBy.length} blocker${blockedBy.length === 1 ? '' : 's'} in the way`}
          sub={`Moving ${g.grant_number} to ${titleCase(stageTarget)}`}
          confirmLabel="Override and proceed"
          tone="danger"
          requireReason
          reasonLabel="Why are you overriding?"
          onConfirm={(reason) => advance(stageTarget, true, reason)}
          onClose={() => { setBlockedBy(null); setStageTarget(null); }}
        >
          <div className="stack" style={{ gap: 8 }}>
            {blockedBy.map((b) => (
              <div key={b.id} className="callout crit">
                <div>
                  <strong>{b.title}</strong>
                  <div style={{ marginTop: 2 }}>{b.detail}</div>
                </div>
              </div>
            ))}
            <p style={{ fontSize: 12.5, color: 'var(--ink-2)', margin: 0 }}>
              The usual answer is to close the gap rather than override it. If you do override, the reason below is
              written to the audit trail with your name against it.
            </p>
          </div>
        </Confirm>
      )}
    </div>
  );
}

/* ------------------------------------------------------------- overview --- */

function Overview({ d, paid }: { d: GD; paid: number }) {
  const { grant: g, organization: org, contact, conditions, metrics, sponsor, dafSponsor } = d;
  const nextPay = d.payments.filter((p) => !['paid', 'cancelled'].includes(p.status)).sort((a, b) => a.scheduled_date.localeCompare(b.scheduled_date))[0];
  const nextDel = d.deliverables.filter((x) => !['accepted', 'waived'].includes(x.status)).sort((a, b) => a.due_date.localeCompare(b.due_date))[0];

  return (
    <div className="grid grid-main">
      <div className="stack">
        <Card title="Purpose">
          <p className="prose" style={{ margin: 0 }}>{g.purpose_statement || 'No purpose statement recorded yet.'}</p>
          {!!g.benefits_received && (
            <div style={{ marginTop: 12 }}>
              <Callout tone="warn">
                <strong>Return benefit: {usd(g.benefits_fmv)}.</strong> {g.benefits_description}
              </Callout>
            </div>
          )}
          {!!g.coi_disclosed && (
            <div style={{ marginTop: 10 }}>
              <Callout tone={g.coi_cleared_at ? 'good' : 'crit'}>
                <strong>Conflict of interest.</strong> {g.coi_description}
                {g.coi_cleared_at ? ` Cleared ${date(g.coi_cleared_at)} by ${g.coi_cleared_by}.` : ' Not yet cleared.'}
              </Callout>
            </div>
          )}
        </Card>

        <div className="grid grid-3">
          <Card>
            <Defn label="Committed">{usd(g.usd_amount)}</Defn>
            <div style={{ marginTop: 10 }}>
              <div className="stat-meter"><i style={{ width: `${Math.min(100, (paid / (g.usd_amount || 1)) * 100)}%` }} /></div>
              <div className="t-sub" style={{ marginTop: 5 }}>{usd(paid)} paid · {pct(paid / (g.usd_amount || 1))}</div>
            </div>
          </Card>
          <Card>
            <Defn label="Next payment">{nextPay ? usd(nextPay.usd_amount) : '—'}</Defn>
            <div className="t-sub" style={{ marginTop: 6 }}>
              {nextPay ? `${date(nextPay.scheduled_date)} · ${sentence(nextPay.status)}` : 'Nothing scheduled'}
            </div>
          </Card>
          <Card>
            <Defn label="Next report">{nextDel ? date(nextDel.due_date) : '—'}</Defn>
            <div className="t-sub" style={{ marginTop: 6 }}>{nextDel ? nextDel.title : 'Nothing outstanding'}</div>
          </Card>
        </div>

        {metrics.length > 0 && (
          <Card title="Measures" sub="What the grantee agreed to report, and where it stands" flush>
            <div className="table-wrap">
              <table className="t">
                <thead>
                  <tr><th>Measure</th><th>Period</th><th className="num">Target</th><th className="num">Reported</th><th style={{ width: 160 }}>Progress</th></tr>
                </thead>
                <tbody>
                  {metrics.map((m) => {
                    const ratio = m.target_value ? (m.reported_value ?? 0) / m.target_value : 0;
                    return (
                      <tr key={m.id}>
                        <td className="t-primary">{m.name}{m.unit ? ` (${m.unit})` : ''}</td>
                        <td className="t-sub">{m.period_label ?? '—'}</td>
                        <td className="num">{m.target_value?.toLocaleString() ?? '—'}</td>
                        <td className="num">{m.reported_value?.toLocaleString() ?? '—'}</td>
                        <td>
                          <div className="stat-meter" style={{ marginTop: 0 }}>
                            <i style={{ width: `${Math.min(100, ratio * 100)}%`, background: ratio >= 1 ? 'var(--good)' : 'var(--b450)' }} />
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        {conditions.length > 0 && <Conditions d={d} />}
      </div>

      <div className="stack">
        <Card title="Grantee">
          <KV>
            <KVRow k="Legal name"><Link to={`/grantees/${org.id}`}>{org.legal_name}</Link></KVRow>
            {org.ein && <KVRow k="EIN"><span className="t-mono">{org.ein}</span></KVRow>}
            {org.registration_id && <KVRow k="Registration"><span className="t-mono">{org.registration_id}</span></KVRow>}
            <KVRow k="Type">{titleCase(org.org_type)}{org.foundation_status ? ` · ${org.foundation_status}` : ''}</KVRow>
            <KVRow k="Location">{place(org.country, org.city, org.state)}</KVRow>
            {contact && <KVRow k="Contact">{contact.name}<div className="t-sub">{contact.title}</div><a href={`mailto:${contact.email}`}>{contact.email}</a></KVRow>}
            {sponsor && <KVRow k="Fiscal sponsor"><Link to={`/grantees/${sponsor.id}`}>{sponsor.legal_name}</Link></KVRow>}
            {dafSponsor && <KVRow k="DAF sponsor"><Link to={`/grantees/${dafSponsor.id}`}>{dafSponsor.legal_name}</Link></KVRow>}
          </KV>
        </Card>

        <Card title="Terms">
          <KV>
            <KVRow k="Grant number"><span className="t-mono">{g.grant_number}</span></KVRow>
            <KVRow k="Period">{g.period_start ? `${date(g.period_start)} – ${date(g.period_end)}` : 'Not set'}</KVRow>
            <KVRow k="Fiscal year">FY{g.fiscal_year}</KVRow>
            <KVRow k="Restriction">{g.is_restricted ? 'Restricted to the stated purpose' : 'Unrestricted general operating'}</KVRow>
            <KVRow k="GL account"><span className="t-mono">{g.gl_account}</span></KVRow>
            <KVRow k="Cost centre"><span className="t-mono">{g.cost_center}</span></KVRow>
            {g.currency !== 'USD' && <KVRow k="FX rate">{g.fx_rate} ({g.currency}/USD at commitment)</KVRow>}
            <KVRow k="Publicity"><StatusBadge status={g.publicity_consent} /></KVRow>
            <KVRow k="Programme officer">{g.program_officer ?? '—'}</KVRow>
            <KVRow k="Grants manager">{g.grants_manager ?? '—'}</KVRow>
          </KV>
        </Card>

        {g.declined_reason && (
          <Card title="Declined"><p className="prose" style={{ margin: 0 }}>{g.declined_reason}</p></Card>
        )}
        {g.closeout_note && (
          <Card title="Closeout note"><p className="prose" style={{ margin: 0 }}>{g.closeout_note}</p></Card>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------ conditions -- */

function Conditions({ d }: { d: GD }) {
  const [adding, setAdding] = useState(false);
  const [desc, setDesc] = useState('');
  const [type, setType] = useState('precedent_to_payment');

  return (
    <Card
      title="Conditions"
      sub="What must be true before the money moves"
      actions={<Btn size="sm" onClick={() => setAdding(true)}><IconPlus size={13} /> Add</Btn>}
      flush
    >
      <div className="table-wrap">
        <table className="t">
          <thead><tr><th>Condition</th><th>Type</th><th>Status</th><th style={{ width: 120 }} /></tr></thead>
          <tbody>
            {d.conditions.map((c) => (
              <tr key={c.id}>
                <td>
                  <div className="t-primary">{c.description}</div>
                  {c.evidence_note && <div className="t-sub">{c.evidence_note}</div>}
                  {c.satisfied_at && <div className="t-sub">Satisfied {date(c.satisfied_at)} by {c.satisfied_by}</div>}
                </td>
                <td className="t-sub">{titleCase(c.condition_type)}</td>
                <td><StatusBadge status={c.status === 'open' ? 'pending' : c.status} label={titleCase(c.status)} /></td>
                <td>
                  {c.status === 'open' && (
                    <Btn size="sm" onClick={() => api.post(`/conditions/${c.id}`, { status: 'satisfied' })}>
                      <IconCheck size={12} /> Satisfy
                    </Btn>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {adding && (
        <Modal
          title="Add a condition"
          onClose={() => setAdding(false)}
          footer={
            <>
              <Btn onClick={() => setAdding(false)}>Cancel</Btn>
              <Btn
                variant="primary"
                disabled={!desc.trim()}
                onClick={async () => {
                  await api.post(`/grants/${d.grant.id}/conditions`, { description: desc, condition_type: type });
                  setAdding(false);
                  setDesc('');
                }}
              >
                Add condition
              </Btn>
            </>
          }
        >
          <div className="stack">
            <Field label="Condition" hint="Write it as something you can verify, not an intention.">
              <textarea className="ctl" value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="e.g. Receipt and acceptance of a revised project budget" />
            </Field>
            <Field label="Type">
              <select className="ctl" value={type} onChange={(e) => setType(e.target.value)}>
                <option value="precedent_to_payment">Precedent to payment</option>
                <option value="ongoing">Ongoing obligation</option>
                <option value="reporting">Reporting</option>
                <option value="closeout">Closeout</option>
              </select>
            </Field>
          </div>
        </Modal>
      )}
    </Card>
  );
}

/* ------------------------------------------------------------- diligence -- */

function Diligence({ d }: { d: GD }) {
  const [recording, setRecording] = useState<string | null>(null);
  const today = new Date().toISOString().slice(0, 10);

  const latest = (type: string) =>
    d.diligence.filter((c) => c.check_type === type).sort((a, b) => String(b.performed_at).localeCompare(String(a.performed_at)))[0];

  const state = (type: string) => {
    const c = latest(type);
    if (!c || c.status === 'pending') return { cls: '', mark: '–', label: c ? 'In progress' : 'Not on file' };
    if (c.status === 'failed') return { cls: 'fail', mark: '✕', label: 'Failed' };
    const expired = c.expires_at ? c.expires_at < today : false;
    if (expired) return { cls: 'stale', mark: '!', label: 'Expired' };
    return { cls: 'pass', mark: '✓', label: 'Passed' };
  };

  return (
    <div className="grid grid-main">
      <Card
        title="Diligence file"
        sub={`${d.requiredChecks.length} checks required for this grantee, vehicle and grant size`}
      >
        <div className="checklist">
          {d.requiredChecks.map((t) => {
            const c = latest(t);
            const s = state(t);
            return (
              <div className="check-row" key={t}>
                <span className={`check-icon ${s.cls}`}>{s.mark}</span>
                <div className="check-main">
                  <div className="check-name">{CHECK_LABELS[t] ?? titleCase(t)}</div>
                  <div className="check-meta">
                    {c ? (
                      <>
                        {s.label} · {c.performed_at ? date(c.performed_at) : 'no date'}
                        {c.performed_by ? ` · ${c.performed_by}` : ''}
                        {c.expires_at ? ` · expires ${date(c.expires_at)}` : ''}
                        {c.reference ? ` · ${c.reference}` : ''}
                      </>
                    ) : (
                      'Never run'
                    )}
                  </div>
                  {c?.result_summary && <div className="check-meta" style={{ marginTop: 3, color: 'var(--ink-2)' }}>{c.result_summary}</div>}
                </div>
                <Btn size="sm" onClick={() => setRecording(t)}>{c ? 'Re-run' : 'Record'}</Btn>
              </div>
            );
          })}
        </div>
      </Card>

      <div className="stack">
        <Card title="Financial health" sub={d.organization.fh_fiscal_year ? `Most recent review: FY${d.organization.fh_fiscal_year}` : 'No review on file'}>
          {d.organization.fh_fiscal_year ? (
            <KV>
              <KVRow k="Assessment"><StatusBadge status={d.organization.financial_health === 'strong' ? 'passed' : d.organization.financial_health === 'concern' ? 'failed' : 'pending'} label={titleCase(d.organization.financial_health)} /></KVRow>
              <KVRow k="Total revenue">{usd(d.organization.fh_total_revenue)}</KVRow>
              <KVRow k="Total expenses">{usd(d.organization.fh_total_expenses)}</KVRow>
              <KVRow k="Net assets">{usd(d.organization.fh_net_assets)}</KVRow>
              <KVRow k="Operating reserve">{d.organization.fh_months_reserve ?? '—'} months</KVRow>
              <KVRow k="Programme ratio">{d.organization.fh_program_ratio ? pct(d.organization.fh_program_ratio) : '—'}</KVRow>
              <KVRow k="Audit opinion">{titleCase(d.organization.fh_audit_opinion)}</KVRow>
              <KVRow k="Going concern">{d.organization.fh_going_concern ? <Badge tone="crit">Flagged</Badge> : 'None noted'}</KVRow>
            </KV>
          ) : (
            <Empty title="No financial review recorded" />
          )}
          {(d.organization.fh_months_reserve ?? 99) < 3 && (
            <div style={{ marginTop: 11 }}>
              <Callout tone="warn">
                Under three months of operating reserve. Consider paying earlier in the period, or in fewer
                instalments, so the grant does not create a cash-flow problem of its own.
              </Callout>
            </div>
          )}
        </Card>

        <Card title="Route" sub="How this grant reaches a charitable purpose">
          <KV>
            <KVRow k="Vehicle">{d.grant.vehicle === 'daf' ? 'Donor-advised fund recommendation' : titleCase(d.grant.vehicle)}</KVRow>
            <KVRow k="Grantee status">{titleCase(d.organization.org_type)}{d.organization.foundation_status ? ` · ${d.organization.foundation_status}` : ''}</KVRow>
            <KVRow k="Expenditure responsibility">{d.grant.requires_er ? 'Required' : 'Not required'}</KVRow>
            <KVRow k="Equivalency determination">{d.grant.requires_ed ? 'Required' : 'Not required'}</KVRow>
            <KVRow k="Payment method">{titleCase(d.organization.payment_method)}</KVRow>
          </KV>
        </Card>
      </div>

      {recording && (
        <RecordCheck
          orgId={d.organization.id}
          type={recording}
          onClose={() => setRecording(null)}
        />
      )}
    </div>
  );
}

function RecordCheck({ orgId, type, onClose }: { orgId: number; type: string; onClose: () => void }) {
  const today = new Date().toISOString().slice(0, 10);
  const [status, setStatus] = useState('passed');
  const [summary, setSummary] = useState('');
  const [reference, setReference] = useState('');
  const [expires, setExpires] = useState('');

  return (
    <Modal
      title={`Record: ${CHECK_LABELS[type] ?? titleCase(type)}`}
      sub="Checks are kept as individual, dated records so an auditor can see who ran what, when, and what came back."
      onClose={onClose}
      footer={
        <>
          <Btn onClick={onClose}>Cancel</Btn>
          <Btn
            variant="primary"
            onClick={async () => {
              await api.post(`/organizations/${orgId}/checks`, {
                check_type: type, status, result_summary: summary || null,
                reference: reference || null, expires_at: expires || null, performed_at: today,
              });
              onClose();
            }}
          >
            Record check
          </Btn>
        </>
      }
    >
      <div className="stack">
        <div className="grid grid-2">
          <Field label="Result">
            <select className="ctl" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="passed">Passed</option>
              <option value="failed">Failed</option>
              <option value="pending">In progress</option>
              <option value="not_applicable">Not applicable</option>
            </select>
          </Field>
          <Field label="Expires" hint="Leave empty if it does not expire">
            <input className="ctl" type="date" value={expires} onChange={(e) => setExpires(e.target.value)} />
          </Field>
        </div>
        <Field label="Reference" hint="BMF extract date, ED certificate number, screening run id">
          <input className="ctl" value={reference} onChange={(e) => setReference(e.target.value)} />
        </Field>
        <Field label="What came back">
          <textarea className="ctl" value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="One or two lines an auditor could read cold." />
        </Field>
      </div>
    </Modal>
  );
}

/* ---------------------------------------------------------------- review -- */

const ROLE_LABEL: Record<string, string> = {
  legal: 'Legal', finance: 'Finance', communications: 'Communications',
  tax: 'Tax', conflicts: 'Conflicts', executive: 'Executive',
};

function Review({ d }: { d: GD }) {
  const [drafting, setDrafting] = useState(false);
  const a = d.agreement;

  const missing = d.requiredApprovals.filter((r) => {
    const ap = d.approvals.find((x) => x.role === r);
    return !ap || !['approved', 'not_applicable'].includes(ap.status);
  });

  return (
    <div className="grid grid-main">
      <div className="stack">
        <Card title="Internal review" sub={`${d.requiredApprovals.length} sign-offs required for this grant's attributes`} flush>
          <div className="table-wrap">
            <table className="t">
              <thead><tr><th>Role</th><th>Reviewer</th><th>Status</th><th>Requested</th><th style={{ width: 200 }}>Action</th></tr></thead>
              <tbody>
                {d.requiredApprovals.map((role) => {
                  const ap = d.approvals.find((x) => x.role === role);
                  const overdue = ap?.status === 'pending' && ap.requested_at
                    ? (Date.now() - Date.parse(ap.requested_at)) / 86400000 > ap.sla_days
                    : false;
                  return (
                    <tr key={role} className={overdue ? 'flagged-warn' : ''}>
                      <td className="t-primary">{ROLE_LABEL[role] ?? titleCase(role)}</td>
                      <td>{ap?.reviewer ?? <span style={{ color: 'var(--ink-3)' }}>Unassigned</span>}</td>
                      <td>
                        <StatusBadge status={ap?.status ?? 'pending'} label={ap ? titleCase(ap.status) : 'Not requested'} />
                        {ap?.comments && <div className="t-sub" style={{ marginTop: 3, maxWidth: 340 }}>{ap.comments}</div>}
                      </td>
                      <td className="t-sub">
                        {ap?.requested_at ? date(ap.requested_at) : '—'}
                        {overdue && <div style={{ color: 'var(--warn-ink)' }}>past {ap!.sla_days}-day target</div>}
                      </td>
                      <td>
                        <div className="row" style={{ gap: 5 }}>
                          {!ap && (
                            <Btn size="sm" onClick={() => api.post(`/grants/${d.grant.id}/approvals`, { role, status: 'pending' })}>
                              Request
                            </Btn>
                          )}
                          {ap && ap.status !== 'approved' && (
                            <>
                              {ap.status === 'not_started' && (
                                <Btn size="sm" onClick={() => api.post(`/approvals/${ap.id}`, { status: 'pending' })}>Request</Btn>
                              )}
                              <Btn size="sm" variant="accent" onClick={() => api.post(`/approvals/${ap.id}`, { status: 'approved' })}>
                                <IconCheck size={12} /> Approve
                              </Btn>
                            </>
                          )}
                          {ap?.status === 'approved' && <span className="t-sub">{date(ap.responded_at)}</span>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {missing.length > 0 && (
            <div style={{ padding: 12, borderTop: '1px solid var(--border)' }}>
              <Callout tone="warn">
                Outstanding: {missing.map((m) => ROLE_LABEL[m] ?? m).join(', ')}. Required because of{' '}
                {[
                  d.grant.usd_amount >= 250000 && 'the grant size',
                  !!d.grant.coi_disclosed && 'the disclosed conflict',
                  (!!d.grant.benefits_received || d.grant.grant_type === 'sponsorship') && 'the return benefit',
                  (!!d.grant.requires_er || !!d.grant.requires_ed) && 'the charitable route',
                  d.grant.vehicle === 'daf' && 'the donor-advised fund route',
                ].filter(Boolean).join(', ') || 'standard policy'}.
              </Callout>
            </div>
          )}
        </Card>

        <Card
          title="Agreement"
          sub={a ? `${titleCase(a.status)}${a.template_version ? ` · template v${a.template_version}` : ''}` : 'Not started'}
          actions={<Btn size="sm" variant="primary" onClick={() => setDrafting(true)}><IconDoc size={13} /> {a ? 'Redraft' : 'Draft from template'}</Btn>}
        >
          {a ? (
            <>
              <div className="grid grid-4" style={{ gap: 10 }}>
                <Defn label="Drafted">{date(a.drafted_at)}</Defn>
                <Defn label="Sent">{date(a.sent_at)}</Defn>
                <Defn label="Grantee signed">{date(a.grantee_signed_at)}</Defn>
                <Defn label="Countersigned">{date(a.anthropic_signed_at)}</Defn>
              </div>
              {a.special_terms && (
                <div style={{ marginTop: 12 }}>
                  <Defn label="Special terms">{a.special_terms}</Defn>
                </div>
              )}
              {!!d.grant.requires_er && (
                <div style={{ marginTop: 12 }}>
                  <Callout tone={a.includes_er_terms ? 'good' : 'crit'}>
                    {a.includes_er_terms
                      ? 'Expenditure responsibility clauses are present in the executed text.'
                      : 'This grant requires expenditure responsibility, but the agreement on file does not carry the ER clauses. Redraft from the ER template.'}
                  </Callout>
                </div>
              )}
              <div className="row" style={{ marginTop: 14, gap: 6, flexWrap: 'wrap' }}>
                {!a.sent_at && <Btn size="sm" onClick={() => api.post(`/grants/${d.grant.id}/agreement`, { status: 'sent', sent_at: new Date().toISOString().slice(0, 10) })}>Mark sent</Btn>}
                {a.sent_at && !a.grantee_signed_at && <Btn size="sm" onClick={() => api.post(`/grants/${d.grant.id}/agreement`, { grantee_signed_at: new Date().toISOString().slice(0, 10) })}>Grantee signed</Btn>}
                {a.grantee_signed_at && !a.anthropic_signed_at && <Btn size="sm" variant="accent" onClick={() => api.post(`/grants/${d.grant.id}/agreement`, { anthropic_signed_at: new Date().toISOString().slice(0, 10), effective_date: d.grant.period_start ?? new Date().toISOString().slice(0, 10) })}>Countersign</Btn>}
              </div>
            </>
          ) : (
            <Empty title="No agreement drafted">
              Pick a template, check the merged text, and route it for signature.
            </Empty>
          )}
        </Card>
      </div>

      <Card title="Routing notes">
        <div className="prose" style={{ fontSize: 12.5 }}>
          <p>Reviews are requested in parallel, not in series — the usual reason a grant misses its payment date is
          one reviewer waiting on another.</p>
          <ul>
            <li><strong>Legal</strong> owns the agreement text and any deviation from template.</li>
            <li><strong>Finance</strong> confirms the budget line, the GL coding and the payment schedule.</li>
            <li><strong>Tax</strong> is required for expenditure responsibility, equivalency determination, donor-advised fund routes, and anything with a return benefit.</li>
            <li><strong>Communications</strong> reviews naming, logo use and announcement timing.</li>
            <li><strong>Conflicts</strong> runs whenever a relationship has been disclosed.</li>
            <li><strong>Executive</strong> signs off at $250,000 and above.</li>
          </ul>
        </div>
      </Card>

      {drafting && <DraftAgreement d={d} onClose={() => setDrafting(false)} />}
    </div>
  );
}

function DraftAgreement({ d, onClose }: { d: GD; onClose: () => void }) {
  const [code, setCode] = useState(d.suggestedTemplate);
  const { data: boot } = useQuery<{ templates: { code: string; name: string; version: string; description: string; requires_legal_review: number }[] }>('/bootstrap');
  const [rendered, setRendered] = useState<{ body: string; unresolved: string[] } | null>(null);

  // Re-render the merged text whenever the template changes. Late responses are
  // discarded so a slow request for an earlier template cannot overwrite a newer one.
  useEffect(() => {
    let live = true;
    setRendered(null);
    api
      .post<{ body: string; unresolved: string[] }>(`/grants/${d.grant.id}/agreement/preview`, { code })
      .then((r) => { if (live) setRendered(r); });
    return () => { live = false; };
  }, [code, d.grant.id]);

  const tpl = boot?.templates.find((t) => t.code === code);

  return (
    <Modal
      title="Draft the agreement"
      sub="The template is merged against this grant's own terms. Read it before it leaves the building."
      wide
      onClose={onClose}
      footer={
        <>
          <Btn onClick={onClose}>Cancel</Btn>
          <Btn
            variant="primary"
            disabled={!rendered}
            onClick={async () => {
              await api.post(`/grants/${d.grant.id}/agreement`, { code, status: tpl?.requires_legal_review ? 'in_legal_review' : 'drafting', body: rendered?.body });
              onClose();
            }}
          >
            Save draft to the grant file
          </Btn>
        </>
      }
    >
      <div className="stack">
        <Field label="Template" hint={tpl?.description}>
          <select className="ctl" value={code} onChange={(e) => setCode(e.target.value)}>
            {boot?.templates.map((t) => (
              <option key={t.code} value={t.code}>
                {t.name} (v{t.version}){t.code === d.suggestedTemplate ? ' — suggested' : ''}
              </option>
            ))}
          </select>
        </Field>

        {tpl?.requires_legal_review ? (
          <Callout tone="warn">This template must go through Legal before it is sent. Saving puts the agreement into legal review.</Callout>
        ) : (
          <Callout tone="good">Standard template — no bespoke Legal review needed unless you change the text.</Callout>
        )}

        {rendered?.unresolved?.length ? (
          <Callout tone="crit">
            Unfilled merge fields: {rendered.unresolved.join(', ')}. Fill these in on the grant record before sending.
          </Callout>
        ) : null}

        <div className="doc-preview prose">
          {rendered ? <Markdown text={rendered.body} /> : <Loading rows={5} />}
        </div>
      </div>
    </Modal>
  );
}

/** Enough markdown for the agreement preview and the audit pack. */
export function Markdown({ text }: { text: string }) {
  const blocks = useMemo(() => {
    const lines = text.split('\n');
    const out: JSX.Element[] = [];
    let list: string[] = [];
    let table: string[][] = [];
    const flushList = () => {
      if (list.length) {
        out.push(<ul key={`u${out.length}`}>{list.map((l, i) => <li key={i} dangerouslySetInnerHTML={{ __html: inline(l) }} />)}</ul>);
        list = [];
      }
    };
    const flushTable = () => {
      if (table.length) {
        const [head, ...rows] = table;
        out.push(
          <table key={`t${out.length}`}>
            <thead><tr>{head.map((h, i) => <th key={i} dangerouslySetInnerHTML={{ __html: inline(h) }} />)}</tr></thead>
            <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} dangerouslySetInnerHTML={{ __html: inline(c) }} />)}</tr>)}</tbody>
          </table>,
        );
        table = [];
      }
    };
    const inline = (s: string) =>
      s
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
        .replace(/`(.+?)`/g, '<code>$1</code>')
        .replace(/_(.+?)_/g, '<em>$1</em>');

    for (const raw of lines) {
      const l = raw.trimEnd();
      if (/^\|/.test(l)) {
        const cells = l.split('|').slice(1, -1).map((c) => c.trim());
        if (cells.every((c) => /^-+$/.test(c) || c === '')) continue;
        flushList();
        table.push(cells);
        continue;
      }
      flushTable();
      if (/^#{1,3}\s/.test(l)) {
        flushList();
        const level = l.match(/^#+/)![0].length;
        const txt = l.replace(/^#+\s/, '');
        out.push(level === 1 ? <h1 key={out.length}>{txt}</h1> : level === 2 ? <h2 key={out.length}>{txt}</h2> : <h3 key={out.length}>{txt}</h3>);
      } else if (/^[-*]\s/.test(l)) {
        list.push(l.replace(/^[-*]\s/, ''));
      } else if (/^>\s?/.test(l)) {
        flushList();
        out.push(<blockquote key={out.length} dangerouslySetInnerHTML={{ __html: inline(l.replace(/^>\s?/, '')) }} />);
      } else if (/^---+$/.test(l)) {
        flushList();
        out.push(<hr key={out.length} />);
      } else if (l.trim() === '') {
        flushList();
      } else {
        flushList();
        out.push(<p key={out.length} dangerouslySetInnerHTML={{ __html: inline(l) }} />);
      }
    }
    flushList();
    flushTable();
    return out;
  }, [text]);
  return <>{blocks}</>;
}

/* -------------------------------------------------------------- payments -- */

function Payments({ d, paid }: { d: GD; paid: number }) {
  const [adding, setAdding] = useState(false);
  const [blocked, setBlocked] = useState<{ message: string; blockers: Finding[]; paymentId: number } | null>(null);
  const scheduled = d.payments.filter((p) => p.status !== 'cancelled').reduce((s, p) => s + p.usd_amount, 0);
  const mismatch = Math.abs(scheduled - d.grant.usd_amount) > 1;

  const approve = async (pid: number) => {
    try {
      await api.post(`/payments/${pid}/approve`);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        setBlocked({ message: e.payload.message, blockers: e.payload.blockers ?? [], paymentId: pid });
      } else throw e;
    }
  };

  return (
    <div className="stack">
      {mismatch && (
        <Callout tone="crit">
          <strong>The schedule does not reconcile.</strong> Instalments total {usd(scheduled)} against a{' '}
          {usd(d.grant.usd_amount)} commitment.
        </Callout>
      )}

      <Card
        title="Payment schedule"
        sub={`${usd(paid)} of ${usd(d.grant.usd_amount)} disbursed`}
        actions={<Btn size="sm" onClick={() => setAdding(true)}><IconPlus size={13} /> Add instalment</Btn>}
        flush
      >
        <div className="table-wrap">
          <table className="t">
            <thead>
              <tr>
                <th>#</th><th>Scheduled</th><th className="num">Amount</th><th>Status</th>
                <th>Condition</th><th>Reference</th><th style={{ width: 190 }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {d.payments.map((p) => {
                const cond = p.condition_id ? d.conditions.find((c) => c.id === p.condition_id) : null;
                const open = cond?.status === 'open';
                return (
                  <tr key={p.id} className={open ? 'flagged-warn' : ''}>
                    <td>{p.installment_no}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {date(p.scheduled_date)}
                      {p.paid_date && <div className="t-sub">paid {date(p.paid_date)}</div>}
                    </td>
                    <td className="num">
                      {usd(p.usd_amount)}
                      {p.currency !== 'USD' && <div className="t-sub">{money(p.amount, p.currency)}</div>}
                    </td>
                    <td><StatusBadge status={p.status} label={titleCase(p.status)} /></td>
                    <td className="t-sub" style={{ maxWidth: 220 }}>
                      {cond ? (
                        <>
                          {cond.description}
                          <div><Badge tone={open ? 'warn' : 'good'}>{titleCase(cond.status)}</Badge></div>
                        </>
                      ) : p.condition_text ? p.condition_text : '—'}
                    </td>
                    <td className="t-mono">
                      {p.reference ?? '—'}
                      {p.reconciled_at && <div className="t-sub">reconciled</div>}
                    </td>
                    <td>
                      <div className="row" style={{ gap: 5 }}>
                        {['scheduled', 'pending_conditions'].includes(p.status) && (
                          <Btn size="sm" onClick={() => approve(p.id)}>Release</Btn>
                        )}
                        {['approved', 'submitted'].includes(p.status) && (
                          <Btn size="sm" variant="accent" onClick={() => api.post(`/payments/${p.id}/paid`, { reference: `${(p.method ?? 'ACH').toUpperCase()} ${Date.now().toString().slice(-8)}` })}>
                            Mark paid
                          </Btn>
                        )}
                        {p.status === 'paid' && !p.reconciled_at && (
                          <Btn size="sm" onClick={() => api.post(`/payments/${p.id}/reconcile`)}>Reconcile</Btn>
                        )}
                        {p.status === 'paid' && p.reconciled_at && <span className="t-sub">Closed</span>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={2}>Scheduled total</td>
                <td className="num" style={{ color: mismatch ? 'var(--crit-ink)' : undefined }}>{usd(scheduled)}</td>
                <td colSpan={4} />
              </tr>
            </tfoot>
          </table>
        </div>
      </Card>

      {adding && <AddPayment d={d} onClose={() => setAdding(false)} />}

      {blocked && (
        <Confirm
          title="This payment is held"
          sub={blocked.message}
          confirmLabel="Release anyway"
          tone="danger"
          requireReason
          reasonLabel="Why are you releasing it?"
          onConfirm={async (reason) => {
            await api.post(`/payments/${blocked.paymentId}/approve`, { force: true });
            await api.post('/communications', {
              grant_id: d.grant.id, org_id: d.organization.id, direction: 'outbound', channel: 'portal',
              subject: 'Payment released over a blocker', body: reason,
            });
          }}
          onClose={() => setBlocked(null)}
        >
          <div className="stack" style={{ gap: 8 }}>
            {blocked.blockers.map((b) => (
              <div key={b.id} className="callout crit">
                <div><strong>{b.title}</strong><div style={{ marginTop: 2 }}>{b.detail}</div></div>
              </div>
            ))}
          </div>
        </Confirm>
      )}
    </div>
  );
}

function AddPayment({ d, onClose }: { d: GD; onClose: () => void }) {
  const scheduled = d.payments.filter((p) => p.status !== 'cancelled').reduce((s, p) => s + p.amount, 0);
  const [amount, setAmount] = useState(String(Math.max(0, d.grant.amount - scheduled)));
  const [when, setWhen] = useState('');
  const [condId, setCondId] = useState('');

  return (
    <Modal
      title="Add an instalment"
      sub={`${money(d.grant.amount - scheduled, d.grant.currency)} of the commitment is unscheduled.`}
      onClose={onClose}
      footer={
        <>
          <Btn onClick={onClose}>Cancel</Btn>
          <Btn
            variant="primary"
            disabled={!when || !Number(amount)}
            onClick={async () => {
              await api.post(`/grants/${d.grant.id}/payments`, {
                amount: Number(amount), scheduled_date: when,
                condition_id: condId ? Number(condId) : null,
                condition_text: condId ? d.conditions.find((c) => String(c.id) === condId)?.description : null,
              });
              onClose();
            }}
          >
            Add
          </Btn>
        </>
      }
    >
      <div className="stack">
        <div className="grid grid-2">
          <Field label={`Amount (${d.grant.currency})`}>
            <input className="ctl" type="number" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
          <Field label="Scheduled date" hint="Weekends and US bank holidays are flagged automatically.">
            <input className="ctl" type="date" value={when} onChange={(e) => setWhen(e.target.value)} />
          </Field>
        </div>
        <Field label="Conditioned on" hint="Pick a condition and this instalment will be held until it is satisfied.">
          <select className="ctl" value={condId} onChange={(e) => setCondId(e.target.value)}>
            <option value="">No condition</option>
            {d.conditions.filter((c) => c.status === 'open').map((c) => (
              <option key={c.id} value={c.id}>{c.description}</option>
            ))}
          </select>
        </Field>
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------- reporting -- */

function Reporting({ d }: { d: GD }) {
  const [adding, setAdding] = useState(false);
  const today = new Date().toISOString().slice(0, 10);

  return (
    <div className="stack">
      <Card
        title="Deliverables"
        sub="What the grantee owes us, and where each one stands"
        actions={<Btn size="sm" onClick={() => setAdding(true)}><IconPlus size={13} /> Schedule a report</Btn>}
        flush
      >
        {d.deliverables.length ? (
          <div className="table-wrap">
            <table className="t">
              <thead>
                <tr><th>Deliverable</th><th>Kind</th><th>Due</th><th>Status</th><th>Review</th><th style={{ width: 230 }}>Action</th></tr>
              </thead>
              <tbody>
                {d.deliverables.map((x) => {
                  const late = x.due_date < today && !['received', 'under_review', 'accepted', 'waived'].includes(x.status);
                  return (
                    <tr key={x.id} className={late ? 'flagged' : ''}>
                      <td className="t-primary">{x.title}</td>
                      <td className="t-sub">{titleCase(x.kind)}</td>
                      <td style={{ whiteSpace: 'nowrap', color: late ? 'var(--crit-ink)' : undefined }}>
                        {date(x.due_date)}
                        {x.reminder_sent_at && <div className="t-sub">reminded {date(x.reminder_sent_at)}</div>}
                      </td>
                      <td><StatusBadge status={late ? 'overdue' : x.status} label={late ? 'Overdue' : titleCase(x.status)} /></td>
                      <td className="t-sub">
                        {x.received_at ? `received ${date(x.received_at)}` : '—'}
                        {x.reviewed_by && <div>{x.reviewed_by}, {date(x.reviewed_at)}</div>}
                        {x.review_note && <div style={{ color: 'var(--ink-2)', maxWidth: 260 }}>{x.review_note}</div>}
                      </td>
                      <td>
                        <div className="row" style={{ gap: 5, flexWrap: 'wrap' }}>
                          {['scheduled', 'requested'].includes(x.status) && (
                            <>
                              <Btn size="sm" onClick={() => api.post(`/deliverables/${x.id}/remind`)}><IconMail size={12} /> Remind</Btn>
                              <Btn size="sm" onClick={() => api.patch(`/deliverables/${x.id}`, { status: 'received' })}>Received</Btn>
                            </>
                          )}
                          {['received', 'under_review'].includes(x.status) && (
                            <Btn size="sm" variant="accent" onClick={() => api.patch(`/deliverables/${x.id}`, { status: 'accepted' })}>
                              <IconCheck size={12} /> Accept
                            </Btn>
                          )}
                          {x.status === 'accepted' && <span className="t-sub">Closed</span>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title="Nothing scheduled">
            An active grant with no reporting on the calendar will raise a finding.
          </Empty>
        )}
      </Card>

      <Card title="Grantee correspondence" sub="Every touch is logged against the grant" flush>
        {d.communications.length ? (
          <div className="table-wrap">
            <table className="t">
              <thead><tr><th>When</th><th>Direction</th><th>Subject</th></tr></thead>
              <tbody>
                {d.communications.map((c) => (
                  <tr key={c.id}>
                    <td className="t-sub" style={{ whiteSpace: 'nowrap' }}>{dateTime(c.occurred_at)}</td>
                    <td><Badge tone={c.direction === 'inbound' ? 'info' : 'plain'}>{titleCase(c.direction)} · {c.channel}</Badge></td>
                    <td>
                      <div className="t-primary">{c.subject}</div>
                      {c.body && <div className="t-sub">{c.body}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title="No correspondence logged" />
        )}
      </Card>

      {adding && <AddDeliverable grantId={d.grant.id} onClose={() => setAdding(false)} />}
    </div>
  );
}

function AddDeliverable({ grantId, onClose }: { grantId: number; onClose: () => void }) {
  const [kind, setKind] = useState('interim_narrative');
  const [title, setTitle] = useState('');
  const [due, setDue] = useState('');
  return (
    <Modal
      title="Schedule a report"
      onClose={onClose}
      footer={
        <>
          <Btn onClick={onClose}>Cancel</Btn>
          <Btn
            variant="primary"
            disabled={!title.trim() || !due}
            onClick={async () => {
              await api.post(`/grants/${grantId}/deliverables`, { kind, title, due_date: due });
              onClose();
            }}
          >
            Schedule
          </Btn>
        </>
      }
    >
      <div className="stack">
        <Field label="Kind">
          <select className="ctl" value={kind} onChange={(e) => { setKind(e.target.value); if (!title) setTitle(titleCase(e.target.value)); }}>
            {['interim_narrative', 'final_narrative', 'financial_report', 'er_report', 'metrics', 'audited_financials', 'receipt'].map((k) => (
              <option key={k} value={k}>{titleCase(k)}</option>
            ))}
          </select>
        </Field>
        <Field label="Title">
          <input className="ctl" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Interim narrative and cohort data" />
        </Field>
        <Field label="Due date" hint="Pick something the grantee can realistically hit — their fiscal calendar matters more than ours.">
          <input className="ctl" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ file -- */

function FileTab({ d }: { d: GD }) {
  return (
    <div className="grid grid-main">
      <Card title="Activity" sub="The audit trail for this grant" flush>
        <div style={{ padding: '14px 16px' }}>
          <div className="timeline">
            {d.activity.map((a) => (
              <div key={a.id} className="tl-item">
                <div>{a.summary}</div>
                <div className="tl-time">{a.actor} · {dateTime(a.at)} · {a.action}</div>
              </div>
            ))}
            {!d.activity.length && <Empty title="No activity recorded" />}
          </div>
        </div>
      </Card>

      <Card title="Documents" sub={`${d.documents.filter((x) => x.is_audit_evidence).length} marked as audit evidence`} flush>
        <div className="table-wrap">
          <table className="t">
            <thead><tr><th>Document</th><th>Type</th><th>Filed</th></tr></thead>
            <tbody>
              {d.documents.map((doc) => (
                <tr key={doc.id}>
                  <td>
                    <div className="t-primary">
                      {doc.is_audit_evidence && <span title="Audit evidence" style={{ color: 'var(--good-ink)', marginRight: 5 }}>●</span>}
                      {doc.title}
                    </div>
                    <div className="t-sub t-mono">{doc.filename}</div>
                  </td>
                  <td className="t-sub">{titleCase(doc.doc_type)}</td>
                  <td className="t-sub" style={{ whiteSpace: 'nowrap' }}>
                    {date(doc.uploaded_at)}
                    {doc.retention_until && <div>retain to {doc.retention_until.slice(0, 4)}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!d.documents.length && <Empty title="No documents filed" />}
      </Card>
    </div>
  );
}
