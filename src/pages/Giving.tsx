/* --------------------------------------------------------------------------
   Employee giving.

   Two readers on one screen, which is unusual in this app and deliberate here.

   "My giving" is for anyone in the company: what I gave, what the company
   matched, what is left of my allowance, what my payroll pledge adds up to.
   "The programme" is for whoever runs it: the requests waiting, the rules that
   caught something, and the payment run that puts the matched total into the
   annual report.

   The thing the screen is really for is the refusals. A matching programme
   that says "not eligible" and stops has not communicated anything; the
   employee cannot tell whether they made a mistake, the charity did, or the
   policy is simply mean. Every refusal here names the rule and, where there is
   one, the thing to do instead.
   -------------------------------------------------------------------------- */

import { useState } from 'react';
import { useQuery, api } from '../lib/api';
import { countOf, date, num, usd, usdShort } from '../lib/format';
import {
  Badge, Btn, Callout, Card, Empty, Field, Loading, Modal, Stat, Tabs,
} from '../components/ui';
import { RankedBars } from '../components/charts';
import { IconAlert, IconCheck, IconInfo } from '../components/icons';
import type {
  EmployeeGift, GivingProgramme, MatchReason, MyGiving,
} from '../lib/types';

const KIND_LABEL: Record<string, string> = {
  one_off: 'One-off gift',
  payroll: 'Through payroll',
  volunteer_hours: 'Volunteering',
};

const STATUS: Record<string, { tone: 'good' | 'warn' | 'crit' | 'neutral'; label: string }> = {
  not_requested: { tone: 'neutral', label: 'No match asked for' },
  pending: { tone: 'warn', label: 'Waiting on us' },
  approved: { tone: 'good', label: 'Matched' },
  declined: { tone: 'crit', label: 'Not matched' },
  paid: { tone: 'good', label: 'Matched and paid' },
};

function Reason({ r }: { r: MatchReason }) {
  /* A stop the employee can clear is not a refusal, and it should not be
     dressed in the colour of one. */
  const tone = r.kind === 'stop' && !r.fixable ? 'stop' : 'note';
  return (
    <div className={`reason ${tone}`}>
      {tone === 'stop' ? <IconAlert size={14} /> : <IconInfo size={14} />}
      <div>
        <div className="reason-label">{r.label}</div>
        <p className="reason-detail">{r.detail}</p>
        {r.instead && <p className="reason-instead">{r.instead}</p>}
      </div>
    </div>
  );
}

/* One gift, with what the company did about it and why. */
function GiftRow({ g, showWho, onAct }: { g: EmployeeGift; showWho?: boolean; onAct?: () => void }) {
  const st = STATUS[g.match_status];
  const [declining, setDeclining] = useState(false);
  const [why, setWhy] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const stops = g.assessment.reasons.filter((r) => r.kind === 'stop');
  const notes = g.assessment.reasons.filter((r) => r.kind === 'note');
  /* Held, not refused: every stop on it is something somebody can clear. */
  const held = stops.length > 0 && stops.every((r) => r.fixable);
  const decided = ['approved', 'declined', 'paid'].includes(g.match_status);

  return (
    <div className="gift">
      <div className="gift-head">
        <div style={{ minWidth: 0 }}>
          <div className="gift-org">{g.org_name}</div>
          <div className="gift-meta">
            {showWho ? `${g.staff_name} · ` : ''}
            {KIND_LABEL[g.kind]} · {date(g.occurred_at)}
            {g.receipt_ref ? ` · receipt ${g.receipt_ref}` : ''}
          </div>
        </div>
        <div className="gift-figures">
          <div className="gift-given">
            {g.kind === 'volunteer_hours' ? `${num(g.hours ?? 0)} hours` : usd(g.amount_usd, { maximumFractionDigits: 0 })}
          </div>
          <Badge tone={st.tone}>{st.label}</Badge>
        </div>
      </div>

      {g.note && <p className="gift-note">“{g.note}”</p>}

      {decided ? (
        <div className="gift-outcome">
          {g.match_amount_usd > 0 ? (
            <>
              <strong>{usd(g.match_amount_usd, { maximumFractionDigits: 0 })}</strong> matched
              {g.match_note ? ` — ${g.match_note}` : ''}
              {g.paid_at ? ` · paid ${date(g.paid_at)}` : ''}
            </>
          ) : (
            <>Not matched{g.match_note ? ` — ${g.match_note}` : ''}</>
          )}
        </div>
      ) : (
        <>
          {(stops.length > 0 || notes.length > 0) && (
            <div className="stack" style={{ gap: 8, marginTop: 10 }}>
              {stops.map((r) => <Reason key={r.code} r={r} />)}
              {notes.map((r) => <Reason key={r.code} r={r} />)}
            </div>
          )}
          {g.assessment.eligible && (
            <div className="gift-would">
              Would be matched at <strong>{usd(g.assessment.amount, { maximumFractionDigits: 0 })}</strong>
              <span className="gift-basis"> — {g.assessment.basis}</span>
            </div>
          )}
        </>
      )}

      {onAct && g.match_status === 'pending' && (
        <div className="gift-actions">
          <Btn
            variant="primary"
            size="sm"
            disabled={!g.assessment.eligible}
            title={
              g.assessment.eligible ? undefined
                : held ? 'Not refused — it is waiting on something the employee can send.'
                : 'The policy does not allow a match on this gift.'
            }
            onClick={async () => {
              setErr(null);
              try { await api.post(`/giving/gifts/${g.id}/approve`); onAct(); }
              catch (e) { setErr((e as { message: string }).message); }
            }}
          >
            <IconCheck size={13} />{' '}
            {g.assessment.eligible
              ? `Match ${usd(g.assessment.amount, { maximumFractionDigits: 0 })}`
              : held ? 'Waiting on them' : 'Cannot match'}
          </Btn>
          <Btn size="sm" onClick={() => { setWhy(stops[0]?.detail ?? ''); setDeclining(true); }}>Decline</Btn>
          {err && <span className="gift-err">{err}</span>}
        </div>
      )}

      {declining && (
        <Modal title={`Decline the match on ${g.org_name}`} onClose={() => setDeclining(false)}>
          <Field
            label="Why?"
            hint="This is what the employee is told. It has been pre-filled with the rule that caught it; make it sound like a person wrote it."
          >
            <textarea className="ctl" rows={6} value={why} onChange={(e) => setWhy(e.target.value)} style={{ width: '100%' }} />
          </Field>
          <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
            <Btn onClick={() => setDeclining(false)}>Cancel</Btn>
            <Btn
              variant="primary"
              disabled={!why.trim()}
              onClick={async () => {
                await api.post(`/giving/gifts/${g.id}/decline`, { reason: why.trim() });
                setDeclining(false);
                onAct?.();
              }}
            >
              Decline with that reason
            </Btn>
          </div>
        </Modal>
      )}
    </div>
  );
}

/* ------------------------------------------------------------- my giving */

function LogGift({ onClose, suggestions }: { onClose: () => void; suggestions: MyGiving['suggestions'] }) {
  const [v, setV] = useState<Record<string, unknown>>({ kind: 'one_off', org_kind: 'public_charity' });
  const set = (k: string, val: unknown) => setV((p) => ({ ...p, [k]: val }));
  const str = (k: string) => String(v[k] ?? '');
  const hours = str('kind') === 'volunteer_hours';

  return (
    <Modal
      title="Log what you gave"
      sub="So the company can match it. Nothing here is shared outside the giving programme."
      onClose={onClose}
    >
      <Field label="What was it?">
        <select className="ctl" value={str('kind')} onChange={(e) => set('kind', e.target.value)}>
          <option value="one_off">A one-off gift</option>
          <option value="volunteer_hours">Hours I volunteered</option>
        </select>
      </Field>

      <Field label="Which organisation?">
        <input
          className="ctl"
          list="giving-orgs"
          value={str('org_name')}
          onChange={(e) => set('org_name', e.target.value)}
          style={{ width: '100%' }}
        />
        <datalist id="giving-orgs">
          {suggestions.map((o) => <option key={o.id} value={o.legal_name} />)}
        </datalist>
      </Field>

      <Field label="What kind of organisation?" hint="If you are not sure, leave it — we will check the EIN ourselves.">
        <select className="ctl" value={str('org_kind')} onChange={(e) => set('org_kind', e.target.value)}>
          <option value="public_charity">A US 501(c)(3) public charity</option>
          <option value="foreign_charity">A charity outside the US</option>
          <option value="daf">My donor-advised fund</option>
          <option value="religious_sectarian">A religious congregation</option>
          <option value="political">A political or advocacy organisation</option>
          <option value="individual">An individual or a crowdfunding page</option>
          <option value="membership">Membership dues</option>
          <option value="school_tuition">A school, for tuition or fees</option>
          <option value="unknown">I am not sure</option>
        </select>
      </Field>

      {hours ? (
        <Field label="How many hours?">
          <input className="ctl" inputMode="numeric" value={str('hours')} onChange={(e) => set('hours', e.target.value.replace(/[^\d.]/g, ''))} />
        </Field>
      ) : (
        <>
          <Field label="How much did you give?">
            <input className="ctl" inputMode="numeric" value={str('amount_usd')} onChange={(e) => set('amount_usd', e.target.value.replace(/[^\d]/g, ''))} />
          </Field>
          <Field
            label="Did you receive anything for it?"
            hint="A ticket, a dinner, a place at an event, an auction item. Only the part above its value is a gift, so this is the question that decides what we can match."
          >
            <input
              className="ctl"
              inputMode="numeric"
              placeholder="0"
              value={str('benefit_received')}
              onChange={(e) => set('benefit_received', e.target.value.replace(/[^\d]/g, ''))}
            />
          </Field>
          <Field label="Receipt reference" hint="We need the charity's acknowledgement before anything can be paid.">
            <input className="ctl" value={str('receipt_ref')} onChange={(e) => set('receipt_ref', e.target.value)} />
          </Field>
        </>
      )}

      <Field label="Anything we should know?">
        <textarea className="ctl" rows={3} value={str('note')} onChange={(e) => set('note', e.target.value)} style={{ width: '100%' }} />
      </Field>

      <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
        <Btn onClick={onClose}>Cancel</Btn>
        <Btn
          variant="primary"
          disabled={!str('org_name') || (hours ? !Number(v.hours) : !Number(v.amount_usd))}
          onClick={async () => {
            await api.post('/giving/gifts', {
              ...v,
              amount_usd: Number(v.amount_usd ?? 0),
              hours: Number(v.hours ?? 0),
              benefit_received: Number(v.benefit_received ?? 0),
            });
            onClose();
          }}
        >
          Log it
        </Btn>
      </div>
    </Modal>
  );
}

function MyGivingTab() {
  const { data, refetch } = useQuery<MyGiving>('/giving/me');
  const [logging, setLogging] = useState(false);
  if (!data) return <Loading rows={4} />;
  const t = data.totals;
  const p = data.policy;

  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="grid grid-4">
        <Stat label="You gave this year" value={usd(t.given, { maximumFractionDigits: 0 })} note={countOf(data.gifts.filter((g) => g.kind !== 'volunteer_hours').length, 'gifts')} />
        <Stat label="The company matched" value={usd(t.matched, { maximumFractionDigits: 0 })} tone="good" note={p.match_ratio === 1 ? 'Dollar for dollar' : `At ${p.match_ratio}×`} />
        <Stat
          label="Left of your allowance"
          value={usd(t.capRemaining, { maximumFractionDigits: 0 })}
          note={`${usdShort(p.annual_cap_usd)} a year, resets 1 January`}
        />
        <Stat
          label="Volunteer hours"
          value={`${num(t.hours)}`}
          note={`${num(t.hoursRemaining)} of ${num(p.volunteer_hours_cap)} still payable at $${p.volunteer_rate_usd}/hr`}
        />
      </div>

      {t.waiting > 0 && (
        <Callout tone="warn">
          <strong>{t.waiting === 1 ? 'One of your gifts is' : `${t.waiting} of your gifts are`} waiting on us.</strong> Each one below
          says what it is waiting for.
        </Callout>
      )}

      <div className="grid grid-main">
        <Card
          title="What you gave"
          actions={<Btn variant="primary" onClick={() => setLogging(true)}>Log a gift</Btn>}
        >
          {data.gifts.length === 0 ? (
            <Empty title="Nothing logged this year.">
              Give to whatever you like, then log it here and the company will match it.
            </Empty>
          ) : (
            <div className="stack" style={{ gap: 11 }}>
              {data.gifts.map((g) => <GiftRow key={g.id} g={g} />)}
            </div>
          )}
        </Card>

        <div className="stack" style={{ gap: 14 }}>
          <Card title="Straight from payroll" sub="A standing amount, before tax, to whatever you choose.">
            {data.pledges.length === 0 ? (
              <Empty title="No pledge running." />
            ) : (
              <div className="stack" style={{ gap: 10 }}>
                {data.pledges.map((q) => (
                  <div key={q.id} className="pledge">
                    <div>
                      <div className="pledge-org">{q.org_name}</div>
                      <div className="pledge-meta">
                        {usd(q.per_period_usd, { maximumFractionDigits: 0 })} a period ·
                        {' '}{usd(q.per_period_usd * q.periods_per_yr, { maximumFractionDigits: 0 })} a year ·
                        since {date(q.started_at)}
                      </div>
                    </div>
                    <Btn
                      size="sm"
                      onClick={async () => { await api.post(`/giving/pledges/${q.id}/stop`); refetch(); }}
                    >
                      Stop
                    </Btn>
                  </div>
                ))}
                <div className="pledge-total">
                  Matched too — {usd(t.pledgedPerYear, { maximumFractionDigits: 0 })} a year becomes{' '}
                  {usd(t.pledgedPerYear * (1 + p.match_ratio), { maximumFractionDigits: 0 })}.
                </div>
              </div>
            )}
          </Card>

          <Card title="What the company already funds" sub="Not a restriction — give wherever you like. These are simply organisations we know well.">
            <div className="stack" style={{ gap: 9 }}>
              {data.suggestions.slice(0, 6).map((o) => (
                <div key={o.id} className="sugg">
                  <div className="sugg-name">{o.legal_name}</div>
                  <div className="sugg-mission">{o.mission}</div>
                </div>
              ))}
            </div>
          </Card>

          <Card title="The rules, in short">
            <ul className="rules-list">
              <li>We match {p.match_ratio === 1 ? 'dollar for dollar' : `at ${p.match_ratio}×`}, up to {usd(p.annual_cap_usd, { maximumFractionDigits: 0 })} each a year.</li>
              <li>Gifts of {usd(p.minimum_gift_usd, { maximumFractionDigits: 0 })} and over, to 501(c)(3) public charities.</li>
              <li>{num(p.volunteer_hours_cap)} volunteer hours a year, paid to the charity at ${p.volunteer_rate_usd} an hour.</li>
              <li>If you received something for your gift — a dinner, a ticket, an auction item — we match the part above its value.</li>
              <li>Not matched: political and lobbying organisations, gifts to individuals, tuition, dues, and contributions into a donor-advised fund that has not reached a charity yet.</li>
            </ul>
          </Card>
        </div>
      </div>

      {logging && <LogGift suggestions={data.suggestions} onClose={() => { setLogging(false); refetch(); }} />}
    </div>
  );
}

/* ------------------------------------------------------------- programme */

function ProgrammeTab() {
  const { data, refetch } = useQuery<GivingProgramme>('/giving/programme');
  const [paying, setPaying] = useState(false);
  const [paid, setPaid] = useState<{ count: number; total: number } | null>(null);
  if (!data) return <Loading rows={4} />;
  const t = data.totals;

  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="grid grid-5">
        <Stat label="Waiting on a decision" value={t.waiting} tone={t.waiting ? 'warn' : undefined} note={`${usdShort(t.payable)} of it payable`} />
        <Stat label="Caught by a rule" value={t.blocked} tone={t.blocked ? 'crit' : undefined} note="Cannot be matched as submitted" />
        <Stat label="Employees giving" value={t.participants} note={`${usdShort(t.given)} of their own money`} />
        <Stat label="Matched so far" value={usdShort(t.matched)} tone="good" note={`${usdShort(t.unpaid)} approved, not yet paid`} />
        <Stat label="Volunteer hours" value={num(t.hours)} note={`At $${data.policy.volunteer_rate_usd} an hour to the charity`} />
      </div>

      {t.unpaid > 0 && (
        <Callout tone="info">
          <strong>{usdShort(t.unpaid)} is approved and unpaid.</strong> Paying it also updates the
          FY{data.fiscalYear} matched-giving line in the public benefit report, which is where the
          annual report reads the figure from.
          <div style={{ marginTop: 9 }}>
            <Btn variant="primary" onClick={() => setPaying(true)}>Pay the approved matches</Btn>
          </div>
        </Callout>
      )}

      {paid && (
        <Callout tone="good">
          <strong>Paid {paid.count} {paid.count === 1 ? 'match' : 'matches'}, {usd(paid.total, { maximumFractionDigits: 0 })}.</strong>{' '}
          The public benefit entry for FY{data.fiscalYear} has been updated. (Simulated — no money
          moves in this demonstration.)
        </Callout>
      )}

      <div className="grid grid-main">
        <Card title={`Waiting on you — ${data.pending.length}`} sub="Each one shows what the rules made of it. You can refuse an eligible gift, but you cannot match one the policy does not allow.">
          {data.pending.length === 0 ? (
            <Empty title="Nothing waiting." />
          ) : (
            <div className="stack" style={{ gap: 11 }}>
              {data.pending.map((g) => <GiftRow key={g.id} g={g} showWho onAct={refetch} />)}
            </div>
          )}
        </Card>

        <div className="stack" style={{ gap: 14 }}>
          <Card
            title="What the rules caught"
            sub="If one line here is always the tallest, the policy is probably explaining itself badly rather than catching abuse."
          >
            {data.refusals.length === 0 ? (
              <Empty title="Nothing refused." />
            ) : (
              <div className="stack" style={{ gap: 10 }}>
                {data.refusals.map((r) => (
                  <div key={r.code} className="refusal">
                    <div className="refusal-top">
                      <span className="refusal-label">{r.label}</span>
                      <span className="refusal-n">{r.n}</span>
                    </div>
                    <p className="refusal-detail">{r.detail}</p>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card title="Where it goes" sub="Employee gifts plus the company's match, by organisation, this year.">
            {data.byOrg.length === 0 ? (
              <Empty title="Nothing matched yet." />
            ) : (
              <RankedBars
                data={data.byOrg.slice(0, 8).map((o) => ({
                  name: o.name,
                  value: o.given + o.matched,
                  sub: `${o.employees} ${o.employees === 1 ? 'employee' : 'employees'}`,
                }))}
              />
            )}
          </Card>
        </div>
      </div>

      {paying && (
        <Modal title="Pay the approved matches" onClose={() => setPaying(false)}>
          <p className="giving-modal-text">
            This marks every approved match for FY{data.fiscalYear} as paid — {usdShort(t.unpaid)} across
            the employees who gave — and updates the matched-giving entry the public benefit report
            reads. In this demonstration no money moves.
          </p>
          <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
            <Btn onClick={() => setPaying(false)}>Cancel</Btn>
            <Btn
              variant="primary"
              onClick={async () => {
                const r = await api.post<{ count: number; total: number }>('/giving/pay', { fiscal_year: data.fiscalYear });
                setPaid(r);
                setPaying(false);
                refetch();
              }}
            >
              Pay {usdShort(t.unpaid)}
            </Btn>
          </div>
        </Modal>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ page */

export default function Giving() {
  const [tab, setTab] = useState('mine');
  const { data: prog } = useQuery<GivingProgramme>('/giving/programme');

  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="page-head">
        <div className="page-head-text">
          <h1 className="page-title">Employee giving</h1>
          <p className="page-sub">
            What people here give themselves, and what the company adds to it. A matched gift is a
            charitable contribution by the company, so it is approved, paid and reported on the same
            terms as a grant — and refused for the same reasons.
          </p>
        </div>
      </div>

      <div className="filters">
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            { id: 'mine', label: 'My giving' },
            { id: 'programme', label: 'The programme', count: prog?.totals.waiting ?? 0, critical: (prog?.totals.waiting ?? 0) > 0 },
          ]}
        />
      </div>

      {tab === 'mine' ? <MyGivingTab /> : <ProgrammeTab />}
    </div>
  );
}
