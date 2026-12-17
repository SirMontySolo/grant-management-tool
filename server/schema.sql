-- ============================================================================
-- Grants management system — schema
-- Design notes:
--  * Every mutating route writes to activity_log. The log is the audit trail;
--    nothing is hard-deleted that an auditor might need.
--  * Diligence is modelled as discrete, individually-expiring checks rather than
--    columns on the org, because the thing that bites you is a check that was
--    done once and went stale — and because an auditor asks "show me the check,
--    who ran it, when, and the evidence".
--  * Conditions and deliverables are first-class so the rules engine can reason
--    about "unmet condition" and "missing document" without string-matching notes.
-- ============================================================================

PRAGMA foreign_keys = ON;

-- --------------------------------------------------------------------------
-- People at Anthropic who touch a grant
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS staff (
  id            INTEGER PRIMARY KEY,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,
  title         TEXT,
  department    TEXT,                 -- Public Benefit, Legal, Finance, Comms, Tax
  is_active     INTEGER NOT NULL DEFAULT 1
);

-- --------------------------------------------------------------------------
-- Organizations: grantees, fiscal sponsors, DAF sponsors, regranting intermediaries
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS organizations (
  id                  INTEGER PRIMARY KEY,
  legal_name          TEXT NOT NULL,
  dba                 TEXT,
  ein                 TEXT,                       -- NULL for foreign orgs
  registration_id     TEXT,                       -- non-US charity registration number
  org_type            TEXT NOT NULL,              -- see docs/DOMAIN.md
  foundation_status   TEXT,                       -- 509(a)(1) / 509(a)(2) / 509(a)(3) / private_foundation
  website             TEXT,
  mission             TEXT,
  country             TEXT NOT NULL DEFAULT 'US',
  city                TEXT,
  state               TEXT,
  address             TEXT,
  postal_code         TEXT,
  is_fiscal_sponsor   INTEGER NOT NULL DEFAULT 0,
  is_daf_sponsor      INTEGER NOT NULL DEFAULT 0,
  fiscal_sponsor_id   INTEGER REFERENCES organizations(id),
  risk_tier           TEXT NOT NULL DEFAULT 'standard',   -- low | standard | elevated
  financial_health    TEXT,                       -- strong | adequate | watch | concern
  fh_fiscal_year      INTEGER,
  fh_total_revenue    REAL,
  fh_total_expenses   REAL,
  fh_net_assets       REAL,
  fh_months_reserve   REAL,
  fh_program_ratio    REAL,
  fh_audit_opinion    TEXT,
  fh_going_concern    INTEGER NOT NULL DEFAULT 0,
  payment_method      TEXT,                       -- ach | wire | check | daf_grant
  notes               TEXT,
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_org_name ON organizations(legal_name);

CREATE TABLE IF NOT EXISTS contacts (
  id          INTEGER PRIMARY KEY,
  org_id      INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  title       TEXT,
  email       TEXT,
  phone       TEXT,
  is_primary  INTEGER NOT NULL DEFAULT 0
);

-- --------------------------------------------------------------------------
-- Diligence: one row per discrete check, with its own expiry
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS diligence_checks (
  id              INTEGER PRIMARY KEY,
  org_id          INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  check_type      TEXT NOT NULL,     -- irs_pub78 | irs_auto_revocation | ofac_sdn |
                                     -- equivalency_determination | financial_review |
                                     -- fiscal_sponsorship | banking_verification |
                                     -- w9 | w8ben_e | anti_terrorism_cert | grant_history
  status          TEXT NOT NULL,     -- passed | failed | pending | not_applicable | waived
  performed_at    TEXT,
  performed_by    TEXT,
  expires_at      TEXT,              -- NULL = does not expire
  result_summary  TEXT,
  reference       TEXT,              -- e.g. BMF ruling date, NGOsource ED id, SDN screen id
  notes           TEXT,
  document_id     INTEGER,
  created_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_dil_org ON diligence_checks(org_id, check_type);

-- --------------------------------------------------------------------------
-- Grants
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS grants (
  id                   INTEGER PRIMARY KEY,
  grant_number         TEXT NOT NULL UNIQUE,
  org_id               INTEGER NOT NULL REFERENCES organizations(id),
  title                TEXT NOT NULL,
  program_area         TEXT NOT NULL,
  grant_type           TEXT NOT NULL,   -- general_operating | project_support | sponsorship |
                                        -- capacity_building | rapid_response | matching_gift
  purpose_statement    TEXT,
  amount               REAL NOT NULL,
  currency             TEXT NOT NULL DEFAULT 'USD',
  fx_rate              REAL NOT NULL DEFAULT 1.0,
  usd_amount           REAL NOT NULL,
  vehicle              TEXT NOT NULL,   -- direct | daf | fiscal_sponsor | intermediary
  daf_sponsor_id       INTEGER REFERENCES organizations(id),
  fiscal_sponsor_id    INTEGER REFERENCES organizations(id),
  stage                TEXT NOT NULL,   -- intake | diligence | approval | agreement |
                                        -- active | closeout | closed | declined | withdrawn | on_hold
  fiscal_year          INTEGER NOT NULL,
  period_start         TEXT,
  period_end           TEXT,
  gl_account           TEXT,
  cost_center          TEXT,
  is_multi_year        INTEGER NOT NULL DEFAULT 0,
  is_restricted        INTEGER NOT NULL DEFAULT 0,
  requires_er          INTEGER NOT NULL DEFAULT 0,  -- expenditure responsibility
  requires_ed          INTEGER NOT NULL DEFAULT 0,  -- equivalency determination
  coi_disclosed        INTEGER NOT NULL DEFAULT 0,
  coi_description      TEXT,
  coi_cleared_at       TEXT,
  coi_cleared_by       TEXT,
  benefits_received    INTEGER NOT NULL DEFAULT 0,  -- goods/services back to Anthropic
  benefits_description TEXT,
  benefits_fmv         REAL NOT NULL DEFAULT 0,     -- fair market value of return benefit
  publicity_consent    TEXT NOT NULL DEFAULT 'pending', -- granted | withheld | pending
  public_report_ok     INTEGER NOT NULL DEFAULT 1,  -- may be named in the Public Benefit Report
  program_officer      TEXT,
  grants_manager       TEXT,
  requested_at         TEXT,
  decision_at          TEXT,
  declined_reason      TEXT,
  closed_at            TEXT,
  closeout_note        TEXT,
  renewal_of_id        INTEGER REFERENCES grants(id),
  created_at           TEXT NOT NULL,
  updated_at           TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_grant_stage ON grants(stage);
CREATE INDEX IF NOT EXISTS idx_grant_fy ON grants(fiscal_year);
CREATE INDEX IF NOT EXISTS idx_grant_org ON grants(org_id);

-- --------------------------------------------------------------------------
-- Conditions — "unmet condition before it becomes a problem"
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS conditions (
  id             INTEGER PRIMARY KEY,
  grant_id       INTEGER NOT NULL REFERENCES grants(id) ON DELETE CASCADE,
  description    TEXT NOT NULL,
  condition_type TEXT NOT NULL,   -- precedent_to_payment | ongoing | reporting | closeout
  due_date       TEXT,
  status         TEXT NOT NULL DEFAULT 'open',  -- open | satisfied | waived
  satisfied_at   TEXT,
  satisfied_by   TEXT,
  evidence_note  TEXT,
  created_at     TEXT NOT NULL
);

-- --------------------------------------------------------------------------
-- Internal review routing: Legal / Finance / Comms / Tax / Conflicts / Exec
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS approvals (
  id            INTEGER PRIMARY KEY,
  grant_id      INTEGER NOT NULL REFERENCES grants(id) ON DELETE CASCADE,
  role          TEXT NOT NULL,   -- legal | finance | communications | tax | conflicts | executive
  reviewer      TEXT,
  status        TEXT NOT NULL DEFAULT 'not_started', -- not_started | pending | approved |
                                                     -- changes_requested | rejected | not_applicable
  sla_days      INTEGER NOT NULL DEFAULT 5,
  requested_at  TEXT,
  responded_at  TEXT,
  comments      TEXT,
  required      INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_appr_grant ON approvals(grant_id);

-- --------------------------------------------------------------------------
-- Agreements and templates
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS agreement_templates (
  id                   INTEGER PRIMARY KEY,
  name                 TEXT NOT NULL,
  code                 TEXT NOT NULL UNIQUE,
  description          TEXT,
  applies_to           TEXT,            -- JSON: {vehicle:[], grant_type:[], requires_er:bool}
  version              TEXT NOT NULL,
  body                 TEXT NOT NULL,   -- markdown with {{merge_fields}}
  requires_legal_review INTEGER NOT NULL DEFAULT 0,
  is_active            INTEGER NOT NULL DEFAULT 1,
  updated_at           TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS agreements (
  id                 INTEGER PRIMARY KEY,
  grant_id           INTEGER NOT NULL REFERENCES grants(id) ON DELETE CASCADE,
  template_id        INTEGER REFERENCES agreement_templates(id),
  template_version   TEXT,
  status             TEXT NOT NULL DEFAULT 'not_started',
                     -- not_started | drafting | in_legal_review | sent | partially_executed |
                     -- executed | amended | terminated
  drafted_at         TEXT,
  sent_at            TEXT,
  grantee_signed_at  TEXT,
  anthropic_signed_at TEXT,
  effective_date     TEXT,
  special_terms      TEXT,
  includes_er_terms  INTEGER NOT NULL DEFAULT 0,
  body_snapshot      TEXT,              -- rendered text as sent, for the audit file
  amendment_of_id    INTEGER REFERENCES agreements(id),
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);

-- --------------------------------------------------------------------------
-- Money out
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS payment_batches (
  id             INTEGER PRIMARY KEY,
  batch_number   TEXT NOT NULL UNIQUE,
  pay_date       TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'open', -- open | submitted | posted
  created_at     TEXT NOT NULL,
  created_by     TEXT,
  submitted_at   TEXT,
  finance_ref    TEXT,
  note           TEXT
);

CREATE TABLE IF NOT EXISTS payments (
  id              INTEGER PRIMARY KEY,
  grant_id        INTEGER NOT NULL REFERENCES grants(id) ON DELETE CASCADE,
  installment_no  INTEGER NOT NULL,
  scheduled_date  TEXT NOT NULL,
  amount          REAL NOT NULL,
  currency        TEXT NOT NULL DEFAULT 'USD',
  usd_amount      REAL NOT NULL,
  status          TEXT NOT NULL DEFAULT 'scheduled',
                  -- scheduled | pending_conditions | approved | submitted | paid |
                  -- on_hold | cancelled | returned
  condition_id    INTEGER REFERENCES conditions(id),
  condition_text  TEXT,
  approved_at     TEXT,
  approved_by     TEXT,
  batch_id        INTEGER REFERENCES payment_batches(id),
  submitted_at    TEXT,
  paid_date       TEXT,
  method          TEXT,
  reference       TEXT,            -- check no / wire confirmation / DAF grant id
  reconciled_at   TEXT,
  reconciled_by   TEXT,
  gl_period       TEXT,
  note            TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pay_grant ON payments(grant_id);
CREATE INDEX IF NOT EXISTS idx_pay_sched ON payments(scheduled_date, status);

-- --------------------------------------------------------------------------
-- What the grantee owes us back
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS deliverables (
  id              INTEGER PRIMARY KEY,
  grant_id        INTEGER NOT NULL REFERENCES grants(id) ON DELETE CASCADE,
  kind            TEXT NOT NULL,  -- interim_narrative | final_narrative | financial_report |
                                  -- er_report | metrics | audited_financials | receipt
  title           TEXT NOT NULL,
  due_date        TEXT NOT NULL,
  period_start    TEXT,
  period_end      TEXT,
  status          TEXT NOT NULL DEFAULT 'scheduled',
                  -- scheduled | requested | received | under_review | accepted | returned | waived
  received_at     TEXT,
  reviewed_by     TEXT,
  reviewed_at     TEXT,
  review_note     TEXT,
  reminder_sent_at TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_del_grant ON deliverables(grant_id);
CREATE INDEX IF NOT EXISTS idx_del_due ON deliverables(due_date, status);

-- Monitoring & evaluation: measures the grantee agreed to report
CREATE TABLE IF NOT EXISTS metrics (
  id             INTEGER PRIMARY KEY,
  grant_id       INTEGER NOT NULL REFERENCES grants(id) ON DELETE CASCADE,
  deliverable_id INTEGER REFERENCES deliverables(id),
  name           TEXT NOT NULL,
  unit           TEXT,
  target_value   REAL,
  reported_value REAL,
  period_label   TEXT,
  note           TEXT
);

-- --------------------------------------------------------------------------
-- Document register (metadata only — files live in the DMS)
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS documents (
  id              INTEGER PRIMARY KEY,
  entity_type     TEXT NOT NULL,   -- grant | organization | payment | deliverable | agreement
  entity_id       INTEGER NOT NULL,
  grant_id        INTEGER REFERENCES grants(id) ON DELETE CASCADE,
  doc_type        TEXT NOT NULL,   -- determination_letter | w9 | w8ben_e | signed_agreement |
                                   -- proposal | budget | report | ed_memo | invoice | board_list | other
  title           TEXT NOT NULL,
  filename        TEXT,
  uploaded_at     TEXT NOT NULL,
  uploaded_by     TEXT,
  retention_until TEXT,
  is_audit_evidence INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_doc_entity ON documents(entity_type, entity_id);

-- --------------------------------------------------------------------------
-- Budget & forecast
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS budgets (
  id            INTEGER PRIMARY KEY,
  fiscal_year   INTEGER NOT NULL,
  program_area  TEXT NOT NULL,
  allocation    REAL NOT NULL,
  note          TEXT,
  UNIQUE(fiscal_year, program_area)
);

-- --------------------------------------------------------------------------
-- Grantee communications log
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS communications (
  id           INTEGER PRIMARY KEY,
  grant_id     INTEGER REFERENCES grants(id) ON DELETE CASCADE,
  org_id       INTEGER REFERENCES organizations(id) ON DELETE CASCADE,
  direction    TEXT NOT NULL,   -- inbound | outbound
  channel      TEXT NOT NULL,   -- email | call | meeting | portal
  subject      TEXT NOT NULL,
  body         TEXT,
  occurred_at  TEXT NOT NULL,
  logged_by    TEXT
);

-- --------------------------------------------------------------------------
-- Public benefit beyond grants (API credits, volunteering, pro bono, matching)
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public_benefit_entries (
  id            INTEGER PRIMARY KEY,
  fiscal_year   INTEGER NOT NULL,
  category      TEXT NOT NULL,  -- api_credits | volunteer_hours | pro_bono |
                                -- in_kind | matching_gifts | discounted_access
  description   TEXT NOT NULL,
  owning_team   TEXT,
  quantity      REAL,
  unit          TEXT,
  usd_value     REAL NOT NULL DEFAULT 0,
  org_id        INTEGER REFERENCES organizations(id),
  source        TEXT,
  verified      INTEGER NOT NULL DEFAULT 0,
  verified_by   TEXT,
  updated_at    TEXT NOT NULL
);

-- --------------------------------------------------------------------------
-- Tasks
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tasks (
  id          INTEGER PRIMARY KEY,
  title       TEXT NOT NULL,
  grant_id    INTEGER REFERENCES grants(id) ON DELETE CASCADE,
  org_id      INTEGER REFERENCES organizations(id) ON DELETE CASCADE,
  due_date    TEXT,
  assignee    TEXT,
  priority    TEXT NOT NULL DEFAULT 'normal',  -- high | normal | low
  status      TEXT NOT NULL DEFAULT 'open',    -- open | done
  note        TEXT,
  created_at  TEXT NOT NULL,
  completed_at TEXT
);

-- --------------------------------------------------------------------------
-- Audit trail
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS activity_log (
  id           INTEGER PRIMARY KEY,
  at           TEXT NOT NULL,
  actor        TEXT NOT NULL,
  entity_type  TEXT NOT NULL,
  entity_id    INTEGER,
  grant_id     INTEGER,
  action       TEXT NOT NULL,
  summary      TEXT NOT NULL,
  detail       TEXT            -- JSON of changed fields
);
CREATE INDEX IF NOT EXISTS idx_log_grant ON activity_log(grant_id, at);
CREATE INDEX IF NOT EXISTS idx_log_at ON activity_log(at);

-- Dismissals/acknowledgements of rule findings (with a reason, for the audit file)
CREATE TABLE IF NOT EXISTS finding_waivers (
  id          INTEGER PRIMARY KEY,
  code        TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id   INTEGER NOT NULL,
  reason      TEXT NOT NULL,
  waived_by   TEXT NOT NULL,
  waived_at   TEXT NOT NULL,
  expires_at  TEXT,
  UNIQUE(code, entity_type, entity_id)
);

-- ============================================================================
-- Agent tasks
--
-- Work a grants manager delegates: refreshing diligence, chasing reports,
-- moving a payment off a bank holiday, drafting an agreement. The design
-- follows the same rule as the rest of the system — nothing that changes a
-- grant, a payment or a diligence record happens without a human decision.
--
--  * An agent produces STEPS (what it looked at) and PROPOSALS (what it wants
--    to change). A proposal is inert until someone approves it, and applying
--    one writes to activity_log under the name of the person who approved it,
--    not the agent's.
--  * A QUESTION blocks the task. An agent that is unsure stops and asks rather
--    than guessing, which is the behaviour you want from anything near money.
--  * Notifications are per task and per channel, because "tell me on Slack
--    when this needs me" and "email me when it finishes" are different wants.
-- ============================================================================

CREATE TABLE IF NOT EXISTS agents (
  id               INTEGER PRIMARY KEY,
  key              TEXT NOT NULL UNIQUE,
  name             TEXT NOT NULL,
  summary          TEXT NOT NULL,       -- one line, shown on the picker
  detail           TEXT,                -- what it actually does, step by step
  scope_kind       TEXT NOT NULL,       -- organization | grant | deliverable | payment | portfolio
  scope_noun       TEXT NOT NULL,       -- "grantees", "reports", "instalments"
  writes           TEXT,                -- JSON array: what it can propose to change
  default_autonomy TEXT NOT NULL DEFAULT 'approve',  -- propose | approve | auto
  est_minutes      INTEGER,
  is_active        INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS agent_tasks (
  id              INTEGER PRIMARY KEY,
  task_number     TEXT NOT NULL UNIQUE,
  agent_key       TEXT NOT NULL REFERENCES agents(key),
  title           TEXT NOT NULL,
  instruction     TEXT,
  -- queued | running | needs_input | needs_review | paused | succeeded | failed | cancelled
  status          TEXT NOT NULL DEFAULT 'queued',
  autonomy        TEXT NOT NULL DEFAULT 'approve',
  scope_kind      TEXT NOT NULL,
  scope_ids       TEXT NOT NULL DEFAULT '[]',
  scope_label     TEXT,
  parent_task_id  INTEGER REFERENCES agent_tasks(id) ON DELETE SET NULL,
  origin          TEXT NOT NULL DEFAULT 'manual',   -- manual | selection | schedule | finding
  schedule        TEXT,                              -- NULL | daily | weekly | monthly
  next_run_at     TEXT,
  created_by      TEXT NOT NULL,
  created_at      TEXT NOT NULL,
  started_at      TEXT,
  finished_at     TEXT,
  last_event_at   TEXT,
  result_summary  TEXT,
  changes_applied INTEGER NOT NULL DEFAULT 0,
  notify_slack    INTEGER NOT NULL DEFAULT 0,
  notify_email    INTEGER NOT NULL DEFAULT 0,
  notify_sms      INTEGER NOT NULL DEFAULT 0,
  notify_on       TEXT NOT NULL DEFAULT 'needs_input,finished',
  slack_channel   TEXT,
  email_to        TEXT,
  sms_to          TEXT
);
CREATE INDEX IF NOT EXISTS idx_agent_task_status ON agent_tasks(status, created_at);

CREATE TABLE IF NOT EXISTS agent_task_events (
  id             INTEGER PRIMARY KEY,
  task_id        INTEGER NOT NULL REFERENCES agent_tasks(id) ON DELETE CASCADE,
  seq            INTEGER NOT NULL,
  at             TEXT NOT NULL,
  kind           TEXT NOT NULL,   -- step | message | question | proposal | result | error
  role           TEXT NOT NULL,   -- agent | human | system
  body           TEXT NOT NULL,
  detail         TEXT,
  -- step: pending|ok|warn|fail · question: open|answered · proposal: pending|approved|rejected
  status         TEXT,
  step_key       TEXT,            -- which playbook step this row is
  step_args      TEXT,            -- JSON
  action         TEXT,            -- JSON {op,table,id,data,summary} a proposal would apply
  grant_id       INTEGER REFERENCES grants(id) ON DELETE SET NULL,
  org_id         INTEGER REFERENCES organizations(id) ON DELETE SET NULL,
  decided_by     TEXT,
  decided_at     TEXT,
  decision_note  TEXT
);
CREATE INDEX IF NOT EXISTS idx_agent_event_task ON agent_task_events(task_id, seq);

-- Outbound notifications. Nothing leaves the machine in this build; the row is
-- the record of what would have been sent, and the UI says so.
CREATE TABLE IF NOT EXISTS agent_notifications (
  id        INTEGER PRIMARY KEY,
  task_id   INTEGER NOT NULL REFERENCES agent_tasks(id) ON DELETE CASCADE,
  at        TEXT NOT NULL,
  channel   TEXT NOT NULL,        -- slack | email | sms
  target    TEXT NOT NULL,
  event     TEXT NOT NULL,        -- started | needs_input | needs_review | finished | failed
  subject   TEXT NOT NULL,
  body      TEXT,
  status    TEXT NOT NULL DEFAULT 'simulated'
);
CREATE INDEX IF NOT EXISTS idx_agent_notif_task ON agent_notifications(task_id, at);

-- One row: where notifications go by default when a task does not say.
CREATE TABLE IF NOT EXISTS notification_settings (
  id             INTEGER PRIMARY KEY CHECK (id = 1),
  slack_enabled  INTEGER NOT NULL DEFAULT 1,
  slack_channel  TEXT,
  email_enabled  INTEGER NOT NULL DEFAULT 1,
  email_to       TEXT,
  sms_enabled    INTEGER NOT NULL DEFAULT 0,
  sms_to         TEXT,
  quiet_from     TEXT,
  quiet_to       TEXT
);

-- --------------------------------------------------------------------------
-- Inbound applications
--
-- An application is not a grant, and the difference matters. A grant is a
-- commitment the company has made and has to honour; an application is a
-- request from someone outside, most of which will be declined. Keeping them
-- in separate tables means an unfunded request never has to be filtered out of
-- a payment query, a budget total or the public report, and a declined
-- applicant is not carrying a grant number they were never given.
--
-- Everything in this table is what the applicant said about themselves. None
-- of it is verified until the application reaches diligence and becomes an
-- organisation record of its own. The column names say `stated_` where that
-- distinction is easy to forget.
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS applications (
  id                  INTEGER PRIMARY KEY,
  ref                 TEXT NOT NULL UNIQUE,     -- APP-2026-0001
  submitted_at        TEXT NOT NULL,
  fiscal_year         INTEGER NOT NULL,

  -- the applicant, as they describe themselves
  org_name            TEXT NOT NULL,
  stated_org_type     TEXT NOT NULL,   -- public_charity | fiscally_sponsored | foreign_charity |
                                       -- government | individual | for_profit | unsure
  stated_ein          TEXT,
  fiscal_sponsor_name TEXT,
  country             TEXT NOT NULL DEFAULT 'US',
  state               TEXT,
  city                TEXT,
  website             TEXT,
  annual_budget       REAL,

  contact_name        TEXT NOT NULL,
  contact_email       TEXT NOT NULL,
  contact_role        TEXT,

  -- the request
  program_area        TEXT,
  project_title       TEXT NOT NULL,
  summary             TEXT NOT NULL,
  amount_requested    REAL NOT NULL,
  currency            TEXT NOT NULL DEFAULT 'USD',
  period_months       INTEGER,
  population_served   TEXT,
  attachments         TEXT,            -- JSON array of what they said they sent
  prior_grantee       INTEGER NOT NULL DEFAULT 0,
  heard_via           TEXT,

  -- where it has got to
  round               TEXT NOT NULL DEFAULT 'received',
                                       -- received | screening | shortlist | diligence |
                                       -- invited | declined | withdrawn
  round_changed_at    TEXT,
  assigned_to         TEXT,
  decline_reason      TEXT,
  internal_note       TEXT,
  org_id              INTEGER REFERENCES organizations(id),
  grant_id            INTEGER REFERENCES grants(id),

  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_applications_round ON applications(round, submitted_at);
CREATE INDEX IF NOT EXISTS idx_applications_fy ON applications(fiscal_year);

-- Each move from one round to the next, with who did it and why. An applicant
-- is entitled to a straight answer about how long they sat where.
CREATE TABLE IF NOT EXISTS application_events (
  id              INTEGER PRIMARY KEY,
  application_id  INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  at              TEXT NOT NULL,
  actor           TEXT NOT NULL,
  kind            TEXT NOT NULL,   -- submitted | round | note | outreach | converted
  from_round      TEXT,
  to_round        TEXT,
  summary         TEXT NOT NULL,
  detail          TEXT
);
CREATE INDEX IF NOT EXISTS idx_app_events ON application_events(application_id, at);

-- Outreach to an applicant, drafted and waiting on a person.
--
-- This is deliberately not a row in `communications`. That table is a log of
-- things that happened; a draft has not happened. Writing a draft there would
-- make the grantee's correspondence history a record of what we meant to say,
-- which is worse than useless at audit. A draft moves into `communications`
-- only when someone approves it.
CREATE TABLE IF NOT EXISTS outreach_drafts (
  id              INTEGER PRIMARY KEY,
  application_id  INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  kind            TEXT NOT NULL,   -- acknowledgement | advanced | request_info |
                                   -- declined | invitation
  to_name         TEXT,
  to_email        TEXT,
  subject         TEXT NOT NULL,
  body            TEXT NOT NULL,
  reason          TEXT,            -- why this draft exists at all
  status          TEXT NOT NULL DEFAULT 'draft',  -- draft | approved | discarded | superseded
  drafted_at      TEXT NOT NULL,
  drafted_by      TEXT NOT NULL,
  decided_at      TEXT,
  decided_by      TEXT,
  decided_note    TEXT
);
CREATE INDEX IF NOT EXISTS idx_outreach_app ON outreach_drafts(application_id, status);

-- --------------------------------------------------------------------------
-- Employee giving
--
-- A matched gift is a charitable contribution by the company, not a payroll
-- perk. That single fact decides the shape of these tables: a match that is
-- approved has to be payable, reportable and defensible on the same terms as
-- any other grant, and it has to be refused for the same reasons — a gift to
-- a body that is not a public charity, a gift where the donor got something
-- back, a contribution into a donor-advised fund that has not yet reached a
-- working charity.
--
-- So the employee's gift and the company's match are stored as two different
-- things on one row. What the employee did is theirs and is never edited by
-- us; what the company decided is ours and carries a decider and a reason.
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS giving_policy (
  id                  INTEGER PRIMARY KEY CHECK (id = 1),
  fiscal_year         INTEGER NOT NULL,
  match_ratio         REAL NOT NULL DEFAULT 1.0,   -- 1.0 = dollar for dollar
  annual_cap_usd      REAL NOT NULL DEFAULT 25000, -- matched per employee per year
  minimum_gift_usd    REAL NOT NULL DEFAULT 25,
  volunteer_rate_usd  REAL NOT NULL DEFAULT 30,    -- dollars-for-doers, per hour
  volunteer_hours_cap REAL NOT NULL DEFAULT 40,    -- paid hours per employee per year
  updated_at          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS employee_gifts (
  id               INTEGER PRIMARY KEY,
  ref              TEXT NOT NULL UNIQUE,         -- EG-2026-0001
  staff_name       TEXT NOT NULL,
  staff_email      TEXT NOT NULL,
  fiscal_year      INTEGER NOT NULL,

  -- what the employee did
  kind             TEXT NOT NULL,   -- one_off | payroll | volunteer_hours
  org_id           INTEGER REFERENCES organizations(id),
  org_name         TEXT NOT NULL,   -- as the employee wrote it
  org_ein          TEXT,
  org_kind         TEXT,            -- public_charity | daf | political | individual |
                                    -- religious_sectarian | school_tuition | membership |
                                    -- foreign_charity | unknown
  amount_usd       REAL NOT NULL DEFAULT 0,
  hours            REAL,
  benefit_received REAL NOT NULL DEFAULT 0,  -- fair market value of anything received back
  benefit_note     TEXT,
  occurred_at      TEXT NOT NULL,
  receipt_ref      TEXT,            -- NULL means no receipt on file
  note             TEXT,

  -- what the company decided
  match_requested  INTEGER NOT NULL DEFAULT 0,
  match_status     TEXT NOT NULL DEFAULT 'not_requested',
                                    -- not_requested | pending | approved | declined | paid
  match_amount_usd REAL NOT NULL DEFAULT 0,
  match_decided_at TEXT,
  match_decided_by TEXT,
  match_note       TEXT,            -- why it was approved at this figure, or refused
  paid_at          TEXT,

  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_gifts_staff ON employee_gifts(staff_email, fiscal_year);
CREATE INDEX IF NOT EXISTS idx_gifts_match ON employee_gifts(match_status);

-- A standing instruction out of payroll. Kept apart from the gifts it
-- generates so that stopping a pledge never rewrites what was already given.
CREATE TABLE IF NOT EXISTS payroll_pledges (
  id             INTEGER PRIMARY KEY,
  staff_name     TEXT NOT NULL,
  staff_email    TEXT NOT NULL,
  org_id         INTEGER REFERENCES organizations(id),
  org_name       TEXT NOT NULL,
  per_period_usd REAL NOT NULL,
  periods_per_yr INTEGER NOT NULL DEFAULT 24,
  started_at     TEXT NOT NULL,
  ended_at       TEXT,
  created_at     TEXT NOT NULL
);
