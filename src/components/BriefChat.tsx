import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import type { Agent, BriefAction, BriefReply, BriefTurn } from '../lib/types';
import { Btn } from './ui';
import { IconAlert, IconCheck, IconShield } from './icons';

/* ---------------------------------------------------------------------------
   Talking to an agent before you let it run.

   Every answer is computed by the server dry-running the same playbook that
   would do the work, so the conversation cannot promise something the run will
   not do. Two kinds of answer can act on the task you are about to create —
   they change the selection, or put a note on it. A briefing you cannot act on
   is just reassurance.

   Mount this with key={agent.key} so that changing agent starts a new
   conversation rather than carrying the last one over.
   --------------------------------------------------------------------------- */

const TONE_ICON = {
  ask: IconAlert,
  guard: IconShield,
  urgent: IconAlert,
  quiet: IconCheck,
} as const;

export function BriefChat({
  agent,
  ids,
  onSelect,
  onNote,
  onThread,
}: {
  agent: Agent;
  ids: number[];
  onSelect: (ids: number[]) => void;
  onNote: (text: string) => void;
  onThread: (t: BriefTurn[]) => void;
}) {
  const [thread, setThread] = useState<BriefTurn[]>([]);
  const [chips, setChips] = useState<{ id: string; label: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState('');
  const scroller = useRef<HTMLDivElement>(null);
  const latestIds = useRef(ids);
  latestIds.current = ids;

  // One opening per agent, read from the selection as it stands on mount.
  useEffect(() => {
    let live = true;
    api.post<BriefReply>(`/agents/${agent.key}/brief`, { scope_ids: latestIds.current })
      .then((r) => {
        if (!live) return;
        setChips(r.chips);
        setThread([{ role: 'agent', ...r.answer, onIds: latestIds.current }]);
      })
      .catch(() => undefined);
    return () => { live = false; };
  }, [agent.key]);

  useEffect(() => { onThread(thread); }, [thread, onThread]);
  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' });
  }, [thread.length, busy]);

  const ask = async (question: string) => {
    const q = question.trim();
    if (!q || busy) return;
    setBusy(true);
    setDraft('');
    setThread((prev) => [...prev, { role: 'human', body: q }]);
    try {
      const r = await api.post<BriefReply>(`/agents/${agent.key}/brief`, { scope_ids: ids, question: q });
      setChips(r.chips);
      setThread((prev) => [...prev, { role: 'agent', ...r.answer, onIds: ids }]);
    } catch {
      setThread((prev) => [...prev, { role: 'agent', body: 'I could not read the portfolio just then. Ask me again.' }]);
    } finally {
      setBusy(false);
    }
  };

  const act = (a: BriefAction) => {
    if (a.kind === 'select' && a.ids) {
      onSelect(a.ids);
      setThread((prev) => [...prev, {
        role: 'agent',
        body: `Done — ${a.ids!.length} selected below. Everything I say from here is about those.`,
        onIds: a.ids,
      }]);
    }
    if (a.kind === 'note' && a.text) {
      onNote(a.text);
      setThread((prev) => [...prev, { role: 'agent', body: 'Kept. It will be on the task for whoever reviews it.' }]);
    }
  };

  // An answer was computed on the selection as it stood. If that has moved on,
  // say so rather than letting the old answer stand unqualified.
  const lastLooked = [...thread].reverse().find((t) => t.onIds)?.onIds;
  const stale = !!lastLooked && (lastLooked.length !== ids.length || lastLooked.some((x) => !ids.includes(x)));

  return (
    <div className="brief">
      <div className="brief-head">
        <strong>Ask it first</strong>
        <span className="t-sub">
          Answers come from a dry run of this agent over what you have selected. Nothing is written.
        </span>
      </div>

      <div className="brief-thread" ref={scroller}>
        {thread.map((t, i) => (
          <div key={i} className={`brief-turn ${t.role}`}>
            <span className="brief-who">{t.role === 'human' ? 'You' : agent.name}</span>
            <div className="brief-bubble">
              <p>{t.body}</p>
              {!!t.bullets?.length && (
                <ul className="brief-points">
                  {t.bullets.map((b, j) => {
                    const Icon = b.tone ? TONE_ICON[b.tone] : null;
                    return (
                      <li key={j} className={b.tone ?? ''}>
                        {Icon ? <Icon size={12} /> : <span className="brief-dash">—</span>}
                        <span>{b.text}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
              {t.detail && <pre className="ev-detail">{t.detail}</pre>}
              {!!t.actions?.length && (
                <div className="row row-wrap" style={{ gap: 6, marginTop: 9 }}>
                  {t.actions.map((a, j) => <Btn key={j} size="sm" onClick={() => act(a)}>{a.label}</Btn>)}
                </div>
              )}
            </div>
          </div>
        ))}
        {busy && (
          <div className="brief-turn agent">
            <span className="brief-who">{agent.name}</span>
            <div className="brief-bubble thinking">reading the record…</div>
          </div>
        )}
      </div>

      {stale && (
        <div className="brief-stale">
          Your selection has changed since I last looked — ask again and I will re-read it.
        </div>
      )}

      <div className="brief-chips">
        {chips.map((c) => (
          <button key={c.id} type="button" className="brief-chip" disabled={busy} onClick={() => ask(c.label)}>
            {c.label}
          </button>
        ))}
      </div>

      <div className="brief-compose">
        <input
          className="ctl"
          value={draft}
          placeholder="Or ask it something…"
          disabled={busy}
          aria-label={`Ask ${agent.name} a question`}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); ask(draft); } }}
        />
        <Btn size="sm" disabled={!draft.trim() || busy} onClick={() => ask(draft)}>Ask</Btn>
      </div>
    </div>
  );
}
