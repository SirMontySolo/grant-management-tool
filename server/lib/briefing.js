/* ---------------------------------------------------------------------------
   The briefing: talking to an agent before you let it run.

   A grants manager handing work to an agent wants the same thing they would
   want from a new colleague — not reassurance, but specifics. What exactly
   will you do? Which ones will you have to come back to me about? What are you
   going to write? So the answers here are not generated prose; every one is
   computed from the same playbook that would do the work.

   The mechanism is a DRY RUN. A playbook's execute() never writes: it reads
   the record and returns a proposal, which is inert until a person approves
   it. So the honest way to answer "what would you do" is to actually do it and
   throw the answer away. Two guarantees make that safe:

     1. the run happens inside a transaction that is always rolled back, so a
        playbook that one day does write cannot leave anything behind;
     2. the synthetic task has no id, so nothing can be filed against it.

   The result is that the briefing cannot drift from the run. If the agent
   tells you it will ask about Ridgeline, it will ask about Ridgeline.
   --------------------------------------------------------------------------- */

import { db } from '../db.js';
import { agentByKey, playbookFor, countLabel } from './agents.js';

/* Tables an agent may never write without a person, whatever its autonomy.
   Kept in step with the runner's own list by the test at the bottom. */
export const PROTECTED_TABLES = ['payments', 'grants', 'diligence_checks', 'agreements', 'employee_gifts'];

/* "a, b, c and d" — an Oxford-comma-free list, because these sentences are
   read aloud in the agent's own voice. */
const listOf = (xs) =>
  (xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

const TABLE_NAMES = {
  payments: 'the payment schedule',
  grants: 'the grant record',
  diligence_checks: 'the diligence file',
  agreements: 'the agreements',
  employee_gifts: 'matched employee giving',
  outreach_drafts: 'drafted letters to applicants',
  communications: 'the contact log',
  deliverables: 'reporting deadlines',
  conditions: 'grant conditions',
  tasks: 'your task list',
};

/* ------------------------------------------------------------------ dry run */

export function dryRun(agentKey, ids) {
  const book = playbookFor(agentKey);
  if (!book) return { steps: [], results: [] };

  // id: null so that anything which tries to file against this task fails
  // loudly rather than quietly attaching itself to a real run.
  const task = {
    id: null, agent_key: agentKey, title: 'briefing', instruction: null,
    autonomy: 'approve', scope_ids: JSON.stringify(ids ?? []),
  };

  const results = [];
  let steps = [];
  db.exec('BEGIN');
  try {
    steps = book.plan(task) ?? [];
    for (const st of steps) {
      let out;
      try {
        out = book.execute(task, { key: st.key, args: st.args ?? {} });
      } catch (err) {
        out = { status: 'fail', note: `I could not read this one: ${err.message}` };
      }
      results.push({ step: st, out: out ?? { status: 'ok' } });
    }
  } catch (err) {
    results.push({ step: { label: 'plan' }, out: { status: 'fail', note: `I could not plan this: ${err.message}` } });
  } finally {
    db.exec('ROLLBACK');
  }
  return { steps, results };
}

/* What the dry run means, in the three buckets a person actually cares about:
   what comes back as a change to approve, what comes back as a question, and
   what needs nothing at all. */
function shape(agentKey, ids) {
  const { steps, results } = dryRun(agentKey, ids);
  const proposals = [];
  const questions = [];
  const quiet = [];
  const problems = [];
  const seenQuestion = new Set();

  for (const { step, out } of results) {
    if (out.proposal) proposals.push({ step, body: out.proposal.body, ops: out.proposal.action?.ops ?? [] });
    if (out.question) {
      // The run asks once per grantee; so does the briefing.
      const key = out.question.body;
      if (!seenQuestion.has(key)) {
        seenQuestion.add(key);
        questions.push({ step, body: out.question.body, detail: out.question.detail });
      }
    }
    if (out.status === 'fail' && !out.question) problems.push({ step, note: out.note });
    // A step with nothing in scope behind it — the scan some playbooks open
    // with — is not something the person could drop, so it does not count as
    // one of the quiet ones.
    if (!out.proposal && !out.question && out.status !== 'fail' && idOf(step) != null) {
      quiet.push({ step, note: out.note });
    }
  }

  const tables = new Map();
  for (const p of proposals) {
    for (const op of p.ops) tables.set(op.table, (tables.get(op.table) ?? 0) + 1);
  }

  return { steps, results, proposals, questions, quiet, problems, tables };
}

/* --------------------------------------------------------------- the answers */

const bullet = (text, tone) => ({ text, tone });
const plural = (n, one_, many) => (n === 1 ? one_ : many);

/* Which selected items a step belongs to, so an answer can offer to narrow the
   selection to exactly the ones it is talking about. */
const idOf = (step) => step?.args?.id ?? step?.args?.orgId ?? null;
const idsOf = (list) => [...new Set(list.map((x) => idOf(x.step)).filter((v) => v != null))];

const ANSWERS = {
  plan: {
    chip: 'What would you do?',
    words: ['what would you do', 'plan', 'steps', 'how many', 'what will you do', 'walk me', 'dry run', 'preview'],
    build(ctx) {
      const { s, agent, ids } = ctx;
      if (!ids.length) return { body: `Nothing is selected, so there is nothing for me to plan yet.` };
      if (!s.steps.length) {
        return { body: `Nothing in that selection needs me. Every one of those ${agent.scope_noun} is already in order.` };
      }
      const shown = s.steps.slice(0, 10);
      return {
        body: `${s.steps.length} ${plural(s.steps.length, 'step', 'steps')} over ${countLabel(ids.length, agent.scope_noun)}. `
          + `I read each one and come back with ${s.proposals.length} ${plural(s.proposals.length, 'change', 'changes')} for you to approve`
          + `${s.questions.length ? `, ${s.questions.length} ${plural(s.questions.length, 'question', 'questions')}` : ''}`
          + `${s.quiet.length ? `, and ${s.quiet.length} that ${plural(s.quiet.length, 'needs', 'need')} nothing` : ''}.`,
        bullets: [
          ...shown.map((st) => bullet(st.label)),
          ...(s.steps.length > shown.length ? [bullet(`…and ${s.steps.length - shown.length} more`, 'quiet')] : []),
        ],
      };
    },
  },

  ask: {
    chip: 'What would you ask me?',
    words: ['ask me', 'question', 'stuck', 'unsure', 'come back to me', 'need me', 'blocked'],
    build(ctx) {
      const { s } = ctx;
      if (!s.questions.length) {
        return {
          body: 'Nothing, on this selection. Everything here is something I can read and prepare — '
            + 'though if the record turns out to be different from what I expect, I will stop and ask rather than guess.',
        };
      }
      return {
        body: `${s.questions.length} ${plural(s.questions.length, 'thing', 'things')} I will not decide on my own:`,
        bullets: s.questions.map((q) => bullet(q.body, 'ask')),
        actions: [{ kind: 'select', label: `Leave those out for now`, ids: ctx.ids.filter((id) => !idsOf(s.questions).includes(id)) }],
      };
    },
  },

  writes: {
    chip: 'What would you change?',
    words: ['would you change', 'change', 'write', 'update', 'modify', 'edit', 'what would you touch'],
    build(ctx) {
      const { s, agent } = ctx;
      if (!s.tables.size) return { body: 'Nothing. On this selection I have no change to propose.' };
      const rows = [...s.tables.entries()];
      return {
        body: `${s.proposals.length} ${plural(s.proposals.length, 'change', 'changes')}, each one a proposal that does nothing until you approve it:`,
        bullets: rows.map(([table, n]) => bullet(
          `${n} ${plural(n, 'row', 'rows')} in ${TABLE_NAMES[table] ?? table}`
          + `${PROTECTED_TABLES.includes(table) ? ' — always needs you, whatever my autonomy is set to' : ''}`,
          PROTECTED_TABLES.includes(table) ? 'guard' : undefined,
        )),
        detail: `Tables: ${rows.map(([t, n]) => `${t} (${n})`).join(', ')}.\n`
          + `Declared by this agent up front: ${(agent.writes ?? []).join(', ') || 'none'}.`,
      };
    },
  },

  why: {
    chip: 'Why these?',
    words: ['why these', 'why this', 'why them', 'why', 'how did you pick', 'who chose', 'reason'],
    build(ctx) {
      const { options, ids, agent } = ctx;
      const picked = options.filter((o) => ids.includes(o.id));
      if (!picked.length) {
        return { body: `Nothing is selected. I have put forward ${countLabel(options.length, agent.scope_noun)}.` };
      }
      return {
        body: `Each of these came up because of something in the record, not because I was looking for work:`,
        bullets: picked.slice(0, 12).map((o) => bullet(`${o.label} — ${o.sub ?? 'flagged by the portfolio'}`, o.urgent ? 'urgent' : undefined)),
      };
    },
  },

  urgent: {
    chip: "What's urgent?",
    words: ['urgent', 'first', 'priority', 'worst', 'soonest', 'most important'],
    build(ctx) {
      const { options, ids, agent } = ctx;
      const urgent = options.filter((o) => o.urgent);
      const inScope = urgent.filter((o) => ids.includes(o.id));
      if (!urgent.length) {
        return { body: `None of these is urgent. They all want doing, but nothing here is about to cause a problem this week.` };
      }
      return {
        body: `${inScope.length} of the ${countLabel(ids.length, agent.scope_noun)} you have selected ${plural(inScope.length, 'is', 'are')} urgent`
          + `${urgent.length > inScope.length ? ` (${urgent.length - inScope.length} more sit outside your selection)` : ''}:`,
        bullets: urgent.map((o) => bullet(`${o.label} — ${o.sub ?? ''}`, inScope.includes(o) ? 'urgent' : 'quiet')),
        actions: [{ kind: 'select', label: `Just the ${urgent.length} urgent`, ids: urgent.map((o) => o.id) }],
      };
    },
  },

  quiet: {
    chip: 'Anything I can drop?',
    words: ['drop', 'skip', 'nothing to do', 'waste', 'pointless', 'already fine', 'no change'],
    build(ctx) {
      const { s, ids } = ctx;
      if (!s.quiet.length) return { body: 'No — every one of these has something that needs doing.' };
      const drop = idsOf(s.quiet);
      return {
        body: `${s.quiet.length} would come back with nothing to change:`.replace('1 would', 'One would'),
        bullets: s.quiet.slice(0, 10).map((q) => bullet(q.note || q.step.label, 'quiet')),
        actions: drop.length
          ? [{ kind: 'select', label: `Drop ${plural(drop.length, 'that one', `those ${drop.length}`)}`, ids: ids.filter((id) => !drop.includes(id)) }]
          : [],
      };
    },
  },

  limits: {
    chip: "What won't you touch?",
    words: [
      "won't you touch", 'will not touch', "won't touch", "won't", 'will not', 'never',
      'cannot', "can't", 'limits', 'safe', 'autonomy', 'permission', 'allowed', 'risk',
    ],
    build() {
      return {
        body: 'Three things hold whatever you set on the task:',
        bullets: [
          /* Read from the list rather than written out, so this sentence
             cannot quietly fall behind what is actually protected — which is
             the failure mode that matters here: telling somebody a table is
             guarded when it is not. */
          bullet(`I never write to ${listOf(PROTECTED_TABLES.map((t) => TABLE_NAMES[t] ?? t))} without you. On automatic autonomy I can still only reach internal notes and reminders.`, 'guard'),
          bullet('Everything I prepare is inert until you approve it. Declining one costs nothing, and takes a written reason so the next person knows why.', 'guard'),
          bullet('When I record something on approval, it is stamped with your name and the time you approved it — not mine, and not when I drafted it. The diligence file says a person looked, because a person did.', 'guard'),
        ],
      };
    },
  },

  time: {
    chip: 'How long?',
    words: ['how long', 'time', 'quick', 'slow', 'minutes', 'when will', 'finish'],
    build(ctx) {
      const { s, agent, ids } = ctx;
      const byHand = (agent.est_minutes ?? 5) * Math.max(ids.length, 1);
      const decisions = s.proposals.length + s.questions.length;
      return {
        body: `The run itself takes seconds. What it saves you is the reading: about ${byHand} minutes by hand for ${countLabel(ids.length, agent.scope_noun)}.`
          + ` What it cannot save you is the deciding — ${decisions} ${plural(decisions, 'decision', 'decisions')} would be waiting at the end.`,
      };
    },
  },
};

const ORDER = ['plan', 'ask', 'why', 'writes', 'urgent', 'quiet', 'limits', 'time'];
export const CHIPS = ORDER.map((id) => ({ id, label: ANSWERS[id].chip }));

/* Match free text to one of the answers above. No cleverness: a question this
   does not recognise gets told so, because an agent that bluffs about what it
   understood is the same agent that bluffs about what it found. */
function intentOf(text) {
  const t = String(text ?? '').toLowerCase();
  if (!t.trim()) return null;
  let best = null;
  for (const id of ORDER) {
    for (const w of ANSWERS[id].words) {
      if (t.includes(w) && (!best || w.length > best.len)) best = { id, len: w.length };
    }
  }
  return best?.id ?? null;
}

/* --------------------------------------------------------------- the opening */

function opening(ctx) {
  const { s, agent, ids, options } = ctx;
  if (!ids.length) {
    return {
      body: options.length
        ? `I have put forward ${countLabel(options.length, agent.scope_noun)}, but nothing is selected yet. Tick some below and ask me anything about them.`
        : `Nothing in the portfolio needs me at the moment. You can still ask me what I do and what I am allowed to touch.`,
    };
  }
  if (!s.steps.length) {
    return { body: `I have looked at ${countLabel(ids.length, agent.scope_noun)} and there is nothing for me to do. Everything there is already in order.` };
  }
  const parts = [];
  if (s.proposals.length) parts.push(`${s.proposals.length} ${plural(s.proposals.length, 'change', 'changes')} for you to approve`);
  if (s.questions.length) parts.push(`${s.questions.length} ${plural(s.questions.length, 'question', 'questions')} I would have to put to you`);
  if (s.quiet.length) parts.push(`${s.quiet.length} that ${plural(s.quiet.length, 'needs', 'need')} nothing`);
  if (s.problems.length) parts.push(`${s.problems.length} I could not read`);
  return {
    body: `I have read ${countLabel(ids.length, agent.scope_noun)} as ${plural(ids.length, 'it stands', 'they stand')} right now. `
      + `If you run me, you get ${parts.join(', ')}. `
      + `Ask me about any of it before you commit.`,
    bullets: s.questions.slice(0, 2).map((q) => bullet(q.body, 'ask')),
  };
}

/* ------------------------------------------------------------------ the API */

export function brief(agentKey, ids, question) {
  const agent = agentByKey(agentKey);
  const book = playbookFor(agentKey);
  if (!agent || !book) return { error: 'unknown agent' };

  const options = (() => { try { return book.suggest?.() ?? []; } catch { return []; } })();
  const scope = (ids ?? []).map(Number).filter((n) => Number.isFinite(n));
  const ctx = { agent, options, ids: scope, s: shape(agentKey, scope) };

  if (question == null) return { intent: 'opening', answer: opening(ctx), chips: CHIPS };

  const intent = intentOf(question);
  if (!intent) {
    return {
      intent: null,
      answer: {
        body: 'I do not understand that one, and I would rather say so than answer something you did not ask. '
          + 'I can tell you my plan, what I would change, why each of these came up, what I would have to ask you about, '
          + 'what is urgent, what I could drop, what I will never touch, and how long it would take by hand.',
        actions: [{ kind: 'note', label: 'Keep it as a note on the task', text: String(question).trim() }],
      },
      chips: CHIPS,
    };
  }
  return { intent, answer: ANSWERS[intent].build(ctx), chips: CHIPS };
}

/* The briefing promises what the runner enforces, so the two lists must agree.
   Called once at startup: a mismatch is a bug worth refusing to boot over,
   because the failure mode is telling someone a table is protected when it is
   not. */
export function assertProtectedInStep(runnerList) {
  const a = [...runnerList].sort().join(',');
  const b = [...PROTECTED_TABLES].sort().join(',');
  if (a !== b) throw new Error(`briefing.js protected tables (${b}) are out of step with the runner (${a})`);
}
