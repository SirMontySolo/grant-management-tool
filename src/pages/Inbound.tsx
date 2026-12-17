/* --------------------------------------------------------------------------
   The inbound queue.

   What a grants manager needs from this screen, in order: who has been waiting
   too long, what cannot proceed and why, what is missing, and what is ready to
   be read. The score is a sorting aid, not a verdict — the screen says so
   where it shows one, because a number next to an organisation's name is the
   easiest thing in the world to start believing.
   -------------------------------------------------------------------------- */

import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, api } from '../lib/api';
import { date, dateTime, num, place, usd, usdShort } from '../lib/format';
import {
  Badge, Btn, Callout, Card, Drawer, Empty, Field, Loading, Modal, Stat, Tabs,
} from '../components/ui';
import { IconAlert, IconArrowRight, IconCheck, IconClock, IconMail, IconShield } from '../components/icons';
import type {
  AppScore, Application, ApplicationDetail, InboundQueue, OutreachDraft,
} from '../lib/types';

const BAND_TONE: Record<AppScore['band'], 'crit' | 'warn' | 'good' | 'neutral'> = {
  blocked: 'crit', weak: 'warn', incomplete: 'warn', ready: 'good', closed: 'neutral',
};

const ORG_TYPE: Record<string, string> = {
  public_charity: '501(c)(3)',
  fiscally_sponsored: 'Fiscally sponsored',
  foreign_charity: 'Foreign charity',
  government: 'Government',
  individual: 'Individual',
  for_profit: 'For-profit',
  unsure: 'Status unknown',
};

/* A bar that shows where the points came from, because the total on its own
   invites exactly the wrong kind of trust. */
function ScoreBar({ score }: { score: AppScore }) {
  if (score.band === 'closed') return null;
  return (
    <div className="score-bar" title={score.components.map((c) => `${c.label}: ${c.points}/${c.max}`).join(' · ')}>
      {score.components.map((c) => (
        <span
          key={c.key}
          className={`score-seg ${c.key}`}
          style={{ width: `${c.max}%` }}
        >
          <span style={{ width: `${(c.points / c.max) * 100}%` }} />
        </span>
      ))}
    </div>
  );
}

function GateRow({ g }: { g: { kind: string; label: string; note: string } }) {
  const Icon = g.kind === 'stop' ? IconAlert : g.kind === 'flag' ? IconClock : IconShield;
  return (
    <div className={`gate ${g.kind}`}>
      <Icon size={14} />
      <div>
        <div className="gate-label">{g.label}</div>
        <p className="gate-note">{g.note}</p>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------- the drawer */

function DraftCard({ d, onDone }: { d: OutreachDraft; onDone: () => void }) {
  const [body, setBody] = useState(d.body);
  const [subject, setSubject] = useState(d.subject);
  const [open, setOpen] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [why, setWhy] = useState('');
  const live = d.status === 'draft';

  return (
    <div className={`draft ${d.status}`}>
      <div className="draft-head">
        <div>
          <div className="draft-subject">{d.subject}</div>
          <div className="draft-meta">
            To {d.to_name} · drafted {dateTime(d.drafted_at)} by {d.drafted_by}
            {d.decided_by ? ` · ${d.status} by ${d.decided_by}` : ''}
          </div>
        </div>
        <Badge tone={live ? 'warn' : d.status === 'approved' ? 'good' : 'neutral'}>
          {live ? 'Waiting on you' : d.status}
        </Badge>
      </div>
      {d.reason && <p className="draft-reason">{d.reason}</p>}

      {open ? (
        <>
          <input className="ctl" value={subject} onChange={(e) => setSubject(e.target.value)} style={{ width: '100%', marginBottom: 8 }} />
          <textarea className="ctl draft-body" rows={14} value={body} onChange={(e) => setBody(e.target.value)} />
        </>
      ) : (
        <pre className="draft-body-read">{d.body}</pre>
      )}

      {live && (
        <div className="draft-actions">
          <Btn
            variant="primary"
            onClick={async () => {
              await api.post(`/outreach/${d.id}/approve`, open ? { subject, body } : {});
              onDone();
            }}
          >
            <IconMail size={13} /> {open && body !== d.body ? 'Send as edited' : 'Approve and send'}
          </Btn>
          <Btn onClick={() => setOpen((o) => !o)}>{open ? 'Stop editing' : 'Edit first'}</Btn>
          <Btn onClick={() => setDiscarding(true)}>Discard</Btn>
          <span className="draft-note">Nothing leaves the machine in this build; the send is recorded, not delivered.</span>
        </div>
      )}

      {discarding && (
      <Modal title="Discard this draft" onClose={() => setDiscarding(false)}>
        <Field label="Why?" hint="So the next person does not sit down and redraft the same message.">
          <textarea className="ctl" rows={4} value={why} onChange={(e) => setWhy(e.target.value)} style={{ width: '100%' }} />
        </Field>
        <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
          <Btn onClick={() => setDiscarding(false)}>Cancel</Btn>
          <Btn
            variant="primary"
            disabled={!why.trim()}
            onClick={async () => {
              await api.post(`/outreach/${d.id}/discard`, { reason: why.trim() });
              setDiscarding(false);
              onDone();
            }}
          >
            Discard
          </Btn>
        </div>
      </Modal>
      )}
    </div>
  );
}

function AppPanel({ id, onClose }: { id: number; onClose: () => void }) {
  const { data, refetch } = useQuery<ApplicationDetail>(`/applications/${id}`);
  const [tab, setTab] = useState('assess');
  const [moving, setMoving] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [override, setOverride] = useState('');
  const [problem, setProblem] = useState<{ message: string; gates?: { label: string }[] } | null>(null);

  if (!data) return <Drawer title="Loading" onClose={onClose}><Loading /></Drawer>;

  const a = data.application;
  const s = data.score;
  const stops = s.gates.filter((g) => g.kind === 'stop');
  const attached: string[] = (() => { try { return JSON.parse(a.attachments); } catch { return []; } })();
  const pending = data.drafts.filter((d) => d.status === 'draft');

  const move = async (to: string, extra: Record<string, unknown> = {}) => {
    setProblem(null);
    try {
      await api.post(`/applications/${a.id}/round`, { to, ...extra });
      setMoving(null);
      setReason('');
      setOverride('');
      refetch();
    } catch (e) {
      const p = (e as { payload?: { message: string; gates?: { label: string }[] } }).payload;
      setProblem(p ?? { message: 'That did not work.' });
    }
  };

  return (
    <Drawer title={a.org_name} onClose={onClose}>
      <div className="panel-head">
        <div>
          <div className="panel-title">{a.project_title}</div>
          <div className="panel-sub">
            {a.ref} · {ORG_TYPE[a.stated_org_type] ?? a.stated_org_type} · {place(a.country, a.city, a.state)} ·
            asked for {usd(a.amount_requested, { maximumFractionDigits: 0 })}
            {a.period_months ? ` over ${a.period_months} months` : ''}
          </div>
        </div>
        <Badge tone={BAND_TONE[s.band]}>{s.bandLabel}</Badge>
      </div>

      {a.waiting_days >= 21 && ['received', 'screening', 'shortlist', 'diligence'].includes(a.round) && (
        <Callout tone="warn">
          <strong>Waiting {a.waiting_days} days in {a.round}.</strong> They have heard nothing for
          three weeks. Whatever the answer turns out to be, they are owed one sooner than this.
        </Callout>
      )}

      <Tabs
        tabs={[
          { id: 'assess', label: 'Assessment' },
          { id: 'request', label: 'The request' },
          { id: 'outreach', label: 'Outreach', count: pending.length, critical: pending.length > 0 },
          { id: 'history', label: 'History' },
        ]}
        value={tab}
        onChange={setTab}
      />

      {tab === 'assess' && (
        <div className="stack" style={{ gap: 12 }}>
          {s.gates.length > 0 && (
            <Card title="Before anything else">
              <div className="stack" style={{ gap: 10 }}>
                {s.gates.map((g) => <GateRow key={g.code} g={g} />)}
              </div>
            </Card>
          )}

          <Card
            title={
              s.band === 'closed' ? 'How it was assessed'
                : s.band === 'blocked' ? 'How it would read if it could proceed'
                : `Readiness ${s.total} / 100`
            }
            sub="What this measures is whether the application can be assessed — not whether the work is worth funding. That judgement is a person's, made by reading it."
          >
            <div className="stack" style={{ gap: 13 }}>
              {s.components.map((c) => (
                <div key={c.key}>
                  <div className="row" style={{ justifyContent: 'space-between', gap: 10 }}>
                    <span style={{ fontSize: 12.5, fontWeight: 600 }}>{c.label}</span>
                    <span style={{ fontSize: 12, color: 'var(--ink-3)', fontVariantNumeric: 'tabular-nums' }}>
                      {c.points} / {c.max}
                    </span>
                  </div>
                  <p className="score-note">{c.note}</p>
                  {c.caveat && <p className="score-caveat">{c.caveat}</p>}
                </div>
              ))}
            </div>
          </Card>

          {/* Not shown when the applicant cannot be funded at all, and not
              once the application has been decided. Writing to a company to
              ask for its charity registration number — or to an organisation
              we declined five weeks ago to ask for its website — is precisely
              the wrong-footed email this screen exists to prevent. */}
          {s.gaps.length > 0
            && !s.gates.some((g) => g.code === 'INELIGIBLE_ENTITY')
            && !['declined', 'withdrawn', 'invited'].includes(a.round) && (
            <Card title={`Missing: ${s.gaps.length}`} sub="What we would have to go back and ask for.">
              <ul className="gap-list">
                {s.gaps.map((g) => <li key={g.key}>{g.ask}</li>)}
              </ul>
              <Btn
                onClick={async () => { await api.post(`/applications/${a.id}/draft`, { kind: 'request_info' }); refetch(); setTab('outreach'); }}
              >
                <IconMail size={13} /> Draft the ask
              </Btn>
            </Card>
          )}

          {s.headroom && (
            <Card title="Against the budget">
              <div className="grid grid-3">
                <Stat label="Allocated" value={usdShort(s.headroom.allocation)} note={a.program_area ?? s.programGuess ?? ''} />
                <Stat label="Still uncommitted" value={usdShort(s.headroom.remaining)} tone={s.headroom.remaining < a.amount_requested ? 'warn' : undefined} />
                <Stat label="Typical grant there" value={usdShort(s.headroom.typical)} />
              </div>
            </Card>
          )}
        </div>
      )}

      {tab === 'request' && (
        <div className="stack" style={{ gap: 12 }}>
          <Card title="In their words">
            <p className="app-summary">{a.summary}</p>
          </Card>
          <Card title="What they told us">
            <dl className="kv">
              <div><dt>Contact</dt><dd>{a.contact_name}{a.contact_role ? `, ${a.contact_role}` : ''} · {a.contact_email}</dd></div>
              <div><dt>Stated status</dt><dd>{ORG_TYPE[a.stated_org_type]}{a.stated_ein ? ` · EIN ${a.stated_ein}` : ''}</dd></div>
              {a.fiscal_sponsor_name && <div><dt>Fiscal sponsor</dt><dd>{a.fiscal_sponsor_name}</dd></div>}
              <div><dt>Annual budget</dt><dd>{a.annual_budget ? usd(a.annual_budget, { maximumFractionDigits: 0 }) : 'Not given'}</dd></div>
              <div><dt>Reaches</dt><dd>{a.population_served ?? 'Not given'}</dd></div>
              <div><dt>Website</dt><dd>{a.website ?? 'Not given'}</dd></div>
              <div><dt>Sent with it</dt><dd>{attached.length ? attached.join(', ') : 'Nothing'}</dd></div>
              <div><dt>Submitted</dt><dd>{date(a.submitted_at)}</dd></div>
            </dl>
            <p className="score-caveat" style={{ marginTop: 10 }}>
              Everything here is what the applicant said about themselves. None of it is verified
              until diligence runs.
            </p>
          </Card>
        </div>
      )}

      {tab === 'outreach' && (
        <div className="stack" style={{ gap: 12 }}>
          {data.drafts.length === 0 && <Empty title="Nothing drafted yet." />}
          {data.drafts.map((d) => <DraftCard key={d.id} d={d} onDone={refetch} />)}
        </div>
      )}

      {tab === 'history' && (
        <div className="timeline">
          {data.events.map((e) => (
            <div className="tl-item" key={e.id}>
              <div className="tl-dot" />
              <div className="tl-body">
                <div className="tl-summary">{e.summary}</div>
                {e.detail && <div className="tl-detail">{e.detail}</div>}
                <div className="tl-when">{e.actor} · {dateTime(e.at)}</div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ---------------------------------------------------- the decision */}
      {['received', 'screening', 'shortlist', 'diligence'].includes(a.round) && (
        <div className="panel-foot">
          {problem && (
            <Callout tone="crit">
              <strong>{problem.message}</strong>
              {problem.gates?.map((g) => <div key={g.label}>{g.label}</div>)}
              {stops.length > 0 && (
                <Field label="Advance anyway — why?" hint="Recorded against the application, and visible to whoever picks it up.">
                  <textarea className="ctl" rows={3} value={override} onChange={(e) => setOverride(e.target.value)} style={{ width: '100%' }} />
                </Field>
              )}
              {stops.length > 0 && (
                <Btn disabled={!override.trim()} onClick={() => move(moving ?? 'screening', { override_reason: override.trim() })}>
                  Advance with that reason
                </Btn>
              )}
            </Callout>
          )}
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            {data.nextRound && data.nextRound !== 'invited' && (
              <Btn variant="primary" onClick={() => { setMoving(data.nextRound); move(data.nextRound!); }}>
                <IconArrowRight size={13} /> Move to {data.rounds.find((r) => r.key === data.nextRound)?.label.toLowerCase()}
              </Btn>
            )}
            {a.round === 'diligence' && (
              <Btn
                variant="primary"
                onClick={async () => { await api.post(`/applications/${a.id}/convert`, {}); refetch(); }}
              >
                <IconCheck size={13} /> Convert to a grant
              </Btn>
            )}
            <Btn onClick={() => setMoving('declined')}>Decline</Btn>
          </div>
        </div>
      )}

      {a.grant_id && (
        <Callout tone="good">
          <strong>Converted.</strong> This application is now a grant in the pipeline. The organisation record was created
          from what the applicant told us, and nothing on it is verified until diligence runs.
        </Callout>
      )}

      {moving === 'declined' && (
      <Modal title={`Decline ${a.ref}`} onClose={() => setMoving(null)}>
        <Field
          label="Why?"
          hint="This goes into the draft that is written to the applicant, so put it in words you would be content for them to read."
        >
          <textarea className="ctl" rows={5} value={reason} onChange={(e) => setReason(e.target.value)} style={{ width: '100%' }} />
        </Field>
        <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
          <Btn onClick={() => setMoving(null)}>Cancel</Btn>
          <Btn variant="primary" disabled={!reason.trim()} onClick={() => move('declined', { reason: reason.trim() })}>
            Decline and draft the letter
          </Btn>
        </div>
      </Modal>
      )}
    </Drawer>
  );
}

/* --------------------------------------------------------------- the page */

export default function Inbound() {
  /* A finding on Needs attention links straight to the application it is
     about: ?app=<id> opens that drawer, and ?round=all widens the filter so
     a decided application is actually in the list when it does. */
  const [params, setParams] = useSearchParams();
  const [round, setRound] = useState<string>(params.get('round') ?? 'open');
  const [open, setOpen] = useState<number | null>(
    params.get('app') ? Number(params.get('app')) : null);
  const { data } = useQuery<InboundQueue>(`/applications${round === 'all' ? '' : `?round=${round}`}`);

  const rows = data?.applications ?? [];
  const sorted = useMemo(
    () => [...rows].sort((a, b) => b.waiting_days - a.waiting_days),
    [rows],
  );

  if (!data) return <Loading rows={6} />;
  const t = data.totals;

  const pick = (id: number | null) => {
    setOpen(id);
    const next = new URLSearchParams(params);
    if (id) next.set('app', String(id)); else next.delete('app');
    setParams(next, { replace: true });
  };

  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="page-head">
        <div className="page-head-text">
          <h1 className="page-title">Inbound</h1>
          <p className="page-sub">
            Requests that arrived through the public form. Each one is scored on whether it can
            be assessed — eligibility, which programme it lands in, whether the ask fits what is
            left, and whether it came with enough paper. Whether it is worth funding is still a
            person's judgement.
          </p>
        </div>
        <div className="page-actions">
          <Btn onClick={() => window.open('/apply', '_blank', 'noopener')}>See the public form</Btn>
        </div>
      </div>

      <div className="grid grid-5">
        <Stat
          label="Waiting too long"
          value={t.stale}
          tone={t.stale ? 'crit' : undefined}
          note="Three weeks or more without moving"
        />
        <Stat label="Open" value={t.open} note={`${usdShort(t.requested)} requested`} />
        <Stat label="Cannot proceed" value={t.blocked} tone={t.blocked ? 'warn' : undefined} note="Blocked on eligibility" />
        <Stat label="Missing documents" value={t.incomplete} note="Needs something from the applicant" />
        <Stat
          label="Letters to approve"
          value={t.pendingDrafts}
          tone={t.pendingDrafts ? 'warn' : undefined}
          note="Drafted, not sent"
        />
      </div>

      <div className="filters">
        <Tabs
          value={round}
          onChange={setRound}
          tabs={[
            { id: 'open', label: 'Open', count: t.open, critical: t.stale > 0 },
            ...data.rounds.map((r) => ({ id: r.key, label: r.label, count: data.counts[r.key] ?? 0 })),
            { id: 'all', label: 'Everything', count: Object.values(data.counts).reduce((a, b) => a + b, 0) },
          ]}
        />
      </div>

      {sorted.length === 0 ? (
        <Empty title="Nothing here.">No application is in this round.</Empty>
      ) : (
        <table className="t">
          <thead>
            <tr>
              <th>Applicant</th>
              <th>Programme</th>
              <th className="num">Asked</th>
              <th>Readiness</th>
              <th>Round</th>
              <th className="when">Waiting</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((a) => (
              <tr key={a.id} className="clickable" onClick={() => pick(a.id)}>
                <td>
                  <div className="cell-strong">{a.org_name}</div>
                  <div className="cell-sub">{a.ref} · {a.project_title}</div>
                </td>
                <td>
                  <div className="cell-sub">{a.program_area ?? <em>not chosen</em>}</div>
                  <div className="cell-sub">{ORG_TYPE[a.stated_org_type]}</div>
                </td>
                <td className="num">{usdShort(a.amount_requested)}</td>
                <td style={{ minWidth: 190 }}>
                  <div className="row" style={{ gap: 7, alignItems: 'center' }}>
                    <Badge tone={BAND_TONE[a.score.band]}>
                      {a.score.band === 'closed' ? 'Decided' : a.score.band === 'blocked' ? 'Blocked' : `${a.score.total}`}
                    </Badge>
                    <ScoreBar score={a.score} />
                  </div>
                  {a.score.gates.filter((g) => g.kind === 'stop').map((g) => (
                    <div className="cell-sub crit" key={g.code}>{g.label}</div>
                  ))}
                </td>
                <td><Badge tone="neutral">{data.rounds.find((r) => r.key === a.round)?.label ?? a.round}</Badge></td>
                <td className="when">
                  <span className={a.waiting_days >= 21 && ['received', 'screening', 'shortlist', 'diligence'].includes(a.round) ? 'crit' : undefined}>
                    {num(a.waiting_days)}d
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {open != null && <AppPanel id={open} onClose={() => pick(null)} />}
    </div>
  );
}
