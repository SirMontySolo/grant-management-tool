import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, useQuery } from '../lib/api';
import { countOf, date, dateTime, titleCase } from '../lib/format';
import type {
  Agent, AgentNotification, AgentTask, BriefTurn, NotificationSettings, ScopeOption,
  TaskDetail, TaskEvent, TaskStatus,
} from '../lib/types';
import type { Tone } from '../components/ui';
import {
  Badge, Btn, Callout, Card, Confirm, Drawer, Empty, Field, KV, KVRow, Loading, Modal, Stat, Tabs,
} from '../components/ui';
import {
  IconAlert, IconCheck, IconClock, IconClose, IconMail, IconPlus, IconShield,
} from '../components/icons';
import { BriefChat } from '../components/BriefChat';

/* ---------------------------------------------------------------------------
   Agent tasks.

   The rest of this application rests on the premise that an agent may read
   anything and decide nothing. This page is where that premise is visible: a
   run's output is a list of PROPOSALS, each a described change with an Approve
   and a Decline beside it, and the count of what is waiting on a person is the
   most prominent number on the screen.
   --------------------------------------------------------------------------- */

const STATUS: Record<TaskStatus, { label: string; tone: Tone; note: string }> = {
  queued: { label: 'Queued', tone: 'neutral', note: 'Waiting to start' },
  running: { label: 'Running', tone: 'info', note: 'Working now' },
  needs_input: { label: 'Needs you', tone: 'crit', note: 'The agent has a question it will not guess at' },
  needs_review: { label: 'To review', tone: 'warn', note: 'Changes are prepared and waiting on your decision' },
  paused: { label: 'Paused', tone: 'neutral', note: 'Stopped by you' },
  succeeded: { label: 'Done', tone: 'good', note: 'Finished' },
  failed: { label: 'Failed', tone: 'crit', note: 'Could not finish' },
  cancelled: { label: 'Cancelled', tone: 'neutral', note: 'Stopped by you' },
  scheduled: { label: 'Scheduled', tone: 'plain', note: 'Standing job — runs on its own' },
};

const LIVE: TaskStatus[] = ['queued', 'running'];
const WAITING: TaskStatus[] = ['needs_input', 'needs_review'];

const StatusChip = ({ status }: { status: TaskStatus }) => {
  const s = STATUS[status] ?? STATUS.queued;
  return <Badge tone={s.tone} title={s.note}>{s.label}</Badge>;
};

function Progress({ t }: { t: AgentTask }) {
  if (!t.steps) return <span className="t-sub">—</span>;
  const pct = Math.round((t.steps_done / t.steps) * 100);
  return (
    <div className="prog" title={`${t.steps_done} of ${t.steps} steps`}>
      <div className="prog-track">
        <div className={`prog-fill${LIVE.includes(t.status) ? ' live' : ''}`} style={{ width: `${Math.max(pct, 3)}%` }} />
      </div>
      <span className="prog-text">{t.steps_done}/{t.steps}</span>
    </div>
  );
}

/** Which channels are on, readable without opening the task. */
function Channels({ t }: { t: AgentTask }) {
  const on = [
    t.notify_slack && { k: 'Slack', short: 'S', v: t.slack_channel },
    t.notify_email && { k: 'Email', short: 'E', v: t.email_to },
    t.notify_sms && { k: 'Text', short: 'T', v: t.sms_to },
  ].filter(Boolean) as { k: string; short: string; v?: string | null }[];
  if (!on.length) return <span className="t-sub">Off</span>;
  return (
    <span className="chan" title={on.map((c) => `${c.k}: ${c.v || 'your default'}`).join(' · ')}>
      {on.map((c) => <span key={c.k} className="chan-pill" aria-label={c.k}>{c.short}</span>)}
    </span>
  );
}

/* -------------------------------------------------------------------- page */

type View = 'active' | 'waiting' | 'scheduled' | 'done' | 'all';

export default function Tasks() {
  const [view, setView] = useState<View>('active');
  const [sel, setSel] = useState<number[]>([]);
  const [open, setOpen] = useState<number | null>(null);
  const [creating, setCreating] = useState<{ from?: AgentTask[] } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const { data, loading, refetch } = useQuery<{ tasks: AgentTask[]; totals: Record<string, number> }>('/agent-tasks');
  const tasks = useMemo(() => data?.tasks ?? [], [data]);
  const live = tasks.some((t) => LIVE.includes(t.status));

  // Poll only while something is actually moving.
  useEffect(() => {
    if (!live) return;
    const id = window.setInterval(refetch, 1500);
    return () => window.clearInterval(id);
  }, [live, refetch]);

  const active = useMemo(
    () => tasks.filter((t) => LIVE.includes(t.status) || WAITING.includes(t.status) || t.status === 'paused'),
    [tasks],
  );

  const shown = useMemo(() => {
    if (view === 'all') return tasks;
    if (view === 'active') return active;
    if (view === 'waiting') return tasks.filter((t) => WAITING.includes(t.status));
    if (view === 'scheduled') return tasks.filter((t) => t.status === 'scheduled');
    return tasks.filter((t) => ['succeeded', 'failed', 'cancelled'].includes(t.status));
  }, [tasks, active, view]);

  const selected = tasks.filter((t) => sel.includes(t.id));
  const toggle = (id: number) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  const bulk = async (action: 'pause' | 'resume' | 'cancel') => {
    await Promise.all(sel.map((id) => api.post(`/agent-tasks/${id}/${action}`).catch(() => null)));
    setSel([]);
    refetch();
  };

  const t = data?.totals ?? {};
  const needsYou = t.needs_you ?? 0;
  const decisions = t.awaiting_decisions ?? 0;

  if (loading && !data) return <Loading rows={6} />;

  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="page-head">
        <div className="page-head-text">
          <h1 className="page-title">Agent tasks</h1>
          <p className="page-sub">
            Work handed to an agent. Agents read the portfolio and prepare changes; nothing reaches a
            grant, a payment, a diligence record, an agreement or a colleague's matched gift until
            you approve it — and nothing is sent to anyone outside the company at all.
          </p>
        </div>
        <div className="page-actions">
          <Btn onClick={() => setSettingsOpen(true)}><IconMail size={14} /> Notifications</Btn>
          <Btn variant="primary" onClick={() => setCreating({})}><IconPlus size={14} /> New task</Btn>
        </div>
      </div>

      <div className="grid grid-5">
        <Stat label="Running" value={t.running ?? 0} note={live ? 'Updating live' : 'Nothing in flight'} />
        <Stat
          label="Waiting on you"
          value={needsYou}
          tone={needsYou > 0 ? 'crit' : undefined}
          note={`${decisions} decision${decisions === 1 ? '' : 's'} outstanding`}
        />
        <Stat label="Scheduled" value={t.scheduled ?? 0} note="Standing jobs" />
        <Stat label="Changes applied" value={t.changes_applied ?? 0} note="Every one approved by a person" />
        <Stat label="Finished" value={t.done ?? 0} note="Including cancelled" />
      </div>

      <div className="filters">
        <Tabs
          value={view}
          onChange={(v) => setView(v as View)}
          tabs={[
            { id: 'active', label: 'Active', count: active.length },
            { id: 'waiting', label: 'Waiting on you', count: needsYou, critical: needsYou > 0 },
            { id: 'scheduled', label: 'Scheduled', count: t.scheduled ?? 0 },
            { id: 'done', label: 'Finished', count: t.done ?? 0 },
            { id: 'all', label: 'All', count: tasks.length },
          ]}
        />
      </div>

      {sel.length > 0 && (
        <div className="bulkbar">
          <strong>{sel.length} selected</strong>
          <span className="t-sub">{[...new Set(selected.map((s) => s.agent_name))].join(' · ')}</span>
          <div className="spacer" />
          <Btn size="sm" variant="primary" onClick={() => setCreating({ from: selected })}>
            <IconPlus size={13} /> New task from selection
          </Btn>
          <Btn size="sm" onClick={() => bulk('pause')}>Pause</Btn>
          <Btn size="sm" onClick={() => bulk('resume')}>Resume</Btn>
          <Btn size="sm" variant="danger" onClick={() => bulk('cancel')}>Cancel</Btn>
          <Btn size="sm" variant="ghost" onClick={() => setSel([])} aria-label="Clear selection"><IconClose size={13} /></Btn>
        </div>
      )}

      <Card flush>
        <div className="table-wrap">
          <table className="t">
            <thead>
              <tr>
                <th style={{ width: 34 }}>
                  <input
                    type="checkbox"
                    aria-label="Select every task shown"
                    checked={shown.length > 0 && shown.every((x) => sel.includes(x.id))}
                    onChange={(e) => setSel(e.target.checked ? shown.map((x) => x.id) : [])}
                  />
                </th>
                <th>Task</th>
                <th>Agent</th>
                <th>Working on</th>
                <th>Status</th>
                <th style={{ width: 130 }}>Progress</th>
                <th>Waiting on you</th>
                <th>Notify</th>
                <th>Last activity</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((x) => {
                const owed = x.questions_open + x.proposals_pending;
                return (
                  <tr
                    key={x.id}
                    className={`clickable${sel.includes(x.id) ? ' picked' : ''}`}
                    onClick={() => setOpen(x.id)}
                  >
                    <td onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        aria-label={`Select ${x.task_number}`}
                        checked={sel.includes(x.id)}
                        onChange={() => toggle(x.id)}
                      />
                    </td>
                    <td>
                      <div className="t-primary">{x.title}</div>
                      <div className="t-sub">
                        {x.task_number}
                        {x.origin === 'selection' && ' · from a selection'}
                        {x.origin === 'schedule' && ' · scheduled run'}
                        {x.schedule ? ` · ${x.schedule}` : ''}
                      </div>
                    </td>
                    <td>
                      <div>{x.agent_name}</div>
                      <div className="t-sub">
                        {x.autonomy === 'auto' ? 'Applies low-risk changes' : 'You approve each change'}
                      </div>
                    </td>
                    <td className="t-sub">{x.scope_label}</td>
                    <td><StatusChip status={x.status} /></td>
                    <td><Progress t={x} /></td>
                    <td>
                      {owed > 0 ? (
                        <span className="row row-wrap" style={{ gap: 5 }}>
                          {x.questions_open > 0 && (
                            <Badge tone="crit" title="The agent will not proceed on this one without an answer">
                              <IconAlert size={11} /> {x.questions_open} question{x.questions_open === 1 ? '' : 's'}
                            </Badge>
                          )}
                          {x.proposals_pending > 0 && (
                            <Badge tone="warn" title="Prepared changes awaiting your approval">
                              <IconShield size={11} /> {x.proposals_pending} change{x.proposals_pending === 1 ? '' : 's'}
                            </Badge>
                          )}
                        </span>
                      ) : <span className="t-sub">—</span>}
                    </td>
                    <td><Channels t={x} /></td>
                    <td className="t-sub when">
                      {x.status === 'scheduled' && x.next_run_at
                        ? `next ${date(x.next_run_at)}`
                        : dateTime(x.last_event_at ?? x.created_at)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {!shown.length && (
          <Empty title={view === 'waiting' ? 'Nothing is waiting on you' : 'No tasks here'}>
            {view === 'active'
              ? 'Hand something to an agent and it will appear here while it works.'
              : 'Try another tab.'}
          </Empty>
        )}
      </Card>

      {open !== null && (
        <TaskPanel
          id={open}
          onClose={() => setOpen(null)}
          onDerive={(task) => { setOpen(null); setCreating({ from: [task] }); }}
        />
      )}
      {creating && (
        <NewTask
          from={creating.from}
          onClose={() => setCreating(null)}
          onDone={(id) => { setCreating(null); setSel([]); setOpen(id); }}
        />
      )}
      {settingsOpen && <NotificationDefaults onClose={() => setSettingsOpen(false)} />}
    </div>
  );
}

/* ------------------------------------------------------------------ drawer */

function TaskPanel({ id, onClose, onDerive }: { id: number; onClose: () => void; onDerive: (t: AgentTask) => void }) {
  const { data, loading, refetch } = useQuery<TaskDetail>(`/agent-tasks/${id}`);
  const [tab, setTab] = useState('timeline');
  const [draft, setDraft] = useState('');
  const [confirmAll, setConfirmAll] = useState(false);
  const task = data?.task;
  const liveNow = !!task && LIVE.includes(task.status);

  useEffect(() => {
    if (!liveNow) return;
    const t = window.setInterval(refetch, 1200);
    return () => window.clearInterval(t);
  }, [liveNow, refetch]);

  if (!task || !data) {
    return <Drawer title="Task" onClose={onClose}>{loading ? <Loading /> : <Empty title="Not found" />}</Drawer>;
  }

  const events = data.events;
  const openQuestion = events.find((e) => e.kind === 'question' && e.status === 'open');
  const proposals = events.filter((e) => e.kind === 'proposal');
  const pending = proposals.filter((e) => e.status === 'pending');

  const send = async () => {
    const body = draft.trim();
    if (!body) return;
    setDraft('');
    await api.post(`/agent-tasks/${id}/message`, { body });
    refetch();
  };

  const control = async (action: string) => { await api.post(`/agent-tasks/${id}/${action}`); refetch(); };

  return (
    <Drawer
      title={<span className="row" style={{ gap: 8 }}>{task.title} <StatusChip status={task.status} /></span>}
      sub={`${task.task_number} · ${task.agent_name} · ${task.scope_label} · opened by ${task.created_by}`}
      onClose={onClose}
      footer={
        <>
          <Btn size="sm" onClick={() => onDerive(task)}><IconPlus size={13} /> New task from this</Btn>
          <Btn size="sm" onClick={() => control('rerun')}>Re-run</Btn>
          {['running', 'queued', 'needs_input', 'needs_review'].includes(task.status) && (
            <Btn size="sm" onClick={() => control('pause')}>Pause</Btn>
          )}
          {task.status === 'paused' && <Btn size="sm" variant="primary" onClick={() => control('resume')}>Resume</Btn>}
          <div className="spacer" />
          {!['succeeded', 'cancelled'].includes(task.status) && (
            <Btn size="sm" variant="danger" onClick={() => control('cancel')}>Cancel task</Btn>
          )}
        </>
      }
    >
      <div className="stack" style={{ gap: 12 }}>
        {task.result_summary && (
          <Callout tone={task.status === 'failed' ? 'crit' : task.status === 'succeeded' ? 'good' : 'warn'}>
            {task.result_summary}
          </Callout>
        )}
        {task.instruction && <div className="quote">“{task.instruction}” — {task.created_by}</div>}

        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            { id: 'timeline', label: 'Timeline', count: events.length },
            { id: 'changes', label: 'Changes', count: pending.length, critical: pending.length > 0 },
            { id: 'notify', label: 'Notifications' },
            { id: 'about', label: 'Setup' },
          ]}
        />

        {tab === 'timeline' && (
          <>
            <div className="timeline">
              {events.map((e) => <EventRow key={e.id} e={e} onChange={refetch} />)}
            </div>

            <div className="talkbox">
              <textarea
                className="ctl"
                value={draft}
                rows={openQuestion ? 3 : 2}
                placeholder={openQuestion ? 'Answer the agent…' : 'Send the agent a note…'}
                onChange={(ev) => setDraft(ev.target.value)}
                onKeyDown={(ev) => { if (ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey)) send(); }}
              />
              <div className="row" style={{ justifyContent: 'space-between', marginTop: 7 }}>
                <span className="hint">
                  {openQuestion ? 'This answers the open question and the task carries on.' : '⌘↵ to send'}
                </span>
                <Btn size="sm" variant="primary" disabled={!draft.trim()} onClick={send}>
                  {openQuestion ? 'Answer' : 'Send'}
                </Btn>
              </div>
            </div>
          </>
        )}

        {tab === 'changes' && (
          <div className="stack" style={{ gap: 10 }}>
            {pending.length > 1 && (
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <span className="t-sub">{pending.length} changes prepared and waiting</span>
                <Btn size="sm" variant="primary" onClick={() => setConfirmAll(true)}>Approve all {pending.length}</Btn>
              </div>
            )}
            {proposals.map((e) => <ProposalCard key={e.id} e={e} onChange={refetch} />)}
            {!proposals.length && (
              <Empty title="No changes proposed">This run did not find anything that needed changing.</Empty>
            )}
          </div>
        )}

        {tab === 'notify' && <NotifyTab task={task} notifications={data.notifications} onChange={refetch} />}

        {tab === 'about' && (
          <div className="stack" style={{ gap: 12 }}>
            <Card title={data.agent?.name ?? task.agent_key} sub="What this agent does">
              <p className="prose" style={{ margin: 0 }}>{data.agent?.detail ?? data.agent?.summary}</p>
              <div className="row row-wrap" style={{ gap: 6, marginTop: 10 }}>
                {(data.agent?.writes ?? []).map((w) => <Badge key={w} tone="plain">writes {w}</Badge>)}
              </div>
            </Card>

            <Card title="Setup">
              <KV>
                <KVRow k="Autonomy">
                  {task.autonomy === 'auto'
                    ? 'Applies its own low-risk changes. Payments, grant stages, diligence, agreements and matched gifts still stop for you.'
                    : 'Every change waits for your approval.'}
                </KVRow>
                <KVRow k="Schedule">
                  {task.schedule
                    ? `${titleCase(task.schedule)}${task.next_run_at ? ` · next ${dateTime(task.next_run_at)}` : ''}`
                    : 'One-off'}
                </KVRow>
                <KVRow k="Opened">{dateTime(task.created_at)} by {task.created_by}</KVRow>
                {task.started_at && <KVRow k="Started">{dateTime(task.started_at)}</KVRow>}
                {task.finished_at && <KVRow k="Finished">{dateTime(task.finished_at)}</KVRow>}
                <KVRow k="Changes applied">{task.changes_applied}</KVRow>
                {data.parent && <KVRow k="Built from">{data.parent.task_number} · {data.parent.title}</KVRow>}
              </KV>
            </Card>

            <Card title="In scope" sub={task.scope_label ?? ''} flush>
              <ul className="plain-list">
                {data.scope.map((s) => (
                  <li key={s.id}>{s.to ? <Link to={s.to} onClick={onClose}>{s.label}</Link> : s.label}</li>
                ))}
                {!data.scope.length && <li className="t-sub">Nothing in scope.</li>}
              </ul>
            </Card>

            {!!data.runs.length && (
              <Card title="Runs" sub="Each firing of this schedule" flush>
                <ul className="plain-list">
                  {data.runs.map((r) => (
                    <li key={r.id}>
                      <span className="t-sub">{dateTime(r.created_at)}</span> · {r.task_number} · {STATUS[r.status].label}
                      {r.result_summary ? ` — ${r.result_summary}` : ''}
                    </li>
                  ))}
                </ul>
              </Card>
            )}
          </div>
        )}
      </div>

      {confirmAll && (
        <Confirm
          title={`Approve all ${pending.length} changes?`}
          sub="Each one is applied to the record and logged against your name."
          confirmLabel="Approve all"
          onClose={() => setConfirmAll(false)}
          onConfirm={async () => { await api.post(`/agent-tasks/${id}/approve-all`); refetch(); }}
        >
          <ul className="plain-list">{pending.map((p) => <li key={p.id}>{p.body}</li>)}</ul>
        </Confirm>
      )}
    </Drawer>
  );
}

function EventRow({ e, onChange }: { e: TaskEvent; onChange: () => void }) {
  const [show, setShow] = useState(false);
  const stepCls = e.kind === 'step' ? ` s-${e.status ?? 'pending'}` : '';
  return (
    <div className={`tl-item ev ${e.kind}${stepCls}${e.role === 'human' ? ' human' : ''}`}>
      <div className="ev-line">
        {e.kind === 'question' && (
          <Badge tone={e.status === 'open' ? 'crit' : 'neutral'}>
            {e.status === 'open' ? 'Question' : 'Answered'}
          </Badge>
        )}
        {e.kind === 'proposal' && (
          <Badge tone={e.status === 'pending' ? 'warn' : e.status === 'approved' ? 'good' : 'neutral'}>
            {e.status === 'pending' ? 'Proposed' : titleCase(e.status ?? '')}
          </Badge>
        )}
        {e.role === 'human' && <Badge tone="info">You</Badge>}
        <span className="ev-body">{e.body}</span>
        {e.kind === 'step' && e.status === 'pending' && <span className="t-sub">waiting</span>}
      </div>
      {e.detail && (
        <>
          <button type="button" className="linkish" onClick={() => setShow(!show)}>
            {show ? 'Hide detail' : 'Detail'}
          </button>
          {show && <pre className="ev-detail">{e.detail}</pre>}
        </>
      )}
      {e.kind === 'proposal' && e.status === 'pending' && <ProposalActions e={e} onChange={onChange} />}
      <div className="tl-time">
        {dateTime(e.at)}
        {e.decided_by ? ` · ${e.decided_by}` : ''}
        {e.kind === 'question' && e.decision_note ? ` · “${e.decision_note}”` : ''}
      </div>
    </div>
  );
}

function ProposalActions({ e, onChange }: { e: TaskEvent; onChange: () => void }) {
  const [reject, setReject] = useState(false);
  const decide = async (approve: boolean, note?: string) => {
    await api.post(`/agent-tasks/events/${e.id}/decide`, { approve, note });
    onChange();
  };
  return (
    <>
      <div className="row" style={{ gap: 6, marginTop: 7 }}>
        <Btn size="sm" variant="primary" onClick={() => decide(true)}><IconCheck size={12} /> Approve</Btn>
        <Btn size="sm" onClick={() => setReject(true)}>Decline</Btn>
      </div>
      {reject && (
        <Confirm
          title="Decline this change?"
          sub={e.body}
          confirmLabel="Decline"
          tone="danger"
          requireReason
          reasonLabel="Why"
          reasonHint="Kept on the task, so the next person knows why it was left."
          onClose={() => setReject(false)}
          onConfirm={(note) => decide(false, note)}
        />
      )}
    </>
  );
}

function ProposalCard({ e, onChange }: { e: TaskEvent; onChange: () => void }) {
  return (
    <div className={`prop-card ${e.status ?? 'pending'}`}>
      <div className="row row-wrap" style={{ justifyContent: 'space-between', gap: 10, alignItems: 'flex-start' }}>
        <strong style={{ flex: 1, minWidth: 180 }}>{e.body}</strong>
        <Badge tone={e.status === 'pending' ? 'warn' : e.status === 'approved' ? 'good' : 'neutral'}>
          {e.status === 'pending' ? 'Waiting on you' : titleCase(e.status ?? '')}
        </Badge>
      </div>
      {e.detail && <pre className="ev-detail">{e.detail}</pre>}
      {!!e.action?.ops?.length && (
        <div className="row row-wrap" style={{ gap: 6, marginTop: 8 }}>
          {e.action.ops.map((o, i) => (
            <Badge key={i} tone="plain">{o.op === 'insert' ? 'adds a row to' : 'updates'} {o.table}</Badge>
          ))}
        </div>
      )}
      {e.status === 'pending' ? (
        <ProposalActions e={e} onChange={onChange} />
      ) : (
        <div className="t-sub" style={{ marginTop: 8 }}>
          {titleCase(e.status ?? '')} by {e.decided_by} · {dateTime(e.decided_at ?? e.at)}
          {e.decision_note ? ` — ${e.decision_note}` : ''}
        </div>
      )}
    </div>
  );
}

/* ----------------------------------------------------------- notifications */

const EVENTS: [string, string][] = [
  ['started', 'When it starts'],
  ['needs_input', 'When it has a question'],
  ['needs_review', 'When changes are waiting'],
  ['finished', 'When it finishes'],
  ['failed', 'If it fails'],
];

interface NotifyForm {
  notify_slack: boolean; slack_channel: string;
  notify_email: boolean; email_to: string;
  notify_sms: boolean; sms_to: string;
  notify_on: string[];
}

const CHANNELS: {
  key: 'slack' | 'email' | 'sms';
  label: string;
  flag: 'notify_slack' | 'notify_email' | 'notify_sms';
  field: 'slack_channel' | 'email_to' | 'sms_to';
  placeholder: string;
}[] = [
  { key: 'slack', label: 'Slack', flag: 'notify_slack', field: 'slack_channel', placeholder: '#grants-ops' },
  { key: 'email', label: 'Email', flag: 'notify_email', field: 'email_to', placeholder: 'you@example.com' },
  { key: 'sms', label: 'Text message', flag: 'notify_sms', field: 'sms_to', placeholder: '+1 415 555 0168' },
];

function NotifyTab({ task, notifications, onChange }: { task: AgentTask; notifications: AgentNotification[]; onChange: () => void }) {
  const [local, setLocal] = useState<NotifyForm>({
    notify_slack: !!task.notify_slack, slack_channel: task.slack_channel ?? '',
    notify_email: !!task.notify_email, email_to: task.email_to ?? '',
    notify_sms: !!task.notify_sms, sms_to: task.sms_to ?? '',
    notify_on: task.notify_on,
  });
  const [saved, setSaved] = useState(false);

  const save = async (patch: Partial<NotifyForm>) => {
    const next = { ...local, ...patch };
    setLocal(next);
    await api.patch(`/agent-tasks/${task.id}/notifications`, next);
    setSaved(true);
    window.setTimeout(() => setSaved(false), 1600);
    onChange();
  };

  const toggleEvent = (k: string) =>
    save({ notify_on: local.notify_on.includes(k) ? local.notify_on.filter((x) => x !== k) : [...local.notify_on, k] });

  return (
    <div className="stack" style={{ gap: 12 }}>
      <Card title="Where this task reaches you" sub={saved ? 'Saved' : 'Leave a destination empty to use your default'}>
        {CHANNELS.map((c) => (
          <div key={c.key} className={`notify-row${local[c.flag] ? ' on' : ''}`}>
            <label className="toggle">
              <input
                type="checkbox"
                checked={local[c.flag]}
                onChange={(e) => save({ [c.flag]: e.target.checked } as Partial<NotifyForm>)}
              />
              <strong>{c.label}</strong>
            </label>
            <input
              className="ctl"
              placeholder={c.placeholder}
              aria-label={`${c.label} destination`}
              value={local[c.field]}
              disabled={!local[c.flag]}
              onChange={(e) => setLocal({ ...local, [c.field]: e.target.value })}
              onBlur={() => save({})}
            />
            <Btn
              size="sm"
              disabled={!local[c.flag]}
              onClick={() => api.post(`/agent-tasks/${task.id}/notifications/test`, { channel: c.key }).then(onChange)}
            >
              Send test
            </Btn>
          </div>
        ))}
      </Card>

      <Card title="Tell me" sub="Which moments are worth an interruption">
        <div className="row row-wrap" style={{ gap: 14 }}>
          {EVENTS.map(([k, label]) => (
            <label key={k} className="toggle">
              <input type="checkbox" checked={local.notify_on.includes(k)} onChange={() => toggleEvent(k)} />
              {label}
            </label>
          ))}
        </div>
      </Card>

      <Card
        title="Sent"
        sub="Nothing leaves this machine in this build — this is the record of what would have gone out"
        flush
      >
        <div className="table-wrap">
          <table className="t">
            <thead><tr><th className="when">When</th><th>Channel</th><th>To</th><th>Message</th></tr></thead>
            <tbody>
              {notifications.map((n) => (
                <tr key={n.id}>
                  <td className="t-sub when">{dateTime(n.at)}</td>
                  <td><Badge tone="plain">{n.channel === 'sms' ? 'Text' : titleCase(n.channel)}</Badge></td>
                  <td className="t-sub">{n.target}</td>
                  <td>{n.subject}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!notifications.length && <Empty title="Nothing sent yet" />}
      </Card>
    </div>
  );
}

function NotificationDefaults({ onClose }: { onClose: () => void }) {
  const { data } = useQuery<NotificationSettings>('/notification-settings');
  const { data: log } = useQuery<AgentNotification[]>('/agent-notifications');
  const [form, setForm] = useState<NotificationSettings | null>(null);
  const v = form ?? data;

  useEffect(() => { if (data && !form) setForm(data); }, [data, form]);

  if (!v) return <Modal title="Notifications" onClose={onClose}><Loading /></Modal>;

  const set = (patch: Partial<NotificationSettings>) => setForm({ ...v, ...patch });
  const save = async () => { await api.patch('/notification-settings', v); onClose(); };

  const rows: {
    label: string;
    on: 'slack_enabled' | 'email_enabled' | 'sms_enabled';
    to: 'slack_channel' | 'email_to' | 'sms_to';
    placeholder: string;
  }[] = [
    { label: 'Slack', on: 'slack_enabled', to: 'slack_channel', placeholder: '#grants-ops' },
    { label: 'Email', on: 'email_enabled', to: 'email_to', placeholder: 'you@example.com' },
    { label: 'Text message', on: 'sms_enabled', to: 'sms_to', placeholder: '+1 415 555 0168' },
  ];

  return (
    <Modal
      title="Notification defaults"
      sub="Where agent tasks reach you unless a task says otherwise. Nothing leaves this machine in this build."
      onClose={onClose}
      footer={<><Btn onClick={onClose}>Cancel</Btn><Btn variant="primary" onClick={save}>Save</Btn></>}
    >
      <div className="stack" style={{ gap: 12 }}>
        <div>
          {rows.map((r) => (
            <div key={r.label} className={`notify-row${v[r.on] ? ' on' : ''}`}>
              <label className="toggle">
                <input
                  type="checkbox"
                  checked={!!v[r.on]}
                  onChange={(e) => set({ [r.on]: e.target.checked ? 1 : 0 })}
                />
                <strong>{r.label}</strong>
              </label>
              <input
                className="ctl"
                placeholder={r.placeholder}
                aria-label={`${r.label} destination`}
                value={v[r.to] ?? ''}
                onChange={(e) => set({ [r.to]: e.target.value })}
              />
            </div>
          ))}
        </div>

        <div className="grid grid-2">
          <Field label="Quiet from" hint="Outside a question, nothing is sent after this hour">
            <input className="ctl" type="time" value={v.quiet_from ?? ''} onChange={(e) => set({ quiet_from: e.target.value })} />
          </Field>
          <Field label="Quiet until">
            <input className="ctl" type="time" value={v.quiet_to ?? ''} onChange={(e) => set({ quiet_to: e.target.value })} />
          </Field>
        </div>

        <Card title="Recently sent" flush>
          <ul className="plain-list">
            {(log ?? []).slice(0, 8).map((n) => (
              <li key={n.id}>
                <span className="t-sub">{dateTime(n.at)}</span> · {n.channel === 'sms' ? 'Text' : titleCase(n.channel)}
                {' '}to {n.target} — {n.subject}
              </li>
            ))}
            {!log?.length && <li className="t-sub">Nothing yet.</li>}
          </ul>
        </Card>
      </div>
    </Modal>
  );
}

/* ---------------------------------------------------------------- new task */

function NewTask({ from, onClose, onDone }: { from?: AgentTask[]; onClose: () => void; onDone: (id: number) => void }) {
  const derived = !!from?.length;
  const { data: agents } = useQuery<Agent[]>('/agents');

  const [agentKey, setAgentKey] = useState<string | null>(from?.length ? from[0].agent_key : null);
  const [picked, setPicked] = useState<number[]>([]);
  const [title, setTitle] = useState('');
  const [instruction, setInstruction] = useState('');
  const [autonomy, setAutonomy] = useState<'approve' | 'auto'>('approve');
  const [schedule, setSchedule] = useState('');
  const [notify, setNotify] = useState({ slack: true, email: true, sms: false });
  const [includeSuggested, setIncludeSuggested] = useState(derived);
  const [keepAll, setKeepAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [brief, setBrief] = useState<BriefTurn[]>([]);
  // Which agent the selection below has been settled for. The briefing must
  // not open before this, or it would read the portfolio with nothing ticked
  // and tell the person there is nothing to talk about.
  const [primed, setPrimed] = useState<string | null>(null);

  const agent = agents?.find((a) => a.key === agentKey);
  const mixed = (from ?? []).filter((t) => t.agent_key !== agentKey);
  const { data: scope } = useQuery<{ agent: Agent; options: ScopeOption[] }>(agentKey ? `/agents/${agentKey}/scope` : null);
  // useQuery keeps the previous agent's options while the next load is in
  // flight, so wait for the response that actually belongs to this agent
  // before letting it brief anyone on a selection that is not theirs.
  const scopeReady = !!agentKey && scope?.agent?.key === agentKey;
  const options = useMemo(() => scope?.options ?? [], [scope]);

  // The scope a derived task would actually get. The server works this out the
  // same way — carried across, then tested against the portfolio as it stands —
  // so mirroring it here lets the agent brief on the real set, and lets the
  // count be shown before anyone presses the button.
  const derivedScope = useMemo(() => {
    if (!derived || !agentKey) return [];
    const carried = [...new Set((from ?? [])
      .filter((t) => t.agent_key === agentKey)
      .flatMap((t) => t.scope_ids))];
    const outstanding = new Set(options.map((o) => o.id));
    let out = keepAll ? carried : carried.filter((id) => outstanding.has(id));
    if (includeSuggested) out = [...new Set([...out, ...outstanding])];
    return out;
  }, [derived, agentKey, from, options, keepAll, includeSuggested]);

  // Pre-tick what the agent says is outstanding, plus whatever was carried in
  // from the tasks this one is being built from.
  useEffect(() => {
    if (!agentKey || !scope || !agent) return;
    const carried = new Set((from ?? []).filter((t) => t.agent_key === agentKey).flatMap((t) => t.scope_ids));
    const auto = options.filter((o) => carried.has(o.id) || (!derived && o.urgent)).map((o) => o.id);
    setPicked(auto.length ? auto : options.map((o) => o.id));
    setTitle(derived ? `${agent.name} — follow-up` : agent.name);
    setAutonomy(agent.default_autonomy);
    setPrimed(agentKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentKey, scope]);

  const create = async () => {
    if (!agentKey) return;
    setBusy(true);
    setErr(null);
    const notifyPayload = {
      slack: notify.slack, email: notify.email, sms: notify.sms,
      on: 'needs_input,needs_review,finished',
    };
    // What was agreed before the run belongs on the run.
    const briefing = brief.map((t) => ({ role: t.role, body: t.body }));
    try {
      const made = derived
        ? await api.post<AgentTask>('/agent-tasks/derive', {
          task_ids: from!.map((t) => t.id),
          agent_key: agentKey,
          title,
          instruction,
          autonomy,
          schedule: schedule || null,
          include_suggested: includeSuggested,
          keep_all: keepAll,
          notify: notifyPayload,
          briefing,
        })
        : await api.post<AgentTask>('/agent-tasks', {
          agent_key: agentKey,
          title,
          instruction,
          autonomy,
          schedule: schedule || null,
          scope_ids: picked,
          notify: notifyPayload,
          briefing,
        });
      onDone(made.id);
    } catch (e) {
      const payload = (e as { payload?: { message?: string } }).payload;
      setErr(payload?.message ?? (e as Error).message ?? 'Could not create the task.');
      setBusy(false);
    }
  };

  return (
    <Modal
      wide
      title={derived ? 'New task from selection' : 'New agent task'}
      sub={derived
        ? `Built from ${from!.map((t) => t.task_number).join(', ')} — only what is still outstanding is carried across.`
        : 'Choose what to hand off, and what the agent may do on its own.'}

      onClose={onClose}
      footer={
        <>
          <Btn onClick={onClose}>Cancel</Btn>
          <Btn variant="primary" disabled={!agentKey || busy || (!derived && !picked.length)} onClick={create}>
            {busy
              ? 'Starting…'
              : `Run on ${countOf(derived ? derivedScope.length : picked.length, agent?.scope_noun ?? 'items')}`}
          </Btn>
        </>
      }
    >
      <div className="stack" style={{ gap: 12 }}>
        {err && <Callout tone="crit">{err}</Callout>}

        <div className="agent-grid">
          {(agents ?? []).map((a) => (
            <button
              key={a.key}
              type="button"
              className={`agent-card${agentKey === a.key ? ' on' : ''}`}
              onClick={() => { setPrimed(null); setAgentKey(a.key); }}
            >
              <span className="agent-card-head">
                <strong>{a.name}</strong>
                {!!a.suggested_count && (
                  <Badge tone="warn" title={`${a.suggested_count} ${a.scope_noun} look like they need this agent`}>
                    {a.suggested_count} to do
                  </Badge>
                )}
              </span>
              <span className="t-sub">{a.summary}</span>
            </button>
          ))}
        </div>

        {agent && (
        <div className="brief-split">
        {scopeReady && primed === agent.key && (
          <BriefChat
            key={agent.key}
            agent={agent}
            ids={derived ? derivedScope : picked}
            onSelect={setPicked}
            onNote={(text) => setInstruction((v) => (v ? `${v}\n${text}` : text))}
            onThread={setBrief}
          />
        )}

        {!derived && (
          <Card
            className="pick-card"
            title="What should it look at?"
            sub={`${picked.length} of ${countOf(options.length, agent.scope_noun)} selected · urgent ones are pre-ticked`}
            actions={
              <Btn size="sm" onClick={() => setPicked(picked.length === options.length ? [] : options.map((o) => o.id))}>
                {picked.length === options.length ? 'Clear' : 'Select all'}
              </Btn>
            }
            flush
          >
            <div className="pick-list">
              {options.map((o) => (
                <label key={o.id} className={`pick${picked.includes(o.id) ? ' on' : ''}`}>
                  <input
                    type="checkbox"
                    checked={picked.includes(o.id)}
                    onChange={() => setPicked((p) => (p.includes(o.id) ? p.filter((x) => x !== o.id) : [...p, o.id]))}
                  />
                  <span className="pick-main">
                    <span className="pick-label">{o.label}</span>
                    {o.sub && <span className="t-sub">{o.sub}</span>}
                  </span>
                  {o.urgent && <Badge tone="crit">urgent</Badge>}
                </label>
              ))}
              {!options.length && (
                <div className="empty">
                  <strong>Nothing needs this agent</strong>
                  The portfolio is clear on this one.
                </div>
              )}
            </div>
          </Card>
        )}

        {derived && (
          <Card
            className="pick-card"
            title="Scope"
            sub={derivedScope.length
              ? `${countOf(derivedScope.length, agent.scope_noun)} would carry across`
              : 'Nothing from those tasks is still outstanding'}
          >
            <div className="stack" style={{ gap: 8, alignItems: 'flex-start' }}>
              {mixed.length > 0 && (
                <Callout tone="warn">
                  {mixed.map((t) => `${t.task_number} (${t.agent_name})`).join(', ')} {mixed.length === 1 ? 'uses' : 'use'}
                  {' '}a different agent, so {mixed.length === 1 ? 'its' : 'their'} scope is not carried across.
                  Pick that agent above to follow up on {mixed.length === 1 ? 'it' : 'them'} instead.
                </Callout>
              )}
              <label className="toggle">
                <input type="checkbox" checked={keepAll} onChange={(e) => setKeepAll(e.target.checked)} />
                Keep the original scope, even where the first run already settled it
              </label>
              <label className="toggle">
                <input type="checkbox" checked={includeSuggested} onChange={(e) => setIncludeSuggested(e.target.checked)} />
                Add anything else that now needs this agent ({agent.suggested_count ?? 0} found)
              </label>
            </div>
          </Card>
        )}
        </div>
        )}

        {agent && (
          <>
            <div className="grid grid-2">
              <Field label="Title">
                <input className="ctl" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={agent.name} />
              </Field>
              <Field label="Repeat" hint="A standing job re-reads the portfolio each time it runs">
                <select className="ctl" value={schedule} onChange={(e) => setSchedule(e.target.value)}>
                  <option value="">Run once</option>
                  <option value="daily">Every day</option>
                  <option value="weekly">Every week</option>
                  <option value="monthly">Every month</option>
                </select>
              </Field>
            </div>

            <Field label="Anything it should know" hint="Optional — kept on the task and shown to whoever reviews it">
              <textarea
                className="ctl"
                rows={2}
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
                placeholder="e.g. Rio Grande first — there is money against it on 9 January."
              />
            </Field>

            <Field label="What may it do on its own?">
              <div className="choice-rows">
                <label className={`choice${autonomy === 'approve' ? ' on' : ''}`}>
                  <input type="radio" name="autonomy" checked={autonomy === 'approve'} onChange={() => setAutonomy('approve')} />
                  <span className="choice-main">
                    <strong>I approve each change</strong>
                    <span className="t-sub">The agent prepares everything and waits. Recommended.</span>
                  </span>
                </label>
                <label className={`choice${autonomy === 'auto' ? ' on' : ''}`}>
                  <input type="radio" name="autonomy" checked={autonomy === 'auto'} onChange={() => setAutonomy('auto')} />
                  <span className="choice-main">
                    <strong>Apply low-risk changes automatically</strong>
                    <span className="t-sub">
                      Internal notes and reminders only. Payments, grant stages, diligence records,
                      agreements and matched employee gifts stop for you whatever this is set to.
                    </span>
                  </span>
                </label>
              </div>
            </Field>

            <Field label="Tell me on">
              <div className="row row-wrap" style={{ gap: 14 }}>
                <label className="toggle">
                  <input type="checkbox" checked={notify.slack} onChange={(e) => setNotify({ ...notify, slack: e.target.checked })} /> Slack
                </label>
                <label className="toggle">
                  <input type="checkbox" checked={notify.email} onChange={(e) => setNotify({ ...notify, email: e.target.checked })} /> Email
                </label>
                <label className="toggle">
                  <input type="checkbox" checked={notify.sms} onChange={(e) => setNotify({ ...notify, sms: e.target.checked })} /> Text
                </label>
                <span className="hint"><IconClock size={12} /> when it has a question, has changes to review, or finishes</span>
              </div>
            </Field>

            <Callout tone="info">{agent.detail ?? agent.summary}</Callout>
          </>
        )}
      </div>
    </Modal>
  );
}
