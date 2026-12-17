import { useMemo, useState } from 'react';
import { downloadUrl, useQuery } from '../lib/api';
import type { Finding } from '../lib/types';
import { Badge, Btn, Card, Empty, Loading, Segmented, Stat } from '../components/ui';
import { FindingList } from '../components/FindingRow';
import { IconDownload } from '../components/icons';

interface ComplianceData {
  findings: Finding[];
  counts: { blocker: number; warning: number; advisory: number; waived: number };
  catalog: { code: string; title: string; detail: string }[];
}

type View = 'blocker' | 'warning' | 'advisory' | 'waived' | 'all';

const THEMES: { id: string; label: string; codes: string[] }[] = [
  { id: 'money', label: 'Money movement', codes: ['PAY_BEFORE_EXECUTION', 'PAY_UNMET_CONDITION', 'SCHEDULE_MISMATCH', 'PAY_NON_BANKING_DAY', 'PAY_BEFORE_PERIOD', 'PAY_AFTER_PERIOD', 'PAY_UNRECONCILED'] },
  { id: 'diligence', label: 'Diligence', codes: ['DILIGENCE_MISSING', 'DILIGENCE_STALE', 'DILIGENCE_FAILED', 'ED_EXPIRING', 'NO_CHARITABLE_ROUTE', 'ER_TERMS_MISSING', 'ER_REPORT_NOT_SCHEDULED', 'FISCAL_SPONSOR_UNVERIFIED'] },
  { id: 'routing', label: 'Internal routing', codes: ['APPROVAL_OUTSTANDING', 'APPROVAL_SLA_BREACH', 'APPROVAL_CHANGES_REQUESTED', 'COI_UNCLEARED', 'DAF_RETURN_BENEFIT', 'SPONSORSHIP_UNREVIEWED'] },
  { id: 'reporting', label: 'Reporting', codes: ['REPORT_OVERDUE', 'REPORT_DUE_SOON', 'REPORT_UNREVIEWED', 'NO_REPORTING_SCHEDULED'] },
  { id: 'records', label: 'Records & lifecycle', codes: ['EXECUTED_DOC_MISSING', 'DETERMINATION_LETTER_MISSING', 'READY_TO_CLOSE', 'GRANT_OVERRUNNING', 'PIPELINE_STALLED', 'PUBLICITY_CONSENT_PENDING', 'BUDGET_OVERCOMMITTED', 'BUDGET_UNDERCOMMITTED'] },
];

export default function Compliance() {
  const { data, loading } = useQuery<ComplianceData>('/compliance');
  const [view, setView] = useState<View>('blocker');
  const [theme, setTheme] = useState<string>('all');

  const shown = useMemo(() => {
    if (!data) return [];
    let list = data.findings;
    if (view === 'waived') list = list.filter((f) => f.waived);
    else if (view === 'all') list = list.filter((f) => !f.waived);
    else list = list.filter((f) => !f.waived && f.severity === view);
    if (theme !== 'all') {
      const codes = THEMES.find((t) => t.id === theme)?.codes ?? [];
      list = list.filter((f) => codes.includes(f.code));
    }
    return list;
  }, [data, view, theme]);

  if (loading && !data) return <Loading rows={6} />;
  if (!data) return <Empty title="Could not load findings" />;

  const themeCounts = Object.fromEntries(
    THEMES.map((t) => [t.id, data.findings.filter((f) => !f.waived && t.codes.includes(f.code)).length]),
  );

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="page-head">
        <div className="page-head-text">
          <h1 className="page-title">Needs attention</h1>
          <p className="page-sub">
            {data.catalog.length} rules run continuously across the whole portfolio. Blockers stop a stage change
            or a disbursement until they are cleared or the risk is accepted in writing.
          </p>
        </div>
        <div className="page-actions">
          <a href={downloadUrl('/export/findings.csv')} download>
            <Btn><IconDownload size={14} /> Export</Btn>
          </a>
        </div>
      </div>

      <div className="grid grid-4">
        <Stat label="Blockers" value={data.counts.blocker} tone={data.counts.blocker ? 'crit' : undefined} note="Money and stage changes held" />
        <Stat label="Warnings" value={data.counts.warning} note="Will become blockers if ignored" />
        <Stat label="Advisories" value={data.counts.advisory} note="Housekeeping and opportunities" />
        <Stat label="Risks accepted" value={data.counts.waived} note="Dismissed with a written rationale" />
      </div>

      <div className="filters">
        <Segmented
          value={view}
          onChange={setView}
          options={[
            { value: 'blocker', label: `Blockers (${data.counts.blocker})` },
            { value: 'warning', label: `Warnings (${data.counts.warning})` },
            { value: 'advisory', label: `Advisories (${data.counts.advisory})` },
            { value: 'all', label: 'All open' },
            { value: 'waived', label: `Accepted (${data.counts.waived})` },
          ]}
        />
        <div className="spacer" />
        <select className="ctl" value={theme} onChange={(e) => setTheme(e.target.value)} aria-label="Filter by area">
          <option value="all">All areas</option>
          {THEMES.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label} ({themeCounts[t.id]})
            </option>
          ))}
        </select>
      </div>

      <Card flush>
        <FindingList findings={shown} />
      </Card>

      <Card title="Rule catalogue" sub="What the system watches for, and why" flush>
        <div className="table-wrap">
          <table className="t">
            <thead>
              <tr>
                <th style={{ width: 230 }}>Code</th>
                <th style={{ width: 240 }}>Rule</th>
                <th>What it catches</th>
                <th className="num">Open</th>
              </tr>
            </thead>
            <tbody>
              {data.catalog.map((c) => {
                const n = data.findings.filter((f) => f.code === c.code && !f.waived).length;
                return (
                  <tr key={c.code}>
                    <td className="t-mono">{c.code}</td>
                    <td className="t-primary">{c.title}</td>
                    <td style={{ color: 'var(--ink-2)' }}>{c.detail}</td>
                    <td className="num">{n > 0 ? <Badge tone="warn">{n}</Badge> : <span style={{ color: 'var(--ink-3)' }}>—</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
