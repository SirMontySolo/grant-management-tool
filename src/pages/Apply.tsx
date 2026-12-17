/* --------------------------------------------------------------------------
   The public application form.

   The thing worth getting right here is not the form, it is the order of the
   questions. Asking an organisation to write eight hundred words about their
   work and only then telling them we cannot fund their legal form is the
   single rudest thing a grants programme does. So eligibility comes first, it
   answers immediately, and the answer is honest about what it means — a
   for-profit is told plainly; a fiscally sponsored project is told what we
   will need; a charity outside the US is told that funding it is possible but
   slower, before they have spent an evening on the rest.
   -------------------------------------------------------------------------- */

import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, api } from '../lib/api';
import { IconAlert, IconCheck, IconDoc, IconShield } from '../components/icons';
import type { ApplyForm } from '../lib/types';

/* What each answer to the first question means, said at the moment it is
   given rather than three weeks later. */
const STATUS_REPLY: Record<string, { tone: 'stop' | 'note' | 'ok'; text: string }> = {
  public_charity: { tone: 'ok', text: 'Good — we can fund you directly. We will need your EIN so we can verify your registration.' },
  fiscally_sponsored: {
    tone: 'note',
    text: 'We can fund your project, but the grant is made to your fiscal sponsor, who signs the agreement and receives the money. We will need their name below.',
  },
  foreign_charity: {
    tone: 'note',
    text: 'We do fund charities outside the United States. It takes longer, because we have to establish equivalency or operate expenditure responsibility, and that work has to be planned and paid for. Tell us about the work and we will tell you honestly whether we can take it on.',
  },
  government: {
    tone: 'note',
    text: 'Government bodies, school districts and public institutions are grantable. The agreement is a different one and takes a little longer through our legal review.',
  },
  individual: {
    tone: 'stop',
    text: 'We are sorry — this programme does not make grants to individuals. That is a limit on us, not a judgement of the work. If a charitable organisation would host the work and receive the grant, we would be glad to hear from them.',
  },
  for_profit: {
    tone: 'stop',
    text: 'We are sorry — a for-profit company cannot receive a charitable grant from this programme. If the work has a charitable purpose and a charitable organisation would hold it, that organisation can apply.',
  },
  unsure: {
    tone: 'note',
    text: 'That is a common answer and not a problem. Tell us about the organisation and we will work it out with you.',
  },
};

const FIELD_LABEL: Record<string, string> = {
  org_name: 'Organisation name',
  stated_org_type: 'What kind of organisation you are',
  contact_name: 'Your name',
  contact_email: 'Your email',
  project_title: 'What you would call this work',
  summary: 'What the work is',
  amount_requested: 'How much you are asking for',
};

export default function Apply() {
  const { data: form } = useQuery<ApplyForm>('/public/apply/form');
  const [v, setV] = useState<Record<string, unknown>>({ country: 'US', attachments: [] });
  const [sent, setSent] = useState<{ ref: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string[] | null>(null);

  const set = (k: string, val: unknown) => setV((p) => ({ ...p, [k]: val }));
  const str = (k: string) => String(v[k] ?? '');
  const attachments = (v.attachments as string[]) ?? [];

  const status = str('stated_org_type');
  const reply = status ? STATUS_REPLY[status] : null;
  const barred = reply?.tone === 'stop';

  /* The summary is the one field where length genuinely matters — we cannot
     assess four sentences — so the count is shown rather than enforced after
     the fact. */
  const summaryLen = str('summary').trim().length;

  const submit = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const r = await api.post<{ ref: string }>('/public/apply', {
        ...v,
        amount_requested: Number(v.amount_requested ?? 0),
        annual_budget: Number(v.annual_budget ?? 0) || null,
        period_months: Number(v.period_months ?? 0) || null,
      });
      setSent(r);
      window.scrollTo({ top: 0 });
    } catch (e) {
      const msg = (e as { payload?: { missing?: string[]; message?: string } })?.payload;
      setProblem(msg?.missing?.map((m) => FIELD_LABEL[m] ?? m) ?? [msg?.message ?? 'Something went wrong. Nothing was submitted.']);
    } finally {
      setBusy(false);
    }
  };

  const ready = useMemo(
    () => !!str('org_name') && !!status && !barred && !!str('contact_name') && !!str('contact_email')
      && !!str('project_title') && summaryLen > 0 && Number(v.amount_requested ?? 0) > 0,
    [v, status, barred, summaryLen],
  );

  return (
    <div className="pub">
      <div className="pub-demo" role="note">
        <IconDoc size={13} />
        <strong>Synthetic demo data.</strong>
        <span>
          This is a portfolio demonstration of a grants management system, not a real
          programme. Nothing submitted here reaches anyone, and no real application is
          being accepted.
        </span>
      </div>

      <header className="pub-head">
        <div className="pub-inner pub-head-row">
          <Link to="/fund" className="wordmark lg" style={{ textDecoration: 'none' }}>
            <em>Anthropic</em> <strong>Philanthropic Fund</strong>
          </Link>
          <Link className="pub-foot-link" to="/fund">What we fund</Link>
        </div>
      </header>

      {sent ? (
        <section className="pub-hero">
          <div className="pub-inner apply-done">
            <div className="apply-done-mark"><IconCheck size={20} /></div>
            <h1>We have it.</h1>
            <p className="pub-lede">
              Your application is logged as <strong>{sent.ref}</strong>. Please quote that
              reference if you write to us.
            </p>
            <p className="pub-lede">
              You will get an acknowledgement by email. We read everything that arrives, and
              we aim to come back to you within three weeks on eligibility and fit —
              either way. If we need anything further, we will ask you for that
              specifically rather than send you another form.
            </p>
            <p className="pub-muted">
              (In this demonstration nothing is emailed. The acknowledgement is drafted and
              waits for a person to approve it, which is the point being demonstrated.)
            </p>
          </div>
        </section>
      ) : (
        <>
          <section className="pub-hero apply-hero">
            <div className="pub-inner">
              <h1>Apply for a grant</h1>
              <p className="pub-lede">{form?.guidance.before}</p>
              <div className="apply-notes">
                <div><IconShield size={14} /><span>{form?.guidance.eligibility}</span></div>
                <div><IconDoc size={14} /><span>{form?.guidance.amounts}</span></div>
                <div><IconCheck size={14} /><span>{form?.guidance.timing}</span></div>
              </div>
            </div>
          </section>

          <section className="pub-section">
            <div className="pub-inner">
            <div className="apply-form">

              {/* ---------------------------------------- 1. who you are */}
              <fieldset className="apply-step">
                <legend><span className="apply-n">1</span> Who you are</legend>

                <label className="apply-field">
                  <span>What kind of organisation are you?</span>
                  <select className="ctl" value={status} onChange={(e) => set('stated_org_type', e.target.value)}>
                    <option value="">Choose one…</option>
                    {form?.orgTypes.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
                  </select>
                </label>

                {reply && (
                  <div className={`apply-reply ${reply.tone}`}>
                    {reply.tone === 'stop' ? <IconAlert size={15} /> : reply.tone === 'ok' ? <IconCheck size={15} /> : <IconShield size={15} />}
                    <p>{reply.text}</p>
                  </div>
                )}

                {!barred && status && (
                  <>
                    <label className="apply-field">
                      <span>Organisation name</span>
                      <input className="ctl" value={str('org_name')} onChange={(e) => set('org_name', e.target.value)} />
                    </label>

                    {status === 'fiscally_sponsored' && (
                      <label className="apply-field">
                        <span>Your fiscal sponsor’s legal name</span>
                        <input className="ctl" value={str('fiscal_sponsor_name')} onChange={(e) => set('fiscal_sponsor_name', e.target.value)} placeholder="The organisation that would receive the grant" />
                      </label>
                    )}

                    {(status === 'public_charity' || status === 'unsure') && (
                      <label className="apply-field">
                        <span>EIN</span>
                        <input className="ctl" value={str('stated_ein')} onChange={(e) => set('stated_ein', e.target.value)} placeholder="12-3456789" />
                        <small>We use this to confirm your registration with the IRS. Without it we cannot check anything.</small>
                      </label>
                    )}

                    <div className="apply-row">
                      <label className="apply-field">
                        <span>City</span>
                        <input className="ctl" value={str('city')} onChange={(e) => set('city', e.target.value)} />
                      </label>
                      <label className="apply-field">
                        <span>State or region</span>
                        <input className="ctl" value={str('state')} onChange={(e) => set('state', e.target.value)} />
                      </label>
                      <label className="apply-field">
                        <span>Country</span>
                        <input className="ctl" maxLength={2} value={str('country')} onChange={(e) => set('country', e.target.value.toUpperCase())} placeholder="US" />
                      </label>
                    </div>

                    <div className="apply-row">
                      <label className="apply-field">
                        <span>Website</span>
                        <input className="ctl" value={str('website')} onChange={(e) => set('website', e.target.value)} />
                      </label>
                      <label className="apply-field">
                        <span>Your annual budget (USD)</span>
                        <input className="ctl" inputMode="numeric" value={str('annual_budget')} onChange={(e) => set('annual_budget', e.target.value.replace(/[^\d]/g, ''))} />
                        <small>So we can size a grant that helps rather than overwhelms.</small>
                      </label>
                    </div>
                  </>
                )}
              </fieldset>

              {/* -------------------------------------- 2. how to reach you */}
              {!barred && status && (
                <fieldset className="apply-step">
                  <legend><span className="apply-n">2</span> How to reach you</legend>
                  <div className="apply-row">
                    <label className="apply-field">
                      <span>Your name</span>
                      <input className="ctl" value={str('contact_name')} onChange={(e) => set('contact_name', e.target.value)} />
                    </label>
                    <label className="apply-field">
                      <span>Your role</span>
                      <input className="ctl" value={str('contact_role')} onChange={(e) => set('contact_role', e.target.value)} />
                    </label>
                    <label className="apply-field">
                      <span>Email</span>
                      <input className="ctl" type="email" value={str('contact_email')} onChange={(e) => set('contact_email', e.target.value)} />
                    </label>
                  </div>
                </fieldset>
              )}

              {/* ------------------------------------------- 3. the request */}
              {!barred && status && (
                <fieldset className="apply-step">
                  <legend><span className="apply-n">3</span> What you would do</legend>

                  <label className="apply-field">
                    <span>Which programme does this belong to?</span>
                    <select className="ctl" value={str('program_area')} onChange={(e) => set('program_area', e.target.value)}>
                      <option value="">I am not sure</option>
                      {form?.programs.map((p) => <option key={p} value={p}>{p}</option>)}
                    </select>
                    <small>If none of them fits, leave it and tell us in the description. We would rather read it than have it filed wrongly.</small>
                  </label>

                  <label className="apply-field">
                    <span>What would you call this work?</span>
                    <input className="ctl" value={str('project_title')} onChange={(e) => set('project_title', e.target.value)} />
                  </label>

                  <label className="apply-field">
                    <span>What is the work, and who is it for?</span>
                    <textarea
                      className="ctl"
                      rows={9}
                      value={str('summary')}
                      onChange={(e) => set('summary', e.target.value)}
                      placeholder="What you would do, who it reaches, and what would be different if it worked."
                    />
                    <small className={summaryLen > 0 && summaryLen < 240 ? 'warnish' : undefined}>
                      {summaryLen === 0
                        ? 'A few paragraphs. We would rather have the substance than a polished pitch.'
                        : summaryLen < 240
                        ? `${summaryLen} characters. Below about 240 we usually have to come back and ask — it is worth a few more sentences now.`
                        : `${summaryLen} characters. That is enough to assess.`}
                    </small>
                  </label>

                  <label className="apply-field">
                    <span>Who does it reach?</span>
                    <input className="ctl" value={str('population_served')} onChange={(e) => set('population_served', e.target.value)} placeholder="The people the work is for" />
                  </label>

                  <div className="apply-row">
                    <label className="apply-field">
                      <span>Amount requested (USD)</span>
                      <input className="ctl" inputMode="numeric" value={str('amount_requested')} onChange={(e) => set('amount_requested', e.target.value.replace(/[^\d]/g, ''))} />
                    </label>
                    <label className="apply-field">
                      <span>Over how many months?</span>
                      <input className="ctl" inputMode="numeric" value={str('period_months')} onChange={(e) => set('period_months', e.target.value.replace(/[^\d]/g, ''))} />
                    </label>
                  </div>
                </fieldset>
              )}

              {/* --------------------------------------- 4. what you attach */}
              {!barred && status && (
                <fieldset className="apply-step">
                  <legend><span className="apply-n">4</span> What you are sending with it</legend>
                  <p className="apply-hint">
                    Tick what you have. Nothing here is compulsory, but an application without a
                    budget usually comes back to you with a question, and that costs you two weeks.
                  </p>
                  <div className="apply-checks">
                    {form?.attachmentOptions.map((o) => (
                      <label key={o} className="apply-check">
                        <input
                          type="checkbox"
                          checked={attachments.includes(o)}
                          onChange={(e) =>
                            set('attachments', e.target.checked ? [...attachments, o] : attachments.filter((x) => x !== o))
                          }
                        />
                        {o}
                      </label>
                    ))}
                  </div>
                  <label className="apply-field" style={{ marginTop: 14 }}>
                    <span>How did you hear about us?</span>
                    <input className="ctl" value={str('heard_via')} onChange={(e) => set('heard_via', e.target.value)} />
                  </label>
                </fieldset>
              )}

              {problem && (
                <div className="apply-reply stop">
                  <IconAlert size={15} />
                  <p>
                    Nothing was submitted. {problem.length === 1 ? problem[0] : `We still need: ${problem.join(', ')}.`}
                  </p>
                </div>
              )}

              {!barred && status && (
                <div className="apply-submit">
                  <button className="pub-btn" disabled={!ready || busy} onClick={submit}>
                    {busy ? 'Sending…' : 'Submit application'}
                  </button>
                  <span className="pub-muted">
                    You will get a reference straight away. Nothing is final until we write to you.
                  </span>
                </div>
              )}
            </div>
            </div>
          </section>
        </>
      )}

      <footer className="pub-foot">
        <div className="pub-inner">
          <p className="pub-foot-demo">
            <strong>Synthetic demo data.</strong> This form is part of a portfolio
            demonstration of a grants management system. It is not affiliated with, endorsed
            by, or operated by Anthropic, no real grant programme is accepting applications
            through it, and anything entered here stays in a local demonstration database.
          </p>
        </div>
      </footer>
    </div>
  );
}
