export type Severity = 'blocker' | 'warning' | 'advisory';

export type Stage =
  | 'intake'
  | 'diligence'
  | 'approval'
  | 'agreement'
  | 'active'
  | 'closeout'
  | 'closed'
  | 'declined'
  | 'withdrawn'
  | 'on_hold';

export interface Finding {
  id: string;
  code: string;
  severity: Severity;
  title: string;
  detail: string;
  remedy: string;
  entityType: string;
  entityId: number;
  grantId?: number;
  grantNumber?: string;
  grantTitle?: string;
  orgId?: number;
  orgName?: string;
  programArea?: string;
  checkType?: string;
  role?: string;
  dueDate?: string;
  amount?: number;
  affects: { grantId: number; grantNumber: string; grantTitle: string }[];
  waived: boolean;
  waiveReason?: string;
  waivedBy?: string;
  waivedAt?: string;
}

export interface Grant {
  id: number;
  grant_number: string;
  org_id: number;
  org_name?: string;
  title: string;
  program_area: string;
  grant_type: string;
  purpose_statement: string | null;
  amount: number;
  currency: string;
  fx_rate: number;
  usd_amount: number;
  vehicle: string;
  daf_sponsor_id: number | null;
  fiscal_sponsor_id: number | null;
  stage: Stage;
  fiscal_year: number;
  period_start: string | null;
  period_end: string | null;
  gl_account: string | null;
  cost_center: string | null;
  is_multi_year: number;
  is_restricted: number;
  requires_er: number;
  requires_ed: number;
  coi_disclosed: number;
  coi_description: string | null;
  coi_cleared_at: string | null;
  coi_cleared_by: string | null;
  benefits_received: number;
  benefits_description: string | null;
  benefits_fmv: number;
  publicity_consent: 'granted' | 'withheld' | 'pending';
  public_report_ok: number;
  program_officer: string | null;
  grants_manager: string | null;
  requested_at: string | null;
  decision_at: string | null;
  declined_reason: string | null;
  closed_at: string | null;
  closeout_note: string | null;
  country?: string;
  org_type?: string;
  city?: string | null;
  state?: string | null;
  paid_amount?: number;
  open_deliverables?: number;
  next_payment_date?: string | null;
  findings?: Record<Severity, number>;
}

export interface Organization {
  id: number;
  legal_name: string;
  dba: string | null;
  ein: string | null;
  registration_id: string | null;
  org_type: string;
  foundation_status: string | null;
  website: string | null;
  mission: string | null;
  country: string;
  city: string | null;
  state: string | null;
  address: string | null;
  postal_code: string | null;
  is_fiscal_sponsor: number;
  is_daf_sponsor: number;
  fiscal_sponsor_id: number | null;
  risk_tier: string;
  financial_health: string | null;
  fh_fiscal_year: number | null;
  fh_total_revenue: number | null;
  fh_total_expenses: number | null;
  fh_net_assets: number | null;
  fh_months_reserve: number | null;
  fh_program_ratio: number | null;
  fh_audit_opinion: string | null;
  fh_going_concern: number;
  payment_method: string | null;
  notes: string | null;
  grant_count?: number;
  total_committed?: number;
  total_paid?: number;
  diligence_status?: string;
  findings?: { blocker: number; warning: number };
}

export interface DiligenceCheck {
  id: number;
  org_id: number;
  check_type: string;
  status: 'passed' | 'failed' | 'pending' | 'not_applicable' | 'waived';
  performed_at: string | null;
  performed_by: string | null;
  expires_at: string | null;
  result_summary: string | null;
  reference: string | null;
  notes: string | null;
}

export interface Payment {
  id: number;
  grant_id: number;
  installment_no: number;
  scheduled_date: string;
  amount: number;
  currency: string;
  usd_amount: number;
  status: string;
  condition_id: number | null;
  condition_text: string | null;
  approved_at: string | null;
  approved_by: string | null;
  batch_id: number | null;
  paid_date: string | null;
  method: string | null;
  reference: string | null;
  reconciled_at: string | null;
  gl_period: string | null;
  note: string | null;
  grant_number?: string;
  grant_title?: string;
  org_name?: string;
  program_area?: string;
  agreement_status?: string;
  org_id?: number;
  org_payment_method?: string | null;
  country?: string;
  condition_description?: string;
  condition_status?: string;
  banking_day?: boolean;
  holiday?: string | null;
  settles_on?: string;
  days_out?: number;
  blockers?: { code: string; title: string }[];
  condition_open?: boolean;
  releasable?: boolean;
}

export interface Deliverable {
  id: number;
  grant_id: number;
  kind: string;
  title: string;
  due_date: string;
  period_start: string | null;
  period_end: string | null;
  status: string;
  received_at: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_note: string | null;
  reminder_sent_at: string | null;
  grant_number?: string;
  grant_title?: string;
  org_name?: string;
  org_id?: number;
  program_area?: string;
  stage?: string;
  fiscal_year?: number;
  usd_amount?: number;
  days_out?: number;
}

export interface Approval {
  id: number;
  grant_id: number;
  role: string;
  reviewer: string | null;
  status: string;
  sla_days: number;
  requested_at: string | null;
  responded_at: string | null;
  comments: string | null;
  required: number;
}

export interface Agreement {
  id: number;
  grant_id: number;
  template_id: number | null;
  template_version: string | null;
  status: string;
  drafted_at: string | null;
  sent_at: string | null;
  grantee_signed_at: string | null;
  anthropic_signed_at: string | null;
  effective_date: string | null;
  special_terms: string | null;
  includes_er_terms: number;
  body_snapshot: string | null;
}

export interface Condition {
  id: number;
  grant_id: number;
  description: string;
  condition_type: string;
  due_date: string | null;
  status: string;
  satisfied_at: string | null;
  satisfied_by: string | null;
  evidence_note: string | null;
}

export interface GrantDoc {
  id: number;
  entity_type: string;
  entity_id: number;
  grant_id: number | null;
  doc_type: string;
  title: string;
  filename: string | null;
  uploaded_at: string;
  uploaded_by: string | null;
  retention_until: string | null;
  is_audit_evidence: number;
}

export interface Metric {
  id: number;
  grant_id: number;
  name: string;
  unit: string | null;
  target_value: number | null;
  reported_value: number | null;
  period_label: string | null;
  note: string | null;
  grant_number?: string;
  org_name?: string;
  program_area?: string;
}

export interface Activity {
  id: number;
  at: string;
  actor: string;
  entity_type: string;
  entity_id: number | null;
  grant_id: number | null;
  action: string;
  summary: string;
  detail: string | null;
  grant_number?: string;
}

export interface Communication {
  id: number;
  grant_id: number | null;
  org_id: number | null;
  direction: string;
  channel: string;
  subject: string;
  body: string | null;
  occurred_at: string;
  logged_by: string | null;
  grant_number?: string;
  org_name?: string;
}

export interface Task {
  id: number;
  title: string;
  grant_id: number | null;
  due_date: string | null;
  assignee: string | null;
  priority: string;
  status: string;
  note: string | null;
  grant_number?: string;
}

export interface Bootstrap {
  today: string;
  me: { id: number; name: string; email: string; title: string; department: string };
  staff: { id: number; name: string; email: string; title: string; department: string }[];
  organizations: Organization[];
  programAreas: string[];
  fiscalYears: number[];
  templates: {
    id: number;
    code: string;
    name: string;
    version: string;
    description: string;
    requires_legal_review: number;
  }[];
  stages: string[];
}

export interface GrantDetail {
  grant: Grant;
  organization: Organization;
  contact: { id: number; name: string; title: string; email: string; phone: string } | null;
  sponsor: Organization | null;
  dafSponsor: Organization | null;
  payments: Payment[];
  deliverables: Deliverable[];
  approvals: Approval[];
  conditions: Condition[];
  agreement: Agreement | null;
  documents: GrantDoc[];
  metrics: Metric[];
  communications: Communication[];
  diligence: DiligenceCheck[];
  activity: Activity[];
  findings: Finding[];
  requiredApprovals: string[];
  requiredChecks: string[];
  suggestedTemplate: string;
}

export interface BudgetLine {
  id: number;
  fiscal_year: number;
  program_area: string;
  allocation: number;
  committed: number;
  pipeline: number;
  paid: number;
  scheduled: number;
  remaining: number;
  grants: number;
  utilization: number;
  note: string | null;
}

/* ------------------------------------------------------------ agent tasks */

export type TaskStatus =
  | 'queued' | 'running' | 'needs_input' | 'needs_review'
  | 'paused' | 'succeeded' | 'failed' | 'cancelled' | 'scheduled';

export interface Agent {
  key: string;
  name: string;
  summary: string;
  detail?: string;
  scope_kind: 'organization' | 'grant' | 'deliverable' | 'payment' | 'portfolio';
  scope_noun: string;
  writes: string[];
  default_autonomy: 'approve' | 'auto';
  est_minutes?: number;
  suggested_count?: number;
}

export interface ScopeOption {
  id: number;
  label: string;
  sub?: string;
  urgent?: boolean;
}

export interface AgentTask {
  id: number;
  task_number: string;
  agent_key: string;
  agent_name: string;
  title: string;
  instruction?: string | null;
  status: TaskStatus;
  autonomy: 'approve' | 'auto';
  scope_kind: Agent['scope_kind'];
  scope_ids: number[];
  scope_label?: string | null;
  parent_task_id?: number | null;
  origin: 'manual' | 'selection' | 'schedule' | 'finding';
  schedule?: string | null;
  next_run_at?: string | null;
  created_by: string;
  created_at: string;
  started_at?: string | null;
  finished_at?: string | null;
  last_event_at?: string | null;
  result_summary?: string | null;
  changes_applied: number;
  notify_slack: number;
  notify_email: number;
  notify_sms: number;
  notify_on: string[];
  slack_channel?: string | null;
  email_to?: string | null;
  sms_to?: string | null;
  steps: number;
  steps_done: number;
  proposals_pending: number;
  proposals_approved: number;
  questions_open: number;
}

export interface TaskEvent {
  id: number;
  task_id: number;
  seq: number;
  at: string;
  kind: 'step' | 'message' | 'question' | 'proposal' | 'result' | 'error';
  role: 'agent' | 'human' | 'system';
  body: string;
  detail?: string | null;
  status?: string | null;
  step_key?: string | null;
  action?: { summary: string; ops: { op: string; table: string; id?: number }[] } | null;
  grant_id?: number | null;
  org_id?: number | null;
  decided_by?: string | null;
  decided_at?: string | null;
  decision_note?: string | null;
}

export interface AgentNotification {
  id: number;
  task_id: number;
  at: string;
  channel: 'slack' | 'email' | 'sms';
  target: string;
  event: string;
  subject: string;
  body?: string | null;
  status: string;
  task_number?: string;
}

export interface TaskDetail {
  task: AgentTask;
  agent: Agent;
  events: TaskEvent[];
  scope: { id: number; label: string; to?: string }[];
  notifications: AgentNotification[];
  runs: AgentTask[];
  parent?: { id: number; task_number: string; title: string } | null;
}

export interface NotificationSettings {
  slack_enabled: number;
  slack_channel?: string | null;
  email_enabled: number;
  email_to?: string | null;
  sms_enabled: number;
  sms_to?: string | null;
  quiet_from?: string | null;
  quiet_to?: string | null;
}

/* ------------------------------------------------- talking to an agent first */

export type BriefTone = 'ask' | 'guard' | 'quiet' | 'urgent';

export interface BriefBullet {
  text: string;
  tone?: BriefTone | null;
}

export interface BriefAction {
  kind: 'select' | 'note';
  label: string;
  ids?: number[];
  text?: string;
}

export interface BriefAnswer {
  body: string;
  bullets?: BriefBullet[];
  detail?: string;
  actions?: BriefAction[];
}

export interface BriefReply {
  intent: string | null;
  answer: BriefAnswer;
  chips: { id: string; label: string }[];
}

/** One turn of the pre-run conversation, kept so it can be filed on the task. */
export interface BriefTurn extends BriefAnswer {
  role: 'human' | 'agent';
  onIds?: number[];
}

/* ---------------------------------------------------------- public site --
   What /api/public/fund returns. Deliberately a narrow shape: if a field is
   not here, the public page cannot render it, whatever the database holds. */

export interface FundRecipient {
  id: number;
  grant_number: string;
  title: string;
  program_area: string;
  grant_type: string;
  purpose_statement: string | null;
  usd_amount: number;
  period_start: string | null;
  period_end: string | null;
  is_multi_year: number;
  org_id: number;
  org_name: string;
  website: string | null;
  mission: string | null;
  country: string | null;
  city: string | null;
  state: string | null;
}

export interface FundResult {
  name: string;
  unit: string | null;
  target_value: number | null;
  reported_value: number | null;
  period_label: string | null;
  grant_id: number;
  program_area: string;
  org_name: string;
}

export interface FundPage {
  fiscalYear: number;
  availableYears: number[];
  headline: {
    committed: number;
    paid: number;
    nonGrantValue: number;
    combined: number;
    grantCount: number;
    granteeCount: number;
    placeCount: number;
    programCount: number;
  };
  byProgram: { name: string; value: number }[];
  byPlace: { name: string; value: number }[];
  nonGrant: { category: string; value: number; n: number }[];
  recipients: FundRecipient[];
  results: FundResult[];
  withheldCount: number;
}

/* ------------------------------------------------------------ the intake -- */

export interface ApplyForm {
  programs: string[];
  orgTypes: { key: string; label: string }[];
  attachmentOptions: string[];
  guidance: { before: string; eligibility: string; timing: string; amounts: string };
}

export interface ScoreComponent {
  key: string;
  label: string;
  points: number;
  max: number;
  note: string;
  caveat?: string;
}

export interface Gate {
  kind: 'stop' | 'route' | 'flag';
  code: string;
  label: string;
  note: string;
}

export interface AppScore {
  total: number;
  band: 'closed' | 'blocked' | 'ready' | 'incomplete' | 'weak';
  bandLabel: string;
  components: ScoreComponent[];
  gates: Gate[];
  gaps: { key: string; label: string; ask: string }[];
  headroom: { allocation: number; committed: number; remaining: number; typical: number } | null;
  programGuess: string | null;
}

export interface Application {
  id: number;
  ref: string;
  submitted_at: string;
  fiscal_year: number;
  org_name: string;
  stated_org_type: string;
  stated_ein: string | null;
  fiscal_sponsor_name: string | null;
  country: string;
  state: string | null;
  city: string | null;
  website: string | null;
  annual_budget: number | null;
  contact_name: string;
  contact_email: string;
  contact_role: string | null;
  program_area: string | null;
  project_title: string;
  summary: string;
  amount_requested: number;
  currency: string;
  period_months: number | null;
  population_served: string | null;
  attachments: string;
  prior_grantee: number;
  heard_via: string | null;
  round: string;
  round_changed_at: string | null;
  assigned_to: string | null;
  decline_reason: string | null;
  internal_note: string | null;
  org_id: number | null;
  grant_id: number | null;
  score: AppScore;
  waiting_days: number;
}

export interface ApplicationEvent {
  id: number;
  at: string;
  actor: string;
  kind: string;
  from_round: string | null;
  to_round: string | null;
  summary: string;
  detail: string | null;
}

export interface OutreachDraft {
  id: number;
  application_id: number;
  kind: string;
  to_name: string | null;
  to_email: string | null;
  subject: string;
  body: string;
  reason: string | null;
  status: 'draft' | 'approved' | 'discarded' | 'superseded';
  drafted_at: string;
  drafted_by: string;
  decided_at: string | null;
  decided_by: string | null;
  decided_note: string | null;
  ref?: string;
  org_name?: string;
  project_title?: string;
}

export interface Round { key: string; label: string; sub: string }

export interface InboundQueue {
  applications: Application[];
  rounds: Round[];
  counts: Record<string, number>;
  totals: {
    open: number; blocked: number; ready: number; incomplete: number;
    requested: number; pendingDrafts: number; stale: number;
  };
}

export interface ApplicationDetail {
  application: Application;
  score: AppScore;
  rounds: Round[];
  nextRound: string | null;
  events: ApplicationEvent[];
  drafts: OutreachDraft[];
  headroom: AppScore['headroom'];
}

/* --------------------------------------------------------- employee giving */

export interface GivingPolicy {
  fiscal_year: number;
  match_ratio: number;
  annual_cap_usd: number;
  minimum_gift_usd: number;
  volunteer_rate_usd: number;
  volunteer_hours_cap: number;
}

export interface MatchReason {
  kind: 'stop' | 'note';
  code: string;
  label: string;
  detail: string;
  instead?: string;
  /* A stop the employee can clear — a receipt to forward, an EIN to look up —
     as against one that is simply a refusal. */
  fixable?: boolean;
}

export interface MatchAssessment {
  eligible: boolean;
  amount: number;
  basis: string;
  reasons: MatchReason[];
}

export interface EmployeeGift {
  id: number;
  ref: string;
  staff_name: string;
  staff_email: string;
  fiscal_year: number;
  kind: 'one_off' | 'payroll' | 'volunteer_hours';
  org_id: number | null;
  org_name: string;
  org_ein: string | null;
  org_kind: string | null;
  amount_usd: number;
  hours: number | null;
  benefit_received: number;
  benefit_note: string | null;
  occurred_at: string;
  receipt_ref: string | null;
  note: string | null;
  match_requested: number;
  match_status: 'not_requested' | 'pending' | 'approved' | 'declined' | 'paid';
  match_amount_usd: number;
  match_decided_at: string | null;
  match_decided_by: string | null;
  match_note: string | null;
  paid_at: string | null;
  assessment: MatchAssessment;
}

export interface PayrollPledge {
  id: number;
  staff_name: string;
  org_name: string;
  per_period_usd: number;
  periods_per_yr: number;
  started_at: string;
  ended_at: string | null;
}

export interface MyGiving {
  me: { name: string; email: string };
  fiscalYear: number;
  availableYears: number[];
  policy: GivingPolicy;
  gifts: EmployeeGift[];
  pledges: PayrollPledge[];
  totals: {
    given: number; matched: number; hours: number; hoursUsed: number;
    capRemaining: number; hoursRemaining: number; pledgedPerYear: number; waiting: number;
  };
  suggestions: {
    id: number; legal_name: string; mission: string | null;
    city: string | null; state: string | null; country: string; grants: number;
  }[];
}

export interface GivingProgramme {
  policy: GivingPolicy;
  fiscalYear: number;
  availableYears: number[];
  gifts: EmployeeGift[];
  pending: EmployeeGift[];
  totals: {
    participants: number; given: number; matched: number; unpaid: number;
    hours: number; waiting: number; blocked: number; payable: number;
  };
  refusals: { code: string; label: string; n: number; detail: string }[];
  byOrg: { name: string; employees: number; given: number; matched: number }[];
}
