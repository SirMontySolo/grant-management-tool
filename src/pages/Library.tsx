import { useState } from 'react';
import { downloadUrl, useQuery } from '../lib/api';
import { dateTime, titleCase } from '../lib/format';
import type { Activity } from '../lib/types';
import { Badge, Btn, Card, Empty, Loading, Modal, Segmented } from '../components/ui';
import { Markdown } from './GrantDetail';
import { IconDownload } from '../components/icons';

interface Template {
  id: number;
  code: string;
  name: string;
  version: string;
  description: string;
  applies_to: string;
  body: string;
  requires_legal_review: number;
  is_active: number;
  updated_at: string;
}

const EXPORTS = [
  ['grants', 'Grants register', 'Every grant with amounts, stage, period, coding and charitable route.'],
  ['payments', 'Disbursement register', 'Every instalment with status, reference, GL period and reconciliation state. This is the file Finance wants.'],
  ['deliverables', 'Reporting register', 'Every deliverable with due date, receipt date and who reviewed it.'],
  ['applications', 'Inbound register', 'Every application that came through the public form, with what the applicant told us, where it got to, and how many letters actually went out. Marked unverified throughout, because none of it is checked until diligence runs.'],
  ['employee-giving', 'Matched giving register', 'Every employee gift and volunteering claim, what the company matched, who decided it and on what basis — the file that supports the matching-gifts line in the annual report.'],
  ['findings', 'Open findings', 'The compliance queue, including accepted risks and their written rationale.'],
  ['audit-log', 'Full audit log', 'Every change made in the system, with actor and timestamp.'],
];

/* The selection criteria are stored as the shape the matcher reads
   ({"requires_er": true}); on screen they should read the way a grants manager
   would say them out loud, because this card is how someone decides which
   paper to put in front of Legal. */
const PHRASE: Record<string, string> = {
  'vehicle:direct': 'Paid direct',
  'vehicle:fiscal_sponsor': 'Via a fiscal sponsor',
  'vehicle:intermediary': 'Via an intermediary',
  'vehicle:daf': 'Via a donor-advised fund',
  'grant_type:general_operating': 'General operating',
  'grant_type:project_support': 'Project support',
  'grant_type:capacity_building': 'Capacity building',
  'grant_type:sponsorship': 'Sponsorship',
  'grant_type:research': 'Research',
  'org_type:public_charity': 'US public charities',
  'requires_er:true': 'Expenditure responsibility',
  'requires_ed:true': 'Equivalency determination',
  'international:true': 'Grantee outside the US',
};

function criteria(json?: string | null): string[] {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(json || '{}');
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const [k, v] of Object.entries(parsed)) {
    const values = Array.isArray(v) ? v : [v];
    const phrases = values.map((x) => PHRASE[`${k}:${String(x)}`] ?? `${titleCase(k)}: ${titleCase(String(x))}`);
    // Alternatives within one key are an "or"; separate keys are an "and", and
    // sit in separate chips. Only the first alternative keeps its capital, so
    // the chip reads as one phrase rather than a list of headings — unless the
    // word is an acronym ("US public charities"), which keeps its case.
    const joined = phrases
      .map((t, i) => (i === 0 || /^[A-Z][A-Z]/.test(t) ? t : t.charAt(0).toLowerCase() + t.slice(1)))
      .join(' or ');
    out.push(joined);
  }
  return out;
}

export default function Library() {
  const { data: templates, loading } = useQuery<Template[]>('/templates');
  const { data: activity } = useQuery<Activity[]>('/activity?limit=200');
  const [tab, setTab] = useState<'templates' | 'exports' | 'audit'>('templates');
  const [open, setOpen] = useState<Template | null>(null);

  if (loading && !templates) return <Loading rows={5} />;

  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="page-head">
        <div className="page-head-text">
          <h1 className="page-title">Library</h1>
          <p className="page-sub">
            Agreement templates, the registers an auditor or a finance partner will ask for, and the complete change
            log.
          </p>
        </div>
      </div>

      <div className="filters">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: 'templates', label: `Agreement templates (${templates?.length ?? 0})` },
            { value: 'exports', label: 'Registers & exports' },
            { value: 'audit', label: 'Audit log' },
          ]}
        />
      </div>

      {tab === 'templates' && (
        <div className="grid grid-2">
          {templates?.map((t) => (
            <Card
              key={t.id}
              title={t.name}
              sub={`${t.code} · v${t.version}`}
              actions={<Btn size="sm" onClick={() => setOpen(t)}>Read</Btn>}
            >
              <p style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-2)' }}>{t.description}</p>
              <div className="row row-wrap" style={{ marginTop: 11, gap: 6 }}>
                {t.requires_legal_review ? (
                  <Badge tone="warn">Legal review required</Badge>
                ) : (
                  <Badge tone="good">Self-serve</Badge>
                )}
                {criteria(t.applies_to).map((c) => (
                  <Badge key={c} tone="plain">{c}</Badge>
                ))}
              </div>
            </Card>
          ))}
        </div>
      )}

      {tab === 'exports' && (
        <Card flush>
          <div className="table-wrap">
            <table className="t">
              <thead><tr><th>Register</th><th>What it contains</th><th style={{ width: 130 }} /></tr></thead>
              <tbody>
                {EXPORTS.map(([slug, name, desc]) => (
                  <tr key={slug}>
                    <td className="t-primary">{name}</td>
                    <td style={{ color: 'var(--ink-2)' }}>{desc}</td>
                    <td>
                      <a href={downloadUrl(`/export/${slug}.csv`)} download>
                        <Btn size="sm"><IconDownload size={12} /> CSV</Btn>
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="card-foot">
            A per-grant audit pack — diligence, approvals, agreement, disbursements, reporting, documents and the
            full activity trail in one document — is on each grant's page.
          </div>
        </Card>
      )}

      {tab === 'audit' && (
        <Card title="Audit log" sub={`${activity?.length ?? 0} most recent entries`} flush>
          <div className="table-wrap">
            <table className="t">
              <thead><tr><th>When</th><th>Actor</th><th>Grant</th><th>Action</th><th>Summary</th></tr></thead>
              <tbody>
                {activity?.map((a) => (
                  <tr key={a.id}>
                    <td className="t-sub" style={{ whiteSpace: 'nowrap' }}>{dateTime(a.at)}</td>
                    <td>{a.actor}</td>
                    <td className="t-mono">{a.grant_number ?? '—'}</td>
                    <td><Badge tone="plain">{titleCase(a.action)}</Badge></td>
                    <td>{a.summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!activity?.length && <Empty title="No activity yet" />}
        </Card>
      )}

      {open && (
        <Modal
          title={open.name}
          sub={`${open.code} · version ${open.version} · last updated ${dateTime(open.updated_at)}`}
          wide
          onClose={() => setOpen(null)}
          footer={<Btn onClick={() => setOpen(null)}>Close</Btn>}
        >
          <div className="stack">
            {!!open.requires_legal_review && (
              <div className="callout warn">
                <div>This template must be reviewed by Legal before it is sent, every time.</div>
              </div>
            )}
            <div className="callout">
              <div>
                Merge fields in <code>{'{{braces}}'}</code> are filled from the grant record when you draft. Anything
                still in braces after drafting is missing from the grant and will be flagged before you can send.
              </div>
            </div>
            <div className="doc-preview prose">
              <Markdown text={open.body} />
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
