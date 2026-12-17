/**
 * Demo portfolio.
 *
 * Every organization, person, EIN and dollar figure below is invented for
 * demonstration. Nothing here describes a real charity or a real grant.
 *
 * The portfolio is built with problems deliberately planted in it — a weekend
 * payment date, a stale IRS verification, an expiring equivalency determination,
 * a DAF grant carrying a return benefit — so the rules engine has something real
 * to catch on first run.
 */
import { db, run, insert, one, all, now } from './db.js';
import { todayISO, addDays } from './lib/dates.js';
import { TEMPLATES } from './lib/templates.js';
import { AGENTS, PLAYBOOKS } from './lib/agents.js';
import { createTask, tickOnce, decideProposal } from './lib/runner.js';
import { draftFor, scoreApplication } from './lib/intake.js';

const T = todayISO();
const d = (n) => addDays(T, n);
const ts = (n) => `${addDays(T, n)}T${String(9 + (Math.abs(n) % 8)).padStart(2, '0')}:${String((Math.abs(n) * 7) % 60).padStart(2, '0')}:00.000Z`;

export const PROGRAM_AREAS = [
  'Economic Resilience',
  'AI Literacy & Education',
  'Civil Society & Accountability',
  'Local Communities',
  'Health & Science Access',
  'Rapid Response',
];

function wipe() {
  const tables = ['payroll_pledges','employee_gifts','giving_policy','outreach_drafts','application_events','applications','agent_notifications','agent_task_events','agent_tasks','agents','notification_settings','finding_waivers','activity_log','tasks','public_benefit_entries','communications','budgets','documents','metrics','deliverables','payments','payment_batches','agreements','agreement_templates','approvals','conditions','grants','diligence_checks','contacts','organizations','staff'];
  db.exec('PRAGMA foreign_keys = OFF');
  for (const t of tables) run(`DELETE FROM ${t}`);
  // No AUTOINCREMENT columns, so rowids naturally restart from 1 on an empty table.
  db.exec('PRAGMA foreign_keys = ON');
}

// ---------------------------------------------------------------------------

const STAFF = [
  ['Jordan Reyes', 'jordan.reyes@example.com', 'Grants Manager, Corporate Philanthropy', 'Public Benefit'],
  ['Priya Raman', 'priya.raman@example.com', 'Corporate Philanthropy Lead', 'Public Benefit'],
  ['Dana Okonkwo', 'dana.okonkwo@example.com', 'Counsel, Commercial', 'Legal'],
  ['Marcus Feld', 'marcus.feld@example.com', 'Senior Manager, Accounting', 'Finance'],
  ['Elena Vasquez', 'elena.vasquez@example.com', 'Director, Communications', 'Communications'],
  ['Tomas Lindqvist', 'tomas.lindqvist@example.com', 'Tax Manager', 'Tax'],
  ['Aisha Bello', 'aisha.bello@example.com', 'Programme Associate', 'Public Benefit'],
];

const ORGS = [
  // --- intermediaries -----------------------------------------------------
  { legal_name: 'Bay Commons Charitable Trust', ein: '81-4420117', org_type: 'public_charity', foundation_status: '509(a)(1)', is_daf_sponsor: 1, city: 'San Francisco', state: 'CA', payment_method: 'daf_grant', mission: 'Community foundation and sponsoring organization for donor-advised funds.', website: 'bay-commons.example.org' },
  { legal_name: 'Meridian Fiscal Partners', ein: '45-3390281', org_type: 'public_charity', foundation_status: '509(a)(1)', is_fiscal_sponsor: 1, city: 'Oakland', state: 'CA', payment_method: 'ach', mission: 'Model A fiscal sponsor hosting early-stage public-interest projects.', website: 'meridianfiscal.example.org' },

  // --- US grantees --------------------------------------------------------
  { legal_name: 'Fulton Street Workforce Alliance', ein: '94-3118802', org_type: 'public_charity', foundation_status: '509(a)(1)', city: 'San Francisco', state: 'CA', payment_method: 'ach', mission: 'Retraining and placement for workers displaced by automation in the Bay Area.', website: 'fultonworkforce.example.org', financial_health: 'strong', fh_fiscal_year: 2025, fh_total_revenue: 8420000, fh_total_expenses: 7910000, fh_net_assets: 4150000, fh_months_reserve: 6.3, fh_program_ratio: 0.84, fh_audit_opinion: 'unmodified' },
  { legal_name: 'Cascade Labor Futures Institute', ein: '91-2204553', org_type: 'public_charity', foundation_status: '509(a)(2)', city: 'Seattle', state: 'WA', payment_method: 'ach', mission: 'Applied research on labour-market transitions and wage trajectories.', website: 'cascadelabor.example.org', financial_health: 'adequate', fh_fiscal_year: 2025, fh_total_revenue: 3210000, fh_total_expenses: 3340000, fh_net_assets: 890000, fh_months_reserve: 3.2, fh_program_ratio: 0.79, fh_audit_opinion: 'unmodified' },
  { legal_name: 'Rio Grande Adult Learning Network', ein: '74-2908815', org_type: 'public_charity', foundation_status: '509(a)(1)', city: 'El Paso', state: 'TX', payment_method: 'check', mission: 'Adult basic education and digital skills across the border region.', website: 'rgadultlearning.example.org', financial_health: 'watch', fh_fiscal_year: 2024, fh_total_revenue: 1740000, fh_total_expenses: 1880000, fh_net_assets: 210000, fh_months_reserve: 1.3, fh_program_ratio: 0.81, fh_audit_opinion: 'unmodified' },
  { legal_name: 'Hollow Creek Teachers Collaborative', ein: '61-1755390', org_type: 'public_charity', foundation_status: '509(a)(1)', city: 'Hazard', state: 'KY', payment_method: 'ach', mission: 'Classroom technology coaching for rural Appalachian school districts.', website: 'hollowcreekteach.example.org', financial_health: 'adequate', fh_fiscal_year: 2025, fh_total_revenue: 980000, fh_total_expenses: 940000, fh_net_assets: 420000, fh_months_reserve: 5.4, fh_program_ratio: 0.77 },
  { legal_name: 'Open Ledger Policy Project', ein: '52-6612009', org_type: 'public_charity', foundation_status: '509(a)(1)', city: 'Washington', state: 'DC', payment_method: 'wire', mission: 'Independent audit and evaluation of automated decision systems in public agencies.', website: 'openledgerpolicy.example.org', financial_health: 'strong', fh_fiscal_year: 2025, fh_total_revenue: 5600000, fh_total_expenses: 5120000, fh_net_assets: 3300000, fh_months_reserve: 7.7, fh_program_ratio: 0.86, fh_audit_opinion: 'unmodified' },
  { legal_name: 'Tenderloin Neighbourhood Table', ein: '94-2871140', org_type: 'public_charity', foundation_status: '509(a)(1)', city: 'San Francisco', state: 'CA', payment_method: 'ach', mission: 'Food security and case management for SRO residents in the Tenderloin.', website: 'tlntable.example.org', financial_health: 'adequate', fh_fiscal_year: 2025, fh_total_revenue: 2300000, fh_total_expenses: 2270000, fh_net_assets: 640000, fh_months_reserve: 3.4, fh_program_ratio: 0.82 },
  { legal_name: 'Harbor Light Community Clinics', ein: '04-3380921', org_type: 'public_charity', foundation_status: '509(a)(1)', city: 'Boston', state: 'MA', payment_method: 'ach', mission: 'Federally qualified health centres serving uninsured adults.', website: 'harborlightclinics.example.org', financial_health: 'strong', fh_fiscal_year: 2025, fh_total_revenue: 19400000, fh_total_expenses: 18200000, fh_net_assets: 11000000, fh_months_reserve: 8.1, fh_program_ratio: 0.88, fh_audit_opinion: 'unmodified' },
  { legal_name: 'Sequoia Science Access Fund', ein: '77-5512284', org_type: 'public_charity', foundation_status: '509(a)(2)', city: 'Palo Alto', state: 'CA', payment_method: 'wire', mission: 'Compute and tooling grants for under-resourced academic research groups.', website: 'sequoiascience.example.org', financial_health: 'adequate', fh_fiscal_year: 2025, fh_total_revenue: 4100000, fh_total_expenses: 4380000, fh_net_assets: 1200000, fh_months_reserve: 3.3, fh_program_ratio: 0.74 },
  { legal_name: 'Civic Signal Research', ein: '83-1190447', org_type: 'public_charity', foundation_status: '509(a)(1)', city: 'Ann Arbor', state: 'MI', payment_method: 'ach', mission: 'Measurement of AI system effects on local news and civic information.', website: 'civicsignal.example.org', financial_health: 'adequate', fh_fiscal_year: 2025, fh_total_revenue: 1560000, fh_total_expenses: 1490000, fh_net_assets: 510000, fh_months_reserve: 4.1, fh_program_ratio: 0.8 },
  { legal_name: 'Northgate Youth Robotics', ein: '36-4771208', org_type: 'public_charity', foundation_status: '509(a)(1)', city: 'Chicago', state: 'IL', payment_method: 'check', mission: 'After-school engineering programmes on the South and West Sides.', website: 'northgaterobotics.example.org', financial_health: 'adequate', fh_fiscal_year: 2025, fh_total_revenue: 720000, fh_total_expenses: 690000, fh_net_assets: 280000, fh_months_reserve: 4.8, fh_program_ratio: 0.75 },
  { legal_name: 'Kesling Institute for Applied Ethics', ein: '23-7704118', org_type: 'private_foundation', foundation_status: 'private_foundation', city: 'Philadelphia', state: 'PA', payment_method: 'wire', mission: 'Grantmaking and convening on professional ethics in technical fields.', website: 'kesling.example.org', financial_health: 'strong', fh_fiscal_year: 2025, fh_total_revenue: 2900000, fh_total_expenses: 2600000, fh_net_assets: 41000000, fh_months_reserve: 24, fh_program_ratio: 0.71 },
  { legal_name: 'Ridgeline Mutual Aid Collective', org_type: 'unincorporated_association', city: 'Asheville', state: 'NC', payment_method: 'check', mission: 'Volunteer-run disaster response and recovery in western North Carolina.', website: 'ridgelinemutual.example.org', financial_health: 'watch' },
  { legal_name: 'Brightwater Data Stewards', ein: '27-4418860', org_type: 'public_charity', foundation_status: '509(a)(1)', city: 'New Orleans', state: 'LA', payment_method: 'ach', mission: 'Community data governance and training for coastal resilience planning.', website: 'brightwaterdata.example.org', financial_health: 'adequate', fh_fiscal_year: 2024, fh_total_revenue: 890000, fh_total_expenses: 960000, fh_net_assets: 150000, fh_months_reserve: 1.9, fh_program_ratio: 0.73 },
  { legal_name: 'Alderpoint Civic Media', org_type: 'fiscally_sponsored_project', city: 'Oakland', state: 'CA', payment_method: 'ach', mission: 'Local accountability journalism covering automated systems in city government.', website: 'alderpointmedia.example.org' },
  { legal_name: 'Statewide Court Navigators', ein: '47-2219937', org_type: 'public_charity', foundation_status: '509(a)(1)', city: 'Denver', state: 'CO', payment_method: 'ach', mission: 'Plain-language help for self-represented litigants in civil courts.', website: 'courtnavigators.example.org', financial_health: 'adequate', fh_fiscal_year: 2025, fh_total_revenue: 2050000, fh_total_expenses: 1980000, fh_net_assets: 700000, fh_months_reserve: 4.2, fh_program_ratio: 0.83 },

  // --- international ------------------------------------------------------
  { legal_name: 'Fundación Trabajo Digital', registration_id: 'ES-G87442190', org_type: 'foreign_charity', country: 'ES', city: 'Madrid', payment_method: 'wire', mission: 'Digital skills and labour rights for platform workers in Spain and Portugal.', website: 'trabajodigital.example.org', financial_health: 'adequate', fh_fiscal_year: 2025, fh_total_revenue: 1900000, fh_total_expenses: 1840000, fh_net_assets: 520000, fh_months_reserve: 3.4 },
  { legal_name: 'Ubuntu Digital Futures Trust', registration_id: 'ZA-NPO-204-118', org_type: 'foreign_charity', country: 'ZA', city: 'Cape Town', payment_method: 'wire', mission: 'AI literacy curricula for secondary schools across Southern Africa.', website: 'ubuntufutures.example.org', financial_health: 'adequate', fh_fiscal_year: 2025, fh_total_revenue: 1100000, fh_total_expenses: 1070000, fh_net_assets: 300000, fh_months_reserve: 3.4 },
  { legal_name: 'Kōdo Community Technology Association', registration_id: 'JP-1300-05-012744', org_type: 'foreign_charity', country: 'JP', city: 'Tokyo', payment_method: 'wire', mission: 'Technology access programmes for older adults and rural municipalities.', website: 'kodo-cta.example.org', financial_health: 'strong', fh_fiscal_year: 2025, fh_total_revenue: 2400000, fh_total_expenses: 2200000, fh_net_assets: 1400000, fh_months_reserve: 7.6 },
  { legal_name: 'Thames Valley Skills Forum CIC', registration_id: 'UK-CIC-11882047', org_type: 'foreign_for_profit', country: 'GB', city: 'Reading', payment_method: 'wire', mission: 'Community interest company running employer-led retraining cohorts.', website: 'tvskills.example.org', financial_health: 'adequate' },
];

const CONTACTS = {
  'Fulton Street Workforce Alliance': ['Renee Caldwell', 'Executive Director', 'renee.caldwell@example.org', '+1 415 555 0142'],
  'Cascade Labor Futures Institute': ['Dr. Omar Haddad', 'Research Director', 'o.haddad@example.org', '+1 206 555 0188'],
  'Rio Grande Adult Learning Network': ['Lucía Mendoza', 'Executive Director', 'lmendoza@example.org', '+1 915 555 0119'],
  'Hollow Creek Teachers Collaborative': ['Bethany Stiles', 'Director of Programs', 'bstiles@example.org', '+1 606 555 0177'],
  'Open Ledger Policy Project': ['Nate Ferreira', 'Managing Director', 'nferreira@example.org', '+1 202 555 0164'],
  'Tenderloin Neighbourhood Table': ['Grace Nwosu', 'Co-Director', 'grace@example.org', '+1 415 555 0193'],
  'Harbor Light Community Clinics': ['Dr. Alice Tran', 'Chief Advancement Officer', 'atran@example.org', '+1 617 555 0126'],
  'Sequoia Science Access Fund': ['Marco Bellini', 'Program Lead', 'mbellini@example.org', '+1 650 555 0158'],
  'Civic Signal Research': ['Hana Kim', 'Principal Investigator', 'hkim@example.org', '+1 734 555 0145'],
  'Northgate Youth Robotics': ['Darnell Price', 'Founder', 'dprice@example.org', '+1 312 555 0171'],
  'Kesling Institute for Applied Ethics': ['Margaret Quill', 'Program Officer', 'mquill@example.org', '+1 215 555 0133'],
  'Ridgeline Mutual Aid Collective': ['Sam Boyette', 'Coordinator', 'sam@example.org', '+1 828 555 0109'],
  'Brightwater Data Stewards': ['Terrence Joubert', 'Executive Director', 'tjoubert@example.org', '+1 504 555 0182'],
  'Alderpoint Civic Media': ['Isabel Marchetti', 'Editor', 'isabel@example.org', '+1 510 555 0196'],
  'Statewide Court Navigators': ['Paul Osei', 'Deputy Director', 'posei@example.org', '+1 303 555 0137'],
  'Fundación Trabajo Digital': ['Álvaro Ruiz', 'Director General', 'aruiz@example.org', '+34 91 555 0144'],
  'Ubuntu Digital Futures Trust': ['Nomsa Dlamini', 'Chief Executive', 'ndlamini@example.org', '+27 21 555 0151'],
  'Kōdo Community Technology Association': ['Yuki Tanabe', 'Secretary General', 'ytanabe@example.org', '+81 3 5550 0162'],
  'Thames Valley Skills Forum CIC': ['Claire Hobbs', 'Managing Director', 'chobbs@example.org', '+44 118 555 0128'],
  'Bay Commons Charitable Trust': ['Wendy Sato', 'Senior Philanthropic Advisor', 'wsato@example.org', '+1 415 555 0101'],
  'Meridian Fiscal Partners': ['Jonah Betts', 'Director of Sponsored Projects', 'jbetts@example.org', '+1 510 555 0114'],
};

// ---------------------------------------------------------------------------

function seed() {
  wipe();
  const stamp = now();

  for (const [name, email, title, dept] of STAFF) {
    insert('staff', { name, email, title, department: dept, is_active: 1 });
  }

  const orgId = {};
  for (const o of ORGS) {
    const r = insert('organizations', {
      legal_name: o.legal_name, dba: o.dba ?? null, ein: o.ein ?? null, registration_id: o.registration_id ?? null,
      org_type: o.org_type, foundation_status: o.foundation_status ?? null, website: o.website ?? null,
      mission: o.mission ?? null, country: o.country ?? 'US', city: o.city ?? null, state: o.state ?? null,
      address: o.address ?? null, postal_code: o.postal_code ?? null,
      is_fiscal_sponsor: o.is_fiscal_sponsor ?? 0, is_daf_sponsor: o.is_daf_sponsor ?? 0,
      risk_tier: o.risk_tier ?? 'standard', financial_health: o.financial_health ?? null,
      fh_fiscal_year: o.fh_fiscal_year ?? null, fh_total_revenue: o.fh_total_revenue ?? null,
      fh_total_expenses: o.fh_total_expenses ?? null, fh_net_assets: o.fh_net_assets ?? null,
      fh_months_reserve: o.fh_months_reserve ?? null, fh_program_ratio: o.fh_program_ratio ?? null,
      fh_audit_opinion: o.fh_audit_opinion ?? null, fh_going_concern: 0,
      payment_method: o.payment_method ?? null, created_at: stamp, updated_at: stamp,
    });
    orgId[o.legal_name] = Number(r.lastInsertRowid);
  }
  // Alderpoint is sponsored by Meridian
  run('UPDATE organizations SET fiscal_sponsor_id = ? WHERE legal_name = ?', orgId['Meridian Fiscal Partners'], 'Alderpoint Civic Media');

  for (const [org, c] of Object.entries(CONTACTS)) {
    insert('contacts', { org_id: orgId[org], name: c[0], title: c[1], email: c[2], phone: c[3], is_primary: 1 });
  }

  // --- diligence ---------------------------------------------------------
  const chk = (org, type, status, performedDaysAgo, extra = {}) =>
    insert('diligence_checks', {
      org_id: orgId[org], check_type: type, status,
      performed_at: performedDaysAgo == null ? null : d(-performedDaysAgo),
      performed_by: extra.by ?? 'Jordan Reyes',
      expires_at: extra.expires ?? null, result_summary: extra.summary ?? null,
      reference: extra.ref ?? null, notes: extra.notes ?? null, created_at: stamp,
    });

  const standardUS = (org, age = 60, opts = {}) => {
    chk(org, 'irs_pub78', 'passed', age, { summary: 'Listed in Pub. 78; contributions deductible under §170(b)(1)(A)(vi).', ref: opts.ruling ?? 'BMF 2025-Q4' });
    chk(org, 'irs_auto_revocation', 'passed', age, { summary: 'Not present on the Automatic Revocation of Exemption List.' });
    chk(org, 'ofac_sdn', 'passed', opts.ofacAge ?? age, { summary: 'No match against SDN or consolidated sanctions lists.' });
    if (opts.w9 !== false) chk(org, 'w9', 'passed', age, { summary: 'Current Form W-9 on file.' });
    if (opts.financial !== false) chk(org, 'financial_review', 'passed', opts.finAge ?? age, { summary: opts.finSummary ?? 'FY2025 audited financials reviewed; no going-concern language.' });
    if (opts.banking) chk(org, 'banking_verification', 'passed', opts.bankAge ?? age, { summary: 'ACH details confirmed by callback to a known number on file.' });
  };

  standardUS('Bay Commons Charitable Trust', 90);
  standardUS('Meridian Fiscal Partners', 120, { banking: true });
  chk('Meridian Fiscal Partners', 'fiscal_sponsorship', 'passed', 120, { summary: 'Model A sponsorship; sponsor holds variance power over sponsored project funds.' });

  standardUS('Fulton Street Workforce Alliance', 45, { banking: true });
  standardUS('Cascade Labor Futures Institute', 200, { banking: true });
  standardUS('Hollow Creek Teachers Collaborative', 80, { banking: true });
  standardUS('Open Ledger Policy Project', 30, { banking: true });
  standardUS('Tenderloin Neighbourhood Table', 70, { banking: true });
  standardUS('Harbor Light Community Clinics', 55, { banking: true });
  standardUS('Civic Signal Research', 100, { banking: true });
  standardUS('Northgate Youth Robotics', 150);
  standardUS('Statewide Court Navigators', 65, { banking: true });
  standardUS('Sequoia Science Access Fund', 40, { banking: true, finSummary: 'FY2025 audit reviewed; expenses exceeded revenue, reserves at 3.3 months. Watch.' });

  // Planted: Rio Grande's IRS verification has aged out with a payment 23 days away
  chk('Rio Grande Adult Learning Network', 'irs_pub78', 'passed', 402, { summary: 'Listed in Pub. 78; contributions deductible under §170(b)(1)(A)(vi).', ref: 'BMF 2025-Q4' });
  chk('Rio Grande Adult Learning Network', 'irs_auto_revocation', 'passed', 402, { summary: 'Not present on the Automatic Revocation of Exemption List.' });
  chk('Rio Grande Adult Learning Network', 'ofac_sdn', 'passed', 70, { summary: 'No match against SDN or consolidated sanctions lists.' });
  chk('Rio Grande Adult Learning Network', 'w9', 'passed', 402, { summary: 'Current Form W-9 on file.' });
  chk('Rio Grande Adult Learning Network', 'financial_review', 'passed', 200, { summary: 'FY2024 financials only; FY2025 audit not yet received. Reserves thin at 1.3 months — watch.' });

  // Planted: Brightwater never had banking verified, and it is paid by ACH
  standardUS('Brightwater Data Stewards', 95, { banking: false });

  // Planted: Kesling is a private foundation — fine, but the W-9 was never collected
  standardUS('Kesling Institute for Applied Ethics', 300, { financial: true, finAge: 300, w9: false, banking: true });

  // Planted: Ridgeline is an unincorporated association — no 501(c)(3) at all
  chk('Ridgeline Mutual Aid Collective', 'ofac_sdn', 'passed', 20, { summary: 'No match against SDN or consolidated sanctions lists.' });
  chk('Ridgeline Mutual Aid Collective', 'irs_pub78', 'failed', 20, { summary: 'No EIN supplied; not listed in Pub. 78. Group is an unincorporated volunteer association.' });

  // Fiscally sponsored project — diligence sits on the sponsor
  chk('Alderpoint Civic Media', 'ofac_sdn', 'passed', 35, { summary: 'No match for the project or its named principals.' });
  chk('Alderpoint Civic Media', 'fiscal_sponsorship', 'passed', 35, { summary: 'Model A agreement with Meridian Fiscal Partners dated 2024-03-11 reviewed.' });

  // International
  chk('Fundación Trabajo Digital', 'banking_verification', 'passed', 60, { summary: 'Beneficiary bank details confirmed by callback to a published number.' });
  chk('Fundación Trabajo Digital', 'ofac_sdn', 'passed', 60, { summary: 'No match; principals screened.' });
  chk('Fundación Trabajo Digital', 'w8ben_e', 'passed', 60, { summary: 'Form W-8BEN-E on file; treaty claim not asserted.' });
  chk('Fundación Trabajo Digital', 'anti_terrorism_cert', 'passed', 60, { summary: 'Signed anti-terrorism certification received.' });
  chk('Fundación Trabajo Digital', 'equivalency_determination', 'passed', 300, { expires: d(48), summary: 'ED issued; equivalent to a §509(a)(1) public charity.', ref: 'ED-2026-0417' }); // planted: expires in 48 days
  chk('Fundación Trabajo Digital', 'financial_review', 'passed', 90, { summary: 'FY2025 statutory accounts reviewed.' });

  chk('Ubuntu Digital Futures Trust', 'banking_verification', 'passed', 40, { summary: 'Beneficiary bank details confirmed by callback to a published number.' });
  chk('Ubuntu Digital Futures Trust', 'ofac_sdn', 'passed', 40, { summary: 'No match; trustees screened.' });
  chk('Ubuntu Digital Futures Trust', 'w8ben_e', 'passed', 40, { summary: 'Form W-8BEN-E on file.' });
  chk('Ubuntu Digital Futures Trust', 'anti_terrorism_cert', 'passed', 40, { summary: 'Signed certification received.' });
  chk('Ubuntu Digital Futures Trust', 'equivalency_determination', 'passed', 120, { expires: d(400), summary: 'ED issued; equivalent to a §509(a)(1) public charity.', ref: 'ED-2026-0881' });
  chk('Ubuntu Digital Futures Trust', 'financial_review', 'passed', 120, { summary: 'FY2025 audited statements reviewed.' });

  chk('Kōdo Community Technology Association', 'banking_verification', 'passed', 25, { summary: 'Beneficiary bank details confirmed by callback to a published number.' });
  chk('Kōdo Community Technology Association', 'ofac_sdn', 'passed', 25, { summary: 'No match.' });
  chk('Kōdo Community Technology Association', 'w8ben_e', 'passed', 25, { summary: 'Form W-8BEN-E on file.' });
  chk('Kōdo Community Technology Association', 'anti_terrorism_cert', 'passed', 25, { summary: 'Signed certification received.' });
  chk('Kōdo Community Technology Association', 'financial_review', 'passed', 25, { summary: 'FY2025 financial statements reviewed; healthy reserves.' });
  // Planted: ED pending for Kōdo
  chk('Kōdo Community Technology Association', 'equivalency_determination', 'pending', null, { summary: 'ED request submitted; affidavit outstanding from the grantee.' });

  // Planted: Thames Valley is a CIC (for-profit) — expenditure responsibility route
  chk('Thames Valley Skills Forum CIC', 'banking_verification', 'passed', 15, { summary: 'Beneficiary bank details confirmed by callback to a published number.' });
  chk('Thames Valley Skills Forum CIC', 'ofac_sdn', 'passed', 15, { summary: 'No match; directors screened.' });
  chk('Thames Valley Skills Forum CIC', 'w8ben_e', 'passed', 15, { summary: 'Form W-8BEN-E on file.' });
  chk('Thames Valley Skills Forum CIC', 'anti_terrorism_cert', 'passed', 15, { summary: 'Signed certification received.' });
  chk('Thames Valley Skills Forum CIC', 'financial_review', 'passed', 15, { summary: 'Companies House filings and management accounts reviewed.' });

  // Determination letters sit on the organization record, not the grant file
  for (const name of ['Fulton Street Workforce Alliance','Cascade Labor Futures Institute','Rio Grande Adult Learning Network','Hollow Creek Teachers Collaborative','Open Ledger Policy Project','Tenderloin Neighbourhood Table','Harbor Light Community Clinics','Sequoia Science Access Fund','Civic Signal Research','Northgate Youth Robotics','Statewide Court Navigators','Meridian Fiscal Partners','Bay Commons Charitable Trust']) {
    insert('documents', {
      entity_type: 'organization', entity_id: orgId[name], grant_id: null,
      doc_type: 'determination_letter', title: 'IRS determination letter',
      filename: `${name.toLowerCase().replace(/[^a-z]+/g, '-')}-determination.pdf`,
      uploaded_at: d(-120), uploaded_by: 'Jordan Reyes', retention_until: '2033-12-31', is_audit_evidence: 1,
    });
  }

  // --- templates ---------------------------------------------------------
  for (const t of TEMPLATES) {
    insert('agreement_templates', {
      name: t.name, code: t.code, description: t.description,
      applies_to: JSON.stringify(t.applies_to), version: t.version, body: t.body,
      requires_legal_review: t.requires_legal_review ? 1 : 0, is_active: 1, updated_at: stamp,
    });
  }
  const tpl = Object.fromEntries(all('SELECT id, code, version FROM agreement_templates').map((t) => [t.code, t]));

  // --- budgets -----------------------------------------------------------
  const BUDGETS = [
    [2026, 'Economic Resilience', 4200000], [2026, 'AI Literacy & Education', 2600000],
    [2026, 'Civil Society & Accountability', 1900000], [2026, 'Local Communities', 1500000],
    [2026, 'Health & Science Access', 1200000], [2026, 'Rapid Response', 600000],
    [2027, 'Economic Resilience', 5000000], [2027, 'AI Literacy & Education', 3200000],
    [2027, 'Civil Society & Accountability', 2200000], [2027, 'Local Communities', 1800000],
    [2027, 'Health & Science Access', 1400000], [2027, 'Rapid Response', 900000],
  ];
  for (const [fy, pa, alloc] of BUDGETS) insert('budgets', { fiscal_year: fy, program_area: pa, allocation: alloc, note: null });

  // --- grants ------------------------------------------------------------
  let gseq = 0;
  const mkGrant = (g) => {
    gseq += 1;
    const num = `GR-${g.fiscal_year}-${String(gseq).padStart(4, '0')}`;
    const usd = Math.round(g.amount * (g.fx_rate ?? 1));
    const r = insert('grants', {
      grant_number: num, org_id: orgId[g.org], title: g.title, program_area: g.program_area,
      grant_type: g.grant_type, purpose_statement: g.purpose, amount: g.amount,
      currency: g.currency ?? 'USD', fx_rate: g.fx_rate ?? 1, usd_amount: usd,
      vehicle: g.vehicle ?? 'direct',
      daf_sponsor_id: g.daf ? orgId['Bay Commons Charitable Trust'] : null,
      fiscal_sponsor_id: g.sponsor ? orgId[g.sponsor] : null,
      stage: g.stage, fiscal_year: g.fiscal_year, period_start: g.period_start ?? null,
      period_end: g.period_end ?? null, gl_account: g.gl ?? '6820 · Charitable Contributions',
      cost_center: g.cc ?? 'CC-PB-100', is_multi_year: g.multi_year ? 1 : 0,
      is_restricted: g.grant_type === 'general_operating' ? 0 : 1,
      requires_er: g.requires_er ? 1 : 0, requires_ed: g.requires_ed ? 1 : 0,
      coi_disclosed: g.coi ? 1 : 0, coi_description: g.coi ?? null,
      coi_cleared_at: g.coi_cleared ?? null, coi_cleared_by: g.coi_cleared ? 'Dana Okonkwo' : null,
      benefits_received: g.benefits_fmv ? 1 : 0, benefits_description: g.benefits ?? null,
      benefits_fmv: g.benefits_fmv ?? 0,
      publicity_consent: g.publicity ?? 'granted', public_report_ok: g.public_ok === false ? 0 : 1,
      program_officer: g.officer ?? 'Priya Raman', grants_manager: 'Jordan Reyes',
      requested_at: g.requested_at ?? null, decision_at: g.decision_at ?? null,
      declined_reason: g.declined_reason ?? null, closed_at: g.closed_at ?? null,
      closeout_note: g.closeout_note ?? null, created_at: g.created_at ?? stamp, updated_at: stamp,
    });
    const id = Number(r.lastInsertRowid);

    for (const a of g.approvals ?? []) {
      insert('approvals', {
        grant_id: id, role: a[0], reviewer: a[2] ?? null, status: a[1], sla_days: a[3] ?? 5,
        requested_at: a[4] ?? null, responded_at: a[5] ?? null, comments: a[6] ?? null, required: 1,
      });
    }
    for (const c of g.conditions ?? []) {
      insert('conditions', {
        grant_id: id, description: c[0], condition_type: c[1], due_date: c[2] ?? null,
        status: c[3] ?? 'open', satisfied_at: c[4] ?? null, satisfied_by: c[4] ? 'Jordan Reyes' : null,
        evidence_note: c[5] ?? null, created_at: stamp,
      });
    }
    const condIds = all('SELECT id, description FROM conditions WHERE grant_id = ?', id);

    if (g.agreement) {
      const a = g.agreement;
      insert('agreements', {
        grant_id: id, template_id: tpl[a.template]?.id ?? null, template_version: tpl[a.template]?.version ?? null,
        status: a.status, drafted_at: a.drafted ?? null, sent_at: a.sent ?? null,
        grantee_signed_at: a.granteeSigned ?? null, anthropic_signed_at: a.ourSigned ?? null,
        effective_date: a.effective ?? null, special_terms: a.terms ?? null,
        includes_er_terms: a.erTerms ? 1 : 0, body_snapshot: null, created_at: stamp, updated_at: stamp,
      });
    }
    let n = 0;
    for (const p of g.payments ?? []) {
      n += 1;
      const cond = p[5] ? condIds.find((c) => c.description.startsWith(p[5]))?.id ?? null : null;
      insert('payments', {
        grant_id: id, installment_no: n, scheduled_date: p[0], amount: p[1],
        currency: g.currency ?? 'USD', usd_amount: Math.round(p[1] * (g.fx_rate ?? 1)),
        status: p[2], condition_id: cond, condition_text: p[5] ?? null,
        approved_at: p[6] ?? null, approved_by: p[6] ? 'Priya Raman' : null,
        paid_date: p[3] ?? null, method: p[4] ?? null, reference: p[7] ?? null,
        reconciled_at: p[8] ?? null, reconciled_by: p[8] ? 'Marcus Feld' : null,
        gl_period: p[3] ? p[3].slice(0, 7) : null, created_at: stamp, updated_at: stamp,
      });
    }
    for (const dl of g.deliverables ?? []) {
      insert('deliverables', {
        grant_id: id, kind: dl[0], title: dl[1], due_date: dl[2], status: dl[3],
        received_at: dl[4] ?? null, reviewed_by: dl[5] ?? null, reviewed_at: dl[6] ?? null,
        review_note: dl[7] ?? null, reminder_sent_at: dl[8] ?? null,
        period_start: null, period_end: null, created_at: stamp, updated_at: stamp,
      });
    }
    for (const m of g.metrics ?? []) {
      insert('metrics', { grant_id: id, deliverable_id: null, name: m[0], unit: m[1], target_value: m[2], reported_value: m[3] ?? null, period_label: m[4] ?? null, note: null });
    }
    for (const doc of g.documents ?? []) {
      insert('documents', {
        entity_type: 'grant', entity_id: id, grant_id: id, doc_type: doc[0], title: doc[1],
        filename: doc[2], uploaded_at: doc[3] ?? d(-30), uploaded_by: 'Jordan Reyes',
        retention_until: `${(g.fiscal_year ?? 2026) + 7}-12-31`, is_audit_evidence: doc[4] ? 1 : 0,
      });
    }
    for (const c of g.comms ?? []) {
      insert('communications', {
        grant_id: id, org_id: orgId[g.org], direction: c[0], channel: c[1],
        subject: c[2], body: c[3] ?? null, occurred_at: c[4], logged_by: 'Jordan Reyes',
      });
    }
    return id;
  };

  const APPROVED = (who, days) => ['approved', who, 5, d(-days - 4), d(-days)];

  // ========================== FY2026 — ACTIVE ==============================
  mkGrant({
    org: 'Fulton Street Workforce Alliance', title: 'Displaced worker retraining — Bay Area cohorts',
    program_area: 'Economic Resilience', grant_type: 'project_support', fiscal_year: 2026,
    amount: 750000, stage: 'active', period_start: '2026-03-01', period_end: '2027-02-28', multi_year: true,
    purpose: 'To deliver four retraining cohorts for workers displaced by automation in logistics and customer support, including wraparound stipends and twelve-month placement tracking.',
    requested_at: '2026-01-08', decision_at: '2026-02-12',
    approvals: [['legal', ...APPROVED('Dana Okonkwo', 300)], ['finance', ...APPROVED('Marcus Feld', 298)], ['executive', ...APPROVED('Priya Raman', 296)], ['communications', ...APPROVED('Elena Vasquez', 295)]],
    agreement: { template: 'GA-PROJ', status: 'executed', drafted: '2026-02-14', sent: '2026-02-18', granteeSigned: '2026-02-24', ourSigned: '2026-02-26', effective: '2026-03-01' },
    conditions: [['Submit a revised cohort budget reflecting the reduced award', 'precedent_to_payment', '2026-02-28', 'satisfied', '2026-02-25', 'Revised budget received and accepted.']],
    payments: [
      ['2026-03-02', 375000, 'paid', '2026-03-02', 'ach', null, d(-290), 'ACH 2026030201', d(-280)],
      ['2026-09-01', 225000, 'paid', '2026-09-01', 'ach', null, d(-110), 'ACH 2026090114', d(-100)],
      ['2027-02-15', 150000, 'scheduled', null, 'ach', 'Acceptance of the interim report', null, null, null],
    ],
    deliverables: [
      ['interim_narrative', 'Interim narrative and cohort data', '2026-09-15', 'accepted', '2026-09-12', 'Jordan Reyes', '2026-09-19', 'Two cohorts complete, placement rate tracking ahead of target.'],
      ['financial_report', 'Interim financial report', '2026-09-15', 'accepted', '2026-09-12', 'Marcus Feld', '2026-09-22', 'Spend on plan.'],
      ['final_narrative', 'Final report and placement outcomes', '2027-03-31', 'scheduled'],
      ['financial_report', 'Final financial report', '2027-03-31', 'scheduled'],
    ],
    metrics: [['Participants enrolled', 'people', 400, 212, 'through Q3 2026'], ['Placed within 6 months', '%', 60, 64, 'cohorts 1–2'], ['Median wage change', '%', 0, 8, 'cohorts 1–2']],
    documents: [['proposal', 'Full proposal and budget', 'fulton-proposal-2026.pdf', '2026-01-08', 0], ['signed_agreement', 'Countersigned grant agreement', 'GR-2026-0001-executed.pdf', '2026-02-26', 1], ['determination_letter', 'IRS determination letter', 'fulton-determination.pdf', '2026-01-10', 1], ['report', 'Interim report', 'fulton-interim-2026.pdf', '2026-09-12', 1]],
    comms: [['outbound', 'email', 'Award notification and next steps', 'Confirmed the award and set out the agreement timeline.', ts(-308)], ['inbound', 'email', 'Interim report attached', null, ts(-96)]],
  });

  mkGrant({
    org: 'Cascade Labor Futures Institute', title: 'Longitudinal study: task displacement in professional services',
    program_area: 'Economic Resilience', grant_type: 'project_support', fiscal_year: 2026,
    amount: 480000, stage: 'active', period_start: '2026-05-01', period_end: '2027-04-30', multi_year: true,
    purpose: 'To fund a two-wave longitudinal survey of task composition change among paralegals, analysts and technical writers, with public release of the instrument and anonymised microdata.',
    requested_at: '2026-02-20', decision_at: '2026-04-06',
    approvals: [['legal', ...APPROVED('Dana Okonkwo', 240)], ['finance', ...APPROVED('Marcus Feld', 238)], ['executive', ...APPROVED('Priya Raman', 236)]],
    agreement: { template: 'GA-PROJ', status: 'executed', drafted: '2026-04-08', sent: '2026-04-12', granteeSigned: '2026-04-20', ourSigned: '2026-04-22', effective: '2026-05-01' },
    payments: [
      ['2026-05-04', 240000, 'paid', '2026-05-04', 'ach', null, d(-230), 'ACH 2026050408', d(-220)],
      // planted: paid 70 days ago, never reconciled
      ['2026-10-08', 160000, 'paid', '2026-10-08', 'ach', null, d(-75), 'ACH 2026100812', null],
      ['2027-04-01', 80000, 'scheduled', null, 'ach', null, null, null, null],
    ],
    deliverables: [
      // planted: overdue report, reminder already sent
      ['interim_narrative', 'Wave 1 findings memo', d(-38), 'requested', null, null, null, null, d(-12)],
      ['final_narrative', 'Final report and public dataset', '2027-05-31', 'scheduled'],
    ],
    metrics: [['Survey respondents, wave 1', 'people', 2400, 2630, 'wave 1'], ['Occupations covered', 'count', 12, 12, 'wave 1']],
    documents: [['proposal', 'Research protocol and budget', 'cascade-protocol.pdf', '2026-02-20', 0], ['signed_agreement', 'Countersigned grant agreement', 'GR-2026-0002-executed.pdf', '2026-04-22', 1]],
    comms: [['outbound', 'email', 'Wave 1 memo reminder', 'Reminder that the wave 1 memo was due; asked for a revised date.', ts(-12)]],
  });

  mkGrant({
    org: 'Open Ledger Policy Project', title: 'Automated decision system audits in three state agencies',
    program_area: 'Civil Society & Accountability', grant_type: 'project_support', fiscal_year: 2026,
    amount: 600000, stage: 'active', period_start: '2026-06-01', period_end: '2027-05-31', multi_year: true,
    purpose: 'To conduct independent audits of automated eligibility and risk-scoring systems in three state agencies and publish a replicable audit methodology.',
    requested_at: '2026-03-14', decision_at: '2026-05-08',
    approvals: [['legal', ...APPROVED('Dana Okonkwo', 215)], ['finance', ...APPROVED('Marcus Feld', 213)], ['executive', ...APPROVED('Priya Raman', 211)], ['communications', ...APPROVED('Elena Vasquez', 210)]],
    agreement: { template: 'GA-PROJ', status: 'executed', drafted: '2026-05-10', sent: '2026-05-14', granteeSigned: '2026-05-21', ourSigned: '2026-05-26', effective: '2026-06-01', terms: 'Grantee retains full editorial and methodological independence. No pre-publication review by Anthropic.' },
    payments: [
      ['2026-06-02', 300000, 'paid', '2026-06-02', 'wire', null, d(-200), 'WIRE 8820117', d(-192)],
      ['2026-12-19', 180000, 'approved', null, 'wire', null, d(-9), null, null], // planted: Saturday
      ['2027-05-03', 120000, 'scheduled', null, 'wire', 'Acceptance of the final methodology paper', null, null, null],
    ],
    conditions: [['Acceptance of the final methodology paper', 'precedent_to_payment', '2027-04-30', 'open']],
    deliverables: [
      ['interim_narrative', 'Interim audit progress report', '2026-12-01', 'received', d(-14), null, null, null],
      ['final_narrative', 'Audit findings and methodology paper', '2027-06-30', 'scheduled'],
      ['financial_report', 'Final financial report', '2027-06-30', 'scheduled'],
    ],
    metrics: [['Agency audits completed', 'count', 3, 1, 'through Q4 2026'], ['Published methodology', 'yes/no', 1, 0, null]],
    documents: [['proposal', 'Audit scope and methodology', 'openledger-scope.pdf', '2026-03-14', 0], ['signed_agreement', 'Countersigned grant agreement', 'GR-2026-0003-executed.pdf', '2026-05-26', 1], ['determination_letter', 'IRS determination letter', 'olpp-determination.pdf', '2026-03-20', 1]],
  });

  mkGrant({
    org: 'Rio Grande Adult Learning Network', title: 'Bilingual digital skills for adult learners',
    program_area: 'AI Literacy & Education', grant_type: 'general_operating', fiscal_year: 2026,
    amount: 200000, stage: 'active', period_start: '2026-07-01', period_end: '2027-06-30',
    purpose: 'General operating support for bilingual adult digital literacy programming across El Paso and Doña Ana counties.',
    requested_at: '2026-04-30', decision_at: '2026-06-11',
    approvals: [['legal', ...APPROVED('Dana Okonkwo', 185)], ['finance', ...APPROVED('Marcus Feld', 183)]],
    agreement: { template: 'GA-GOS', status: 'executed', drafted: '2026-06-12', sent: '2026-06-15', granteeSigned: '2026-06-24', ourSigned: '2026-06-26', effective: '2026-07-01' },
    payments: [
      ['2026-07-06', 100000, 'paid', '2026-07-06', 'check', null, d(-165), 'CHK 104881', d(-158)],
      // planted: stale IRS verification + payment in 23 days
      [d(23), 100000, 'approved', null, 'check', null, d(-5), null, null],
    ],
    deliverables: [
      ['interim_narrative', 'Mid-year programme update', '2027-01-15', 'scheduled'],
      ['final_narrative', 'Annual report', '2027-07-31', 'scheduled'],
    ],
    metrics: [['Learners served', 'people', 1800, 940, 'through Q4 2026'], ['Course completion', '%', 55, 58, 'through Q4 2026']],
    documents: [['proposal', 'Letter request', 'riogrande-request.pdf', '2026-04-30', 0], ['signed_agreement', 'Countersigned grant agreement', 'GR-2026-0004-executed.pdf', '2026-06-26', 1]],
  });

  mkGrant({
    org: 'Fundación Trabajo Digital', title: 'Platform worker upskilling — Iberian pilot',
    program_area: 'Economic Resilience', grant_type: 'project_support', fiscal_year: 2026,
    amount: 300000, currency: 'EUR', fx_rate: 1.08, stage: 'active',
    period_start: '2026-04-01', period_end: '2027-03-31', requires_ed: true, multi_year: true,
    purpose: 'To pilot a certified upskilling pathway for platform delivery and ride-hail workers in Madrid, Barcelona and Lisbon.',
    requested_at: '2026-01-22', decision_at: '2026-03-04',
    approvals: [['legal', ...APPROVED('Dana Okonkwo', 288)], ['finance', ...APPROVED('Marcus Feld', 286)], ['tax', ...APPROVED('Tomas Lindqvist', 284)], ['executive', ...APPROVED('Priya Raman', 282)]],
    agreement: { template: 'GA-INTL', status: 'executed', drafted: '2026-03-06', sent: '2026-03-10', granteeSigned: '2026-03-20', ourSigned: '2026-03-24', effective: '2026-04-01' },
    payments: [
      ['2026-04-06', 150000, 'paid', '2026-04-06', 'wire', null, d(-258), 'WIRE 7714029', d(-250)],
      // planted: falls after the ED expires in 48 days
      [d(92), 90000, 'scheduled', null, 'wire', null, null, null, null],
      [d(190), 60000, 'scheduled', null, 'wire', null, null, null, null],
    ],
    deliverables: [
      ['interim_narrative', 'Pilot interim report', '2026-10-31', 'accepted', '2026-10-28', 'Aisha Bello', '2026-11-06', 'Cohorts running in all three cities; certification body engaged.'],
      ['final_narrative', 'Final report', '2027-04-30', 'scheduled'],
      ['financial_report', 'Final financial report (EUR, with FX reconciliation)', '2027-04-30', 'scheduled'],
    ],
    metrics: [['Workers certified', 'people', 600, 221, 'through Oct 2026'], ['Employer partners', 'count', 15, 11, 'through Oct 2026']],
    documents: [['proposal', 'Proposal (ES/EN)', 'ftd-proposal.pdf', '2026-01-22', 0], ['ed_memo', 'Equivalency determination memorandum', 'ftd-ed-2026-0417.pdf', '2026-02-20', 1], ['signed_agreement', 'Countersigned grant agreement', 'GR-2026-0005-executed.pdf', '2026-03-24', 1]],
  });

  mkGrant({
    org: 'Thames Valley Skills Forum CIC', title: 'Employer-led retraining cohorts — Thames Valley',
    program_area: 'Economic Resilience', grant_type: 'project_support', fiscal_year: 2026,
    amount: 180000, currency: 'GBP', fx_rate: 1.27, stage: 'active',
    period_start: '2026-09-01', period_end: '2027-08-31', requires_er: true,
    purpose: 'To fund three employer-led retraining cohorts for administrative and contact-centre staff, delivered by a community interest company.',
    requested_at: '2026-05-19', decision_at: '2026-07-30',
    approvals: [['legal', ...APPROVED('Dana Okonkwo', 140)], ['finance', ...APPROVED('Marcus Feld', 138)], ['tax', ...APPROVED('Tomas Lindqvist', 136)], ['executive', ...APPROVED('Priya Raman', 134)]],
    // planted: ER grant whose agreement omits ER terms
    agreement: { template: 'GA-INTL', status: 'executed', drafted: '2026-08-02', sent: '2026-08-06', granteeSigned: '2026-08-18', ourSigned: '2026-08-21', effective: '2026-09-01', erTerms: false },
    payments: [
      ['2026-09-02', 90000, 'paid', '2026-09-02', 'wire', null, d(-112), 'WIRE 9014558', d(-104)],
      [d(74), 90000, 'scheduled', null, 'wire', null, null, null, null],
    ],
    // planted: no er_report scheduled
    deliverables: [['interim_narrative', 'Cohort 1 completion report', '2027-01-31', 'scheduled']],
    metrics: [['Learners enrolled', 'people', 240, 78, 'cohort 1']],
    documents: [['proposal', 'Proposal and cohort plan', 'tvsf-proposal.pdf', '2026-05-19', 0], ['signed_agreement', 'Countersigned grant agreement', 'GR-2026-0006-executed.pdf', '2026-08-21', 1]],
  });

  mkGrant({
    org: 'Alderpoint Civic Media', title: 'Local accountability reporting on municipal automation',
    program_area: 'Civil Society & Accountability', grant_type: 'project_support', fiscal_year: 2026,
    amount: 125000, stage: 'active', vehicle: 'fiscal_sponsor', sponsor: 'Meridian Fiscal Partners',
    period_start: '2026-08-01', period_end: '2027-07-31',
    purpose: 'To support a reporter and editor covering automated systems in Bay Area city government, administered through the project’s fiscal sponsor.',
    requested_at: '2026-05-02', decision_at: '2026-06-30',
    approvals: [['legal', ...APPROVED('Dana Okonkwo', 160)], ['finance', ...APPROVED('Marcus Feld', 158)], ['communications', ...APPROVED('Elena Vasquez', 156)]],
    agreement: { template: 'GA-FS', status: 'executed', drafted: '2026-07-02', sent: '2026-07-07', granteeSigned: '2026-07-18', ourSigned: '2026-07-21', effective: '2026-08-01', terms: 'Complete editorial independence. Anthropic has no review rights over any published material.' },
    payments: [
      ['2026-08-03', 62500, 'paid', '2026-08-03', 'ach', null, d(-142), 'ACH 2026080303', d(-134)],
      ['2027-02-01', 62500, 'scheduled', null, 'ach', null, null, null, null],
    ],
    deliverables: [['interim_narrative', 'Six-month editorial report', '2027-02-15', 'scheduled'], ['final_narrative', 'Final report', '2027-08-31', 'scheduled']],
    metrics: [['Investigations published', 'count', 8, 3, 'through Dec 2026']],
    documents: [['proposal', 'Editorial plan', 'alderpoint-plan.pdf', '2026-05-02', 0], ['signed_agreement', 'Countersigned agreement (sponsor)', 'GR-2026-0007-executed.pdf', '2026-07-21', 1]],
  });

  mkGrant({
    org: 'Harbor Light Community Clinics', title: 'Clinical decision-support evaluation and staff training',
    program_area: 'Health & Science Access', grant_type: 'project_support', fiscal_year: 2026,
    amount: 400000, stage: 'active', period_start: '2026-02-01', period_end: '2026-12-31',
    purpose: 'To evaluate the safety and equity of clinical decision-support tooling across six community health centres and train clinical staff on appropriate use.',
    requested_at: '2025-11-14', decision_at: '2026-01-12',
    approvals: [['legal', ...APPROVED('Dana Okonkwo', 330)], ['finance', ...APPROVED('Marcus Feld', 328)], ['executive', ...APPROVED('Priya Raman', 326)]],
    agreement: { template: 'GA-PROJ', status: 'executed', drafted: '2026-01-14', sent: '2026-01-16', granteeSigned: '2026-01-24', ourSigned: '2026-01-27', effective: '2026-02-01' },
    payments: [
      ['2026-02-03', 200000, 'paid', '2026-02-03', 'ach', null, d(-320), 'ACH 2026020302', d(-312)],
      ['2026-08-03', 200000, 'paid', '2026-08-03', 'ach', null, d(-142), 'ACH 2026080311', d(-135)],
    ],
    // planted: period over, final report received but sitting unreviewed for 40 days
    deliverables: [
      ['interim_narrative', 'Interim evaluation memo', '2026-07-31', 'accepted', '2026-07-29', 'Aisha Bello', '2026-08-05', 'On track.'],
      ['final_narrative', 'Final evaluation report', d(-45), 'received', d(-41), null, null, null],
      ['financial_report', 'Final financial report', d(-45), 'accepted', d(-41), 'Marcus Feld', d(-30), 'Full spend; no funds to return.'],
    ],
    metrics: [['Clinicians trained', 'people', 350, 388, 'full term'], ['Sites evaluated', 'count', 6, 6, 'full term'], ['Documented safety issues resolved', 'count', 0, 14, 'full term']],
    documents: [['proposal', 'Evaluation protocol', 'harbor-protocol.pdf', '2025-11-14', 0], ['signed_agreement', 'Countersigned grant agreement', 'GR-2026-0008-executed.pdf', '2026-01-27', 1], ['report', 'Final evaluation report', 'harbor-final.pdf', d(-41), 1], ['determination_letter', 'IRS determination letter', 'harbor-determination.pdf', '2025-11-20', 1]],
  });

  mkGrant({
    org: 'Tenderloin Neighbourhood Table', title: 'Neighbourhood food security — general support',
    program_area: 'Local Communities', grant_type: 'general_operating', fiscal_year: 2026,
    amount: 150000, stage: 'active', period_start: '2026-01-01', period_end: '2026-12-31',
    purpose: 'Unrestricted general operating support for food security and case management in the Tenderloin.',
    requested_at: '2025-10-30', decision_at: '2025-12-08',
    // planted: consent form sent with the agreement and never returned, so the
    // fund may not name them publicly until someone chases it.
    publicity: 'pending',
    approvals: [['legal', ...APPROVED('Dana Okonkwo', 360)], ['finance', ...APPROVED('Marcus Feld', 358)]],
    agreement: { template: 'GA-GOS', status: 'executed', drafted: '2025-12-10', sent: '2025-12-12', granteeSigned: '2025-12-18', ourSigned: '2025-12-19', effective: '2026-01-01' },
    payments: [['2026-01-05', 150000, 'paid', '2026-01-05', 'ach', null, d(-350), 'ACH 2026010502', d(-342)]],
    deliverables: [['final_narrative', 'Annual report', d(-20), 'accepted', d(-24), 'Jordan Reyes', d(-18), 'Clean report; meals served well above target.']],
    metrics: [['Meals served', 'count', 180000, 214000, '2026'], ['Households reached', 'count', 2200, 2470, '2026']],
    documents: [['signed_agreement', 'Countersigned grant agreement', 'GR-2026-0009-executed.pdf', '2025-12-19', 1], ['report', 'Annual report', 'tnt-annual-2026.pdf', d(-24), 1], ['determination_letter', 'IRS determination letter', 'tnt-determination.pdf', '2025-11-02', 1]],
  });

  mkGrant({
    org: 'Hollow Creek Teachers Collaborative', title: 'Rural classroom AI literacy coaching',
    program_area: 'AI Literacy & Education', grant_type: 'project_support', fiscal_year: 2026,
    amount: 220000, stage: 'active', period_start: '2026-08-15', period_end: '2027-08-14',
    purpose: 'To place instructional coaches in eleven rural districts and develop an open AI-literacy unit for grades 6–12.',
    requested_at: '2026-04-11', decision_at: '2026-07-02',
    approvals: [['legal', ...APPROVED('Dana Okonkwo', 150)], ['finance', ...APPROVED('Marcus Feld', 148)], ['communications', ...APPROVED('Elena Vasquez', 146)]],
    agreement: { template: 'GA-PROJ', status: 'executed', drafted: '2026-07-06', sent: '2026-07-10', granteeSigned: '2026-07-28', ourSigned: '2026-07-31', effective: '2026-08-15' },
    payments: [
      ['2026-08-17', 110000, 'paid', '2026-08-17', 'ach', null, d(-128), 'ACH 2026081704', d(-120)],
      [d(45), 110000, 'scheduled', null, 'ach', 'Interim report accepted', null, null, null],
    ],
    conditions: [['Interim report accepted', 'precedent_to_payment', d(14), 'open']],
    deliverables: [
      ['interim_narrative', 'Semester one coaching report', d(14), 'scheduled'],
      ['final_narrative', 'Final report and open curriculum release', '2027-09-15', 'scheduled'],
    ],
    metrics: [['Teachers coached', 'people', 165, 71, 'semester 1'], ['Districts participating', 'count', 11, 11, 'semester 1']],
    documents: [['proposal', 'Coaching model and budget', 'hollowcreek-proposal.pdf', '2026-04-11', 0], ['signed_agreement', 'Countersigned grant agreement', 'GR-2026-0010-executed.pdf', '2026-07-31', 1]],
  });

  mkGrant({
    org: 'Ubuntu Digital Futures Trust', title: 'Secondary school AI literacy curriculum — Southern Africa',
    program_area: 'AI Literacy & Education', grant_type: 'project_support', fiscal_year: 2026,
    amount: 275000, stage: 'active', period_start: '2026-06-15', period_end: '2027-06-14', requires_ed: true,
    purpose: 'To adapt and deploy an open AI-literacy curriculum in 120 secondary schools across South Africa, Botswana and Namibia, with teacher training.',
    requested_at: '2026-02-28', decision_at: '2026-05-20',
    approvals: [['legal', ...APPROVED('Dana Okonkwo', 205)], ['finance', ...APPROVED('Marcus Feld', 203)], ['tax', ...APPROVED('Tomas Lindqvist', 201)], ['executive', ...APPROVED('Priya Raman', 199)]],
    agreement: { template: 'GA-INTL', status: 'executed', drafted: '2026-05-22', sent: '2026-05-27', granteeSigned: '2026-06-05', ourSigned: '2026-06-09', effective: '2026-06-15' },
    payments: [
      ['2026-06-16', 137500, 'paid', '2026-06-16', 'wire', null, d(-188), 'WIRE 8117744', d(-180)],
      [d(104), 137500, 'scheduled', null, 'wire', null, null, null, null],
    ],
    deliverables: [
      ['interim_narrative', 'Deployment interim report', '2026-12-31', 'scheduled'],
      ['final_narrative', 'Final report', '2027-07-31', 'scheduled'],
    ],
    metrics: [['Schools reached', 'count', 120, 54, 'through Nov 2026'], ['Teachers trained', 'people', 480, 196, 'through Nov 2026']],
    documents: [['proposal', 'Curriculum adaptation plan', 'ubuntu-plan.pdf', '2026-02-28', 0], ['ed_memo', 'Equivalency determination memorandum', 'ubuntu-ed-2026-0881.pdf', '2026-04-02', 1], ['signed_agreement', 'Countersigned grant agreement', 'GR-2026-0011-executed.pdf', '2026-06-09', 1]],
  });

  mkGrant({
    org: 'Statewide Court Navigators', title: 'Plain-language court guidance — general support',
    program_area: 'Civil Society & Accountability', grant_type: 'general_operating', fiscal_year: 2026,
    amount: 175000, stage: 'active', period_start: '2026-03-15', period_end: '2027-03-14',
    purpose: 'General operating support for plain-language guidance and navigator services for self-represented litigants.',
    requested_at: '2026-01-05', decision_at: '2026-02-26',
    // Consent asked for and declined: they appear before courts against
    // automated eligibility systems and would rather not be listed as funded
    // by an AI company. A decision, not an omission — so nothing to chase, and
    // the public page simply does not name them.
    publicity: 'withheld',
    approvals: [['legal', ...APPROVED('Dana Okonkwo', 290)], ['finance', ...APPROVED('Marcus Feld', 288)]],
    agreement: { template: 'GA-GOS', status: 'executed', drafted: '2026-02-27', sent: '2026-03-02', granteeSigned: '2026-03-09', ourSigned: '2026-03-11', effective: '2026-03-15' },
    payments: [
      ['2026-03-16', 87500, 'paid', '2026-03-16', 'ach', null, d(-282), 'ACH 2026031602', d(-274)],
      ['2026-09-15', 87500, 'paid', '2026-09-15', 'ach', null, d(-100), 'ACH 2026091508', d(-92)],
    ],
    deliverables: [
      ['interim_narrative', 'Mid-term update', '2026-09-30', 'accepted', '2026-09-26', 'Aisha Bello', '2026-10-03', 'Navigator volume up 30% year on year.'],
      ['final_narrative', 'Annual report', '2027-04-15', 'scheduled'],
    ],
    metrics: [['Litigants assisted', 'people', 14000, 9100, 'through Sep 2026']],
    documents: [['signed_agreement', 'Countersigned grant agreement', 'GR-2026-0012-executed.pdf', '2026-03-11', 1], ['determination_letter', 'IRS determination letter', 'scn-determination.pdf', '2026-01-09', 1]],
  });

  // ===================== FY2026 — IN FLIGHT / PROBLEMS =====================
  mkGrant({
    org: 'Sequoia Science Access Fund', title: 'Compute access for under-resourced research groups',
    program_area: 'Health & Science Access', grant_type: 'project_support', fiscal_year: 2026,
    amount: 350000, stage: 'agreement', period_start: '2027-01-01', period_end: '2027-12-31',
    purpose: 'To regrant compute credits and provide technical support to twenty academic research groups at minority-serving institutions.',
    requested_at: '2026-08-19', decision_at: '2026-11-20',
    coi: 'A member of the Sequoia board of directors is the spouse of an Anthropic employee in the Research organisation.',
    approvals: [['legal', 'approved', 'Dana Okonkwo', 5, d(-22), d(-15)], ['finance', 'approved', 'Marcus Feld', 5, d(-22), d(-16)], ['executive', 'approved', 'Priya Raman', 5, d(-22), d(-14)], ['conflicts', 'pending', 'Dana Okonkwo', 5, d(-22), null]],
    // planted: agreement not executed, payment inside 14 days, COI uncleared
    agreement: { template: 'GA-REGRANT', status: 'sent', drafted: d(-12), sent: d(-9) },
    payments: [
      [d(11), 175000, 'approved', null, 'wire', null, d(-6), null, null],
      ['2027-07-01', 175000, 'scheduled', null, 'wire', null, null, null, null],
    ],
    deliverables: [['interim_narrative', 'Regrant slate and interim report', '2027-07-15', 'scheduled'], ['final_narrative', 'Final report', '2028-01-31', 'scheduled']],
    documents: [['proposal', 'Regranting plan', 'sequoia-regrant-plan.pdf', '2026-08-19', 0]],
    comms: [['outbound', 'email', 'Agreement sent for signature', 'Sent the regranting agreement; asked for signature by the 22nd.', ts(-9)]],
  });

  mkGrant({
    org: 'Northgate Youth Robotics', title: 'Regional robotics championship sponsorship',
    program_area: 'Local Communities', grant_type: 'sponsorship', fiscal_year: 2026,
    amount: 60000, stage: 'approval', period_start: '2027-03-01', period_end: '2027-05-31',
    purpose: 'Title sponsorship of the 2027 regional youth robotics championship, including workshops for 600 students.',
    requested_at: d(-40), benefits_fmv: 9500,
    benefits: 'Logo on event signage and jerseys, a ten-minute keynote slot, and four VIP tables at the awards dinner.',
    // planted: sponsorship with benefits and no Comms/Tax sign-off
    approvals: [['legal', 'approved', 'Dana Okonkwo', 5, d(-28), d(-21)], ['finance', 'pending', 'Marcus Feld', 5, d(-28), null], ['communications', 'not_started', 'Elena Vasquez', 5, null, null], ['tax', 'not_started', 'Tomas Lindqvist', 5, null, null]],
    payments: [[d(70), 60000, 'scheduled', null, 'check', null, null, null, null]],
    deliverables: [['final_narrative', 'Post-event report with attendance data', '2027-06-30', 'scheduled']],
    documents: [['proposal', 'Sponsorship prospectus', 'northgate-prospectus.pdf', d(-40), 0]],
  });

  mkGrant({
    org: 'Kesling Institute for Applied Ethics', title: 'Professional ethics curriculum for technical graduate programmes',
    program_area: 'AI Literacy & Education', grant_type: 'project_support', fiscal_year: 2026,
    amount: 140000, stage: 'agreement', period_start: '2027-01-15', period_end: '2027-12-31', requires_er: true,
    purpose: 'To develop and pilot an applied ethics module for graduate engineering programmes, delivered by a private foundation and therefore subject to expenditure responsibility.',
    requested_at: d(-75), decision_at: d(-20),
    approvals: [['legal', 'approved', 'Dana Okonkwo', 5, d(-19), d(-13)], ['finance', 'approved', 'Marcus Feld', 5, d(-19), d(-12)], ['tax', 'changes_requested', 'Tomas Lindqvist', 5, d(-19), d(-6), 'Expenditure responsibility clauses must be in the body, not an annexe. Separate-account language is also missing.']],
    agreement: { template: 'GA-ER', status: 'in_legal_review', drafted: d(-10), erTerms: true },
    payments: [[d(35), 70000, 'scheduled', null, 'wire', null, null, null, null], [d(200), 70000, 'scheduled', null, 'wire', null, null, null, null]],
    deliverables: [['er_report', 'Expenditure responsibility report — year 1', '2028-01-31', 'scheduled'], ['final_narrative', 'Final report', '2028-01-31', 'scheduled']],
    documents: [['proposal', 'Curriculum proposal', 'kesling-proposal.pdf', d(-75), 0]],
  });

  mkGrant({
    org: 'Brightwater Data Stewards', title: 'Community data governance training — Gulf Coast',
    program_area: 'Civil Society & Accountability', grant_type: 'project_support', fiscal_year: 2026,
    amount: 95000, stage: 'agreement', period_start: '2027-01-01', period_end: '2027-12-31',
    purpose: 'To train twelve community organisations in data governance and to publish a plain-language toolkit for coastal resilience planning.',
    requested_at: d(-90), decision_at: d(-25),
    approvals: [['legal', 'approved', 'Dana Okonkwo', 5, d(-24), d(-18)], ['finance', 'approved', 'Marcus Feld', 5, d(-24), d(-17)]],
    agreement: { template: 'GA-PROJ', status: 'partially_executed', drafted: d(-16), sent: d(-13), granteeSigned: d(-4) },
    // planted: ACH payee with no banking verification + payment near
    payments: [[d(18), 47500, 'approved', null, 'ach', null, d(-3), null, null], [d(200), 47500, 'scheduled', null, 'ach', null, null, null, null]],
    deliverables: [['interim_narrative', 'Interim training report', '2027-07-31', 'scheduled'], ['final_narrative', 'Final report and toolkit', '2028-01-31', 'scheduled']],
    documents: [['proposal', 'Training plan', 'brightwater-plan.pdf', d(-90), 0]],
  });

  mkGrant({
    org: 'Ridgeline Mutual Aid Collective', title: 'Flood recovery rapid response',
    program_area: 'Rapid Response', grant_type: 'rapid_response', fiscal_year: 2026,
    amount: 50000, stage: 'diligence', vehicle: 'daf', daf: true,
    period_start: d(5), period_end: d(185),
    purpose: 'Rapid unrestricted support for volunteer-led flood recovery in western North Carolina, recommended through the Anthropic donor-advised fund.',
    requested_at: d(-9), publicity: 'pending',
    // planted: DAF grant carrying a return benefit
    benefits_fmv: 4000, benefits: 'Named recognition at the recovery fundraiser plus two tickets for Anthropic staff.',
    approvals: [['legal', 'pending', 'Dana Okonkwo', 3, d(-7), null], ['finance', 'not_started', 'Marcus Feld', 3, null, null], ['tax', 'not_started', 'Tomas Lindqvist', 3, null, null]],
    payments: [[d(12), 50000, 'pending_conditions', null, 'daf_grant', null, null, null, null]],
    documents: [['proposal', 'One-page request', 'ridgeline-request.pdf', d(-9), 0]],
    comms: [['inbound', 'email', 'Urgent request — flood recovery', 'Volunteer coordinator asking for rapid support; no 501(c)(3).', ts(-9)]],
  });

  mkGrant({
    org: 'Kōdo Community Technology Association', title: 'Technology access for older adults — rural Japan',
    program_area: 'Local Communities', grant_type: 'project_support', fiscal_year: 2027,
    amount: 22000000, currency: 'JPY', fx_rate: 0.0066, stage: 'diligence',
    period_start: '2027-04-01', period_end: '2028-03-31', requires_ed: true,
    purpose: 'To extend technology access and support programmes for older adults in twenty rural municipalities.',
    requested_at: d(-52),
    approvals: [['legal', 'not_started', 'Dana Okonkwo', 5, null, null], ['finance', 'not_started', 'Marcus Feld', 5, null, null], ['tax', 'pending', 'Tomas Lindqvist', 5, d(-30), null]],
    payments: [['2027-04-05', 11000000, 'scheduled', null, 'wire', null, null, null, null], ['2027-10-01', 11000000, 'scheduled', null, 'wire', null, null, null, null]],
    documents: [['proposal', 'Proposal (JP/EN)', 'kodo-proposal.pdf', d(-52), 0]],
  });

  // planted: stalled in intake, nobody has touched it
  mkGrant({
    org: 'Civic Signal Research', title: 'Local news information ecosystem measurement',
    program_area: 'Civil Society & Accountability', grant_type: 'project_support', fiscal_year: 2027,
    amount: 185000, stage: 'intake', requested_at: d(-61), created_at: ts(-61),
    period_start: '2027-02-01', period_end: '2028-01-31',
    purpose: 'To measure changes in local civic information availability and quality in twelve mid-sized media markets.',
    documents: [['proposal', 'Concept note', 'civicsignal-concept.pdf', d(-61), 0]],
  });

  mkGrant({
    org: 'Fulton Street Workforce Alliance', title: 'Renewal — displaced worker retraining, year two',
    program_area: 'Economic Resilience', grant_type: 'project_support', fiscal_year: 2027,
    amount: 900000, stage: 'approval', period_start: '2027-03-01', period_end: '2028-02-29', multi_year: true,
    purpose: 'Year two of the retraining partnership, expanding to eight cohorts and adding an employer commitment pipeline.',
    requested_at: d(-45),
    approvals: [['legal', 'approved', 'Dana Okonkwo', 5, d(-30), d(-24)], ['finance', 'approved', 'Marcus Feld', 5, d(-30), d(-25)], ['executive', 'pending', 'Priya Raman', 7, d(-30), null], ['communications', 'approved', 'Elena Vasquez', 5, d(-30), d(-22)]],
    payments: [['2027-03-01', 450000, 'scheduled', null, 'ach', null, null, null, null], ['2027-09-01', 270000, 'scheduled', null, 'ach', null, null, null, null], ['2028-02-01', 180000, 'scheduled', null, 'ach', null, null, null, null]],
    deliverables: [['interim_narrative', 'Interim report', '2027-09-15', 'scheduled'], ['final_narrative', 'Final report', '2028-03-31', 'scheduled']],
    documents: [['proposal', 'Renewal proposal', 'fulton-renewal-2027.pdf', d(-45), 0]],
  });

  mkGrant({
    org: 'Tenderloin Neighbourhood Table', title: 'Neighbourhood food security — FY2027 general support',
    program_area: 'Local Communities', grant_type: 'general_operating', fiscal_year: 2027,
    amount: 165000, stage: 'approval', period_start: '2027-01-01', period_end: '2027-12-31',
    purpose: 'Renewed unrestricted general operating support.',
    requested_at: d(-38),
    approvals: [['legal', 'approved', 'Dana Okonkwo', 5, d(-26), d(-20)], ['finance', 'pending', 'Marcus Feld', 5, d(-26), null]],
    payments: [['2027-01-05', 165000, 'scheduled', null, 'ach', null, null, null, null]],
    deliverables: [['final_narrative', 'Annual report', '2028-01-31', 'scheduled']],
  });

  mkGrant({
    org: 'Open Ledger Policy Project', title: 'Audit methodology dissemination — FY2027',
    program_area: 'Civil Society & Accountability', grant_type: 'project_support', fiscal_year: 2027,
    amount: 240000, stage: 'intake', requested_at: d(-14), period_start: '2027-06-01', period_end: '2028-05-31',
    purpose: 'To train state audit offices in the published methodology and maintain the open tooling.',
  });

  // ============================ CLOSED =====================================
  mkGrant({
    org: 'Northgate Youth Robotics', title: 'After-school engineering programme — FY2025',
    program_area: 'Local Communities', grant_type: 'project_support', fiscal_year: 2025,
    amount: 75000, stage: 'closed', period_start: '2025-01-01', period_end: '2025-12-31',
    closed_at: '2026-03-14', closeout_note: 'All deliverables accepted. Full spend, no funds returned. Recommended for renewal.',
    purpose: 'To run after-school engineering programming at six South and West Side schools.',
    requested_at: '2024-09-12', decision_at: '2024-11-20',
    approvals: [['legal', ...APPROVED('Dana Okonkwo', 760)], ['finance', ...APPROVED('Marcus Feld', 758)]],
    agreement: { template: 'GA-PROJ', status: 'executed', drafted: '2024-11-22', sent: '2024-11-25', granteeSigned: '2024-12-05', ourSigned: '2024-12-09', effective: '2025-01-01' },
    payments: [['2025-01-08', 75000, 'paid', '2025-01-08', 'check', null, d(-720), 'CHK 101204', d(-712)]],
    deliverables: [['final_narrative', 'Final report', '2026-01-31', 'accepted', '2026-01-24', 'Jordan Reyes', '2026-02-10', 'Strong results; 94% of participants completed.']],
    metrics: [['Students enrolled', 'people', 240, 268, '2025'], ['Completion rate', '%', 85, 94, '2025']],
    documents: [['signed_agreement', 'Countersigned grant agreement', 'GR-2025-0001-executed.pdf', '2024-12-09', 1], ['report', 'Final report', 'northgate-final-2025.pdf', '2026-01-24', 1]],
  });

  mkGrant({
    org: 'Civic Signal Research', title: 'Pilot study — civic information baseline',
    program_area: 'Civil Society & Accountability', grant_type: 'project_support', fiscal_year: 2025,
    amount: 60000, stage: 'closed', period_start: '2025-04-01', period_end: '2026-03-31',
    closed_at: '2026-06-02', closeout_note: 'Pilot complete; baseline published. Renewal concept invited.',
    purpose: 'To establish a measurement baseline for civic information availability in four markets.',
    approvals: [['legal', ...APPROVED('Dana Okonkwo', 640)], ['finance', ...APPROVED('Marcus Feld', 638)]],
    agreement: { template: 'GA-PROJ', status: 'executed', drafted: '2025-02-10', sent: '2025-02-14', granteeSigned: '2025-02-25', ourSigned: '2025-02-27', effective: '2025-04-01' },
    payments: [['2025-04-07', 60000, 'paid', '2025-04-07', 'ach', null, d(-630), 'ACH 2025040703', d(-622)]],
    deliverables: [['final_narrative', 'Baseline report', '2026-04-30', 'accepted', '2026-04-22', 'Aisha Bello', '2026-05-06', 'Published openly as promised.']],
    documents: [['signed_agreement', 'Countersigned grant agreement', 'GR-2025-0002-executed.pdf', '2025-02-27', 1]],
  });

  // =========================== DECLINED ====================================
  mkGrant({
    org: 'Kesling Institute for Applied Ethics', title: 'Annual ethics convening sponsorship',
    program_area: 'AI Literacy & Education', grant_type: 'sponsorship', fiscal_year: 2026,
    amount: 85000, stage: 'declined', requested_at: d(-160), decision_at: d(-120),
    declined_reason: 'Outside the current strategy: convening support for an already well-resourced audience. Suggested the applicant return with the curriculum proposal instead, which they did.',
    purpose: 'Sponsorship of an annual professional ethics convening.',
  });

  mkGrant({
    org: 'Sequoia Science Access Fund', title: 'Equipment endowment contribution',
    program_area: 'Health & Science Access', grant_type: 'project_support', fiscal_year: 2026,
    amount: 500000, stage: 'declined', requested_at: d(-210), decision_at: d(-175),
    declined_reason: 'Endowment contributions are out of scope for the corporate programme. Redirected to a time-bound regranting proposal.',
    purpose: 'Contribution to a permanent equipment endowment.',
  });

  // --- public benefit beyond grants ---------------------------------------
  const PB = [
    [2026, 'api_credits', 'Model access credits for academic and nonprofit research', 'Developer Relations', 4200000, 'USD of credits', 4200000, 'Sequoia Science Access Fund', 1],
    [2026, 'api_credits', 'Credits for nonprofit capacity-building cohort', 'Developer Relations', 850000, 'USD of credits', 850000, null, 1],
    [2026, 'volunteer_hours', 'Employee skills-based volunteering', 'People Team', 4180, 'hours', 627000, null, 1],
    [2026, 'matching_gifts', 'Employee donation matching', 'People Team', 1844, 'matched gifts', 2960000, null, 1],
    [2026, 'pro_bono', 'Pro bono legal and security review for nonprofit partners', 'Legal / Security', 960, 'hours', 384000, null, 0],
    [2026, 'discounted_access', 'Nonprofit pricing programme', 'Sales', 310, 'organizations', 1740000, null, 1],
    [2026, 'in_kind', 'Conference space and event hosting for community groups', 'Workplace', 42, 'events', 168000, null, 0],
    [2025, 'api_credits', 'Model access credits for academic and nonprofit research', 'Developer Relations', 2100000, 'USD of credits', 2100000, null, 1],
    [2025, 'volunteer_hours', 'Employee skills-based volunteering', 'People Team', 2240, 'hours', 336000, null, 1],
    [2025, 'matching_gifts', 'Employee donation matching', 'People Team', 1105, 'matched gifts', 1620000, null, 1],
  ];
  for (const [fy, cat, desc, team, qty, unit, usd, org, ver] of PB) {
    insert('public_benefit_entries', {
      fiscal_year: fy, category: cat, description: desc, owning_team: team, quantity: qty,
      unit, usd_value: usd, org_id: org ? orgId[org] : null, source: 'Internal reporting',
      verified: ver, verified_by: ver ? 'Jordan Reyes' : null, updated_at: stamp,
    });
  }

  // --- tasks ---------------------------------------------------------------
  const gid = (num) => one('SELECT id FROM grants WHERE grant_number = ?', num)?.id ?? null;
  const TASKS = [
    ['Reconcile November disbursements with Finance close', gid('GR-2026-0002'), d(3), 'high'],
    ['Draft FY2026 leadership update — portfolio and outcomes', null, d(9), 'high'],
    ['Confirm Public Benefit Report grantee name consents', null, d(16), 'normal'],
    ['Book the FY2027 grantee reporting calendar', null, d(26), 'normal'],
    ['Collect FY2026 volunteer hours from the People Team', null, d(6), 'normal'],
  ];
  for (const [title, g, due, pri] of TASKS) {
    insert('tasks', { title, grant_id: g, org_id: null, due_date: due, assignee: 'Jordan Reyes', priority: pri, status: 'open', note: null, created_at: stamp, completed_at: null });
  }

  // --- agents --------------------------------------------------------------
  // The catalogue mirrors the playbooks in lib/agents.js; the table is what the
  // UI reads so an operator can turn one off without a deploy.
  for (const a of AGENTS) {
    insert('agents', {
      key: a.key, name: a.name, summary: a.summary, detail: a.detail,
      scope_kind: a.scope_kind, scope_noun: a.scope_noun,
      writes: JSON.stringify(a.writes ?? []), default_autonomy: a.default_autonomy,
      est_minutes: a.est_minutes, is_active: 1,
    });
  }

  insert('notification_settings', {
    id: 1,
    slack_enabled: 1, slack_channel: '#grants-ops',
    email_enabled: 1, email_to: 'jordan.reyes@example.com',
    sms_enabled: 0, sms_to: '+1 415 555 0168',
    quiet_from: '19:00', quiet_to: '08:00',
  });

  // --- a little history so "stalled" detection has something to read -------
  for (const g of all('SELECT id, grant_number, created_at, stage FROM grants')) {
    insert('activity_log', {
      at: g.created_at, actor: 'Jordan Reyes', entity_type: 'grant', entity_id: g.id, grant_id: g.id,
      action: 'created', summary: `${g.grant_number} created at stage ${g.stage}`, detail: null,
    });
  }

  seedApplications();
  seedGiving();
  seedAgentRuns();

  const counts = ['organizations','grants','payments','deliverables','approvals','diligence_checks','documents','public_benefit_entries','agents','agent_tasks','applications','outreach_drafts','employee_gifts']
    .map((t) => `${t}=${one(`SELECT COUNT(*) n FROM ${t}`).n}`).join('  ');
  return counts;
}



/* The inbound queue.

   Every application here is built to exercise a different branch of the
   intake logic rather than to flatter it: one that cannot be funded at all,
   one whose fiscal sponsor is unnamed, one that arrived without the documents,
   one asking for more than the programme has left, one that has been sitting
   untouched for long enough that the programme owes the applicant an apology.

   Nothing is sent. Where a message has gone out it is because someone
   approved the draft, and the approval is in the record. */
function seedApplications() {
  const APPS = [
    {
      // Strong, complete, with the Lead. The happy path.
      org_name: 'Second Shift Learning', type: 'public_charity', ein: '83-4417206',
      country: 'US', state: 'MI', city: 'Detroit', website: 'secondshift.example.org',
      annual_budget: 1850000,
      contact: ['Marisol Vega', 'mvega@example.org', 'Executive Director'],
      program_area: 'Economic Resilience',
      title: 'Evening retraining for shift workers displaced by automation',
      summary: 'Second Shift Learning runs evening and weekend retraining cohorts for warehouse and logistics workers whose jobs have been automated, in Detroit and Flint. The programme combines a twelve-week technical curriculum with wage replacement for the hours workers give up, case management, and employer placement agreements with eleven regional employers. This grant would fund four cohorts of forty workers, the placement team, and an independent evaluation of wage outcomes twelve months after completion. We are asking for support over two years because placement outcomes cannot be measured in one.',
      amount: 400000, months: 24,
      attachments: ['Proposal or project plan', 'Project budget', 'Organisation budget', 'IRS determination letter'],
      population: 'Warehouse and logistics workers in Wayne and Genesee counties',
      round: 'shortlist', submitted: -34, moved: -12, assigned: 'Priya Raman',
      acknowledged: true,
      note: 'Priya has read it and wants a conversation about whether two years at this level is the right shape.',
    },
    {
      // Complete and perfectly fundable — and nobody has touched it for 25
      // days. The number the programme should be judged on.
      org_name: 'Cedar County Adult Literacy', type: 'public_charity', ein: '39-1182044',
      country: 'US', state: 'IA', city: 'Tipton', website: 'cedarliteracy.example.org',
      annual_budget: 620000,
      contact: ['Dale Brennan', 'dbrennan@example.org', 'Program Director'],
      program_area: 'AI Literacy & Education',
      title: 'Plain-language AI literacy for adult learners in rural Iowa',
      summary: 'Cedar County Adult Literacy teaches reading, numeracy and digital skills to roughly nine hundred adult learners a year across six rural counties. Our tutors are now being asked questions about AI tools by learners who encounter them at work — in meatpacking scheduling, in benefits applications, in hiring. We would develop a plain-language AI literacy unit for adult learners reading below a ninth-grade level, train our forty-two volunteer tutors to teach it, and release the curriculum openly for other adult education providers. The unit would be classroom-tested with learners before release.',
      amount: 95000, months: 12,
      attachments: ['Proposal or project plan', 'Project budget', 'Organisation budget', 'IRS determination letter'],
      population: 'Adult learners reading below a ninth-grade level',
      round: 'received', submitted: -25, moved: -25,
      acknowledged: true,
    },
    {
      // Arrived without the paper. The commonest case by far.
      org_name: 'Harborside Tenants Union', type: 'public_charity', ein: '26-3390118',
      country: 'US', state: 'NY', city: 'Brooklyn',
      annual_budget: 0,
      contact: ['Imani Carter', 'icarter@example.org', null],
      program_area: 'Civil Society & Accountability',
      title: 'Challenging automated tenant screening',
      summary: 'We help tenants who have been refused housing by automated screening systems to find out why and to challenge the decision.',
      amount: 120000, months: null,
      attachments: [],
      round: 'screening', submitted: -16, moved: -9,
      acknowledged: true, requestedInfo: true,
    },
    {
      // Cannot be funded as submitted: a company.
      org_name: 'Lumen Civic Analytics, Inc.', type: 'for_profit', ein: null,
      country: 'US', state: 'CA', city: 'Oakland', website: 'lumencivic.example.com',
      annual_budget: 2400000,
      contact: ['Theo Sandoval', 'theo@example.com', 'Founder'],
      program_area: 'Civil Society & Accountability',
      title: 'Open dashboards for municipal algorithm registers',
      summary: 'Lumen builds public dashboards that let residents see which algorithms their city government uses, what they decide, and how to appeal. We work with four city governments today and would use this grant to open-source the dashboard and offer it free to any municipality under 250,000 people. The code would be released under an Apache licence and we would not charge for the hosted version for cities below that threshold.',
      amount: 180000, months: 18,
      attachments: ['Proposal or project plan', 'Project budget'],
      round: 'received', submitted: -6, moved: -6,
      acknowledged: true,
    },
    {
      // Cannot be funded as submitted: an individual.
      org_name: 'Dr Ruth Oyelaran', type: 'individual', ein: null,
      country: 'US', state: 'MA', city: 'Somerville',
      annual_budget: 0,
      contact: ['Ruth Oyelaran', 'r.oyelaran@example.org', 'Independent researcher'],
      program_area: 'Health & Science Access',
      title: 'Independent audit of clinical triage tooling',
      summary: 'I am an independent researcher and former emergency physician. I would audit the triage tools now deployed in six regional hospital systems for differential performance by patient race and primary language, and publish the method and findings.',
      amount: 85000, months: 12,
      attachments: ['Proposal or project plan'],
      round: 'received', submitted: -11, moved: -11,
      acknowledged: true,
    },
    {
      // Fiscally sponsored, sponsor not named — a stop, but a fixable one.
      org_name: 'The Bayview Data Clinic', type: 'fiscally_sponsored', ein: null,
      country: 'US', state: 'CA', city: 'San Francisco',
      annual_budget: 310000,
      contact: ['Nia Whitfield', 'nia@example.org', 'Project Lead'],
      program_area: 'Local Communities',
      title: 'A neighbourhood data clinic for Bayview–Hunters Point',
      summary: 'The Bayview Data Clinic is a walk-in service where residents can get help with the automated systems that decide things about them: benefits eligibility, tenant screening, school assignment, credit. We are a fiscally sponsored project and have operated for two years on volunteer time. This grant would fund a half-time coordinator, two part-time advocates drawn from the neighbourhood, and the rent on a storefront two days a week.',
      amount: 140000, months: 18,
      attachments: ['Proposal or project plan', 'Project budget'],
      round: 'screening', submitted: -19, moved: -13,
      acknowledged: true,
    },
    {
      // Outside the US: real, fundable, and expensive to paper.
      org_name: 'Stichting Open Werk', type: 'foreign_charity', ein: null,
      country: 'NL', city: 'Rotterdam', website: 'openwerk.example.nl',
      annual_budget: 1100000,
      contact: ['Sanne de Vries', 'sdevries@example.nl', 'Director'],
      program_area: 'Economic Resilience',
      title: 'Works council support on workplace automation',
      summary: 'Stichting Open Werk trains and advises Dutch works councils on the automation of work: what the law entitles them to be told, how to read a vendor claim, and how to negotiate over scheduling and monitoring systems. We would extend the programme to the logistics and contact-centre sectors, train sixty council members, and publish a negotiating handbook in Dutch and English.',
      amount: 220000, months: 24,
      attachments: ['Proposal or project plan', 'Project budget', 'Organisation budget', 'Most recent audited accounts'],
      round: 'screening', submitted: -21, moved: -15,
      acknowledged: true,
    },
    {
      // Asks for more than the programme has left this year.
      org_name: 'Meridian Clinical Equity Network', type: 'public_charity', ein: '45-5120973',
      country: 'US', state: 'IL', city: 'Chicago', website: 'meridianequity.example.org',
      annual_budget: 4800000,
      contact: ['Dr Anjali Shah', 'ashah@example.org', 'Chief Research Officer'],
      program_area: 'Health & Science Access',
      title: 'Multi-site evaluation of clinical decision support',
      summary: 'Meridian would run a prospective evaluation of clinical decision-support tools across fourteen safety-net health centres, measuring differential recommendation quality by patient language, insurance status and race, and publishing both the instrument and the anonymised dataset. The work requires site coordinators at each location and an independent statistical team.',
      amount: 600000, months: 24,
      attachments: ['Proposal or project plan', 'Project budget', 'Organisation budget', 'IRS determination letter', 'Most recent audited accounts'],
      round: 'received', submitted: -4, moved: -4,
      acknowledged: true,
    },
    {
      // Small organisation, very large ask relative to itself.
      org_name: 'Rondo Neighborhood Trust', type: 'public_charity', ein: '41-7738402',
      country: 'US', state: 'MN', city: 'Saint Paul',
      annual_budget: 240000,
      contact: ['Jerome Baptiste', 'jbaptiste@example.org', 'Director'],
      program_area: 'Local Communities',
      title: 'Rondo community technology centre',
      summary: 'The Rondo Neighborhood Trust would open a community technology centre offering device access, help with online benefits and housing applications, and evening classes for older residents. The grant would cover the fit-out of a donated storefront, two staff, and the first eighteen months of operating costs.',
      amount: 160000, months: 18,
      attachments: ['Proposal or project plan', 'Project budget', 'IRS determination letter'],
      round: 'received', submitted: -8, moved: -8,
      acknowledged: true,
    },
    {
      // Answered and closed, with the reason on the record.
      org_name: 'Pinecrest Robotics Boosters', type: 'public_charity', ein: '82-2204781',
      country: 'US', state: 'AZ', city: 'Mesa',
      annual_budget: 95000,
      contact: ['Hollis Ward', 'hward@example.org', 'Treasurer'],
      program_area: 'AI Literacy & Education',
      title: 'Competition travel for the high school robotics team',
      summary: 'Funding for travel, lodging and entry fees so our high school robotics team can attend three regional competitions and the national championship.',
      amount: 28000, months: 9,
      attachments: ['Project budget'],
      round: 'declined', submitted: -47, moved: -31,
      acknowledged: true,
      declineReason: 'We fund programmes that build AI and technology literacy at scale rather than the costs of individual school teams, and we are not able to support travel and competition fees.',
      declineSent: true,
    },
    {
      /* The one the rules engine exists for. The decision was made five weeks
         ago and recorded; the letter was written and never approved, so the
         applicant has heard nothing at all since the acknowledgement. Nothing
         on the inbound screen is red about it — the round says declined, the
         work looks finished — and the only thing that catches it is a rule
         that asks whether the person on the other end was actually told. */
      org_name: 'Fernwood Reentry Project', type: 'public_charity', ein: '45-5512097',
      country: 'US', state: 'OH', city: 'Dayton',
      annual_budget: 410000,
      contact: ['Alvin Brooks', 'abrooks@example.org', 'Director'],
      program_area: 'Economic Resilience',
      title: 'Digital skills and job placement for people leaving incarceration',
      summary: 'A twelve-week programme pairing digital skills training with placement support for people leaving incarceration in Montgomery County, run with the county reentry office.',
      amount: 120000, months: 12,
      attachments: ['Proposal', 'Project budget', 'Letter of support'],
      round: 'declined', submitted: -52, moved: -36,
      acknowledged: true,
      declineReason: 'A strong proposal that sits close to our Economic Resilience priorities, but the FY2026 allocation is committed and we are not opening a new place-based commitment this year.',
      declineSent: false,
    },
  ];

  const ACTOR = 'Jordan Reyes';
  let seq = 0;
  for (const a of APPS) {
    seq += 1;
    const ref = `APP-2026-${String(seq).padStart(4, '0')}`;
    const r = insert('applications', {
      ref, submitted_at: ts(a.submitted), fiscal_year: 2026,
      org_name: a.org_name, stated_org_type: a.type, stated_ein: a.ein ?? null,
      fiscal_sponsor_name: a.fiscal_sponsor_name ?? null,
      country: a.country ?? 'US', state: a.state ?? null, city: a.city ?? null,
      website: a.website ?? null, annual_budget: a.annual_budget || null,
      contact_name: a.contact[0], contact_email: a.contact[1], contact_role: a.contact[2] ?? null,
      program_area: a.program_area ?? null, project_title: a.title, summary: a.summary,
      amount_requested: a.amount, currency: 'USD', period_months: a.months ?? null,
      population_served: a.population ?? null,
      attachments: JSON.stringify(a.attachments ?? []),
      prior_grantee: a.prior ? 1 : 0, heard_via: a.heard ?? null,
      round: a.round, round_changed_at: ts(a.moved), assigned_to: a.assigned ?? null,
      decline_reason: a.declineReason ?? null, internal_note: a.note ?? null,
      created_at: ts(a.submitted), updated_at: ts(a.moved),
    });
    const id = Number(r.lastInsertRowid);
    const app = one('SELECT * FROM applications WHERE id = ?', id);
    const score = scoreApplication(app);

    const ev = (n, kind, summary, extra = {}) => insert('application_events', {
      application_id: id, at: ts(n), actor: extra.actor ?? ACTOR, kind,
      from_round: extra.from ?? null, to_round: extra.to ?? null,
      summary, detail: extra.detail ?? null,
    });
    ev(a.submitted, 'submitted', `Application received — ${a.title}`, { actor: a.contact[0], to: 'received' });

    const draft = (kind, status, when, opts = {}) => {
      const d = draftFor(app, kind, { actor: ACTOR, score, extra: opts.extra ?? {} });
      insert('outreach_drafts', {
        application_id: id, kind: d.kind, to_name: app.contact_name, to_email: app.contact_email,
        subject: d.subject, body: d.body, reason: d.reason, status,
        drafted_at: ts(when), drafted_by: opts.by ?? 'Intake',
        decided_at: status === 'draft' ? null : ts(when + 1),
        decided_by: status === 'draft' ? null : ACTOR,
        decided_note: null,
      });
      if (status === 'approved') {
        insert('communications', {
          grant_id: null, org_id: null, direction: 'outbound', channel: 'email',
          subject: d.subject, body: `${d.body}\n\n[Simulated send — this demonstration does not deliver mail.]`,
          occurred_at: ts(when + 1), logged_by: ACTOR,
        });
        ev(when + 1, 'outreach', `Sent: ${d.subject}`, { detail: 'Approved as drafted.' });
      }
    };

    if (a.acknowledged) draft('acknowledgement', 'approved', a.submitted);

    if (a.round !== 'received' && a.round !== 'declined') {
      ev(a.moved, 'round', `Received → ${a.round[0].toUpperCase()}${a.round.slice(1)}`, { from: 'received', to: a.round });
    }

    /* Left deliberately unapproved: the drafts a person still has to read. */
    if (a.requestedInfo) draft('request_info', 'draft', a.moved);
    if (a.round === 'shortlist') draft('advanced', 'draft', a.moved, { extra: { to: 'shortlist' } });
    if (a.round === 'declined') {
      ev(a.moved, 'round', 'Screening → Declined', { from: 'screening', to: 'declined', detail: a.declineReason });
      draft('declined', a.declineSent ? 'approved' : 'draft', a.moved, { extra: { reason: a.declineReason } });
    }
    if (a.note) ev(a.moved, 'note', a.note);
  }
}


/* Employee giving.

   The gifts here are chosen so that every refusal in the policy is visible to
   someone reading the screen: a gala ticket where only part is a gift, a
   contribution into a donor-advised fund that has not reached a charity yet,
   a crowdfunding page for a colleague's neighbour, a gift with no receipt, a
   political donation made in good faith. Each one was given by someone who
   meant well, which is exactly why the refusal has to explain itself. */
function seedGiving() {
  insert('giving_policy', {
    id: 1, fiscal_year: 2026, match_ratio: 1.0, annual_cap_usd: 25000,
    minimum_gift_usd: 25, volunteer_rate_usd: 30, volunteer_hours_cap: 40,
    updated_at: now(),
  });

  const EMAIL = {
    'Jordan Reyes': 'jordan.reyes@example.com',
    'Priya Raman': 'priya.raman@example.com',
    'Dana Okonkwo': 'dana.okonkwo@example.com',
    'Marcus Feld': 'marcus.feld@example.com',
    'Elena Vasquez': 'elena.vasquez@example.com',
    'Tomas Lindqvist': 'tomas.lindqvist@example.com',
    'Aisha Bello': 'aisha.bello@example.com',
  };

  const GIFTS = [
    // --- Jordan's own year, which is what "My giving" opens on ------------
    ['Jordan Reyes', 'one_off', 'Tenderloin Neighbourhood Table', 'public_charity', 1200, null, -210, 'RCPT-TNT-8821', 0, null, 'approved', 1200, 'Dollar for dollar. No adjustments.'],
    ['Jordan Reyes', 'volunteer_hours', 'Tenderloin Neighbourhood Table', 'public_charity', 0, 16, -140, null, 0, null, 'approved', 480, '16 hours at $30 an hour'],
    ['Jordan Reyes', 'one_off', 'Rio Grande Adult Learning Network', 'public_charity', 500, null, -64, 'RCPT-RG-2210', 0, null, 'approved', 500, 'Dollar for dollar. No adjustments.'],
    // the gala: a real gift with a dinner inside it
    ['Jordan Reyes', 'one_off', 'Harbor Light Community Clinics', 'public_charity', 750, null, -31, 'RCPT-HL-4417', 180, 'Dinner and a seat at the autumn benefit', 'pending', 0, null,
      'Benefit gala — two seats at the autumn dinner.'],
    // --- the cases the policy has to catch --------------------------------
    ['Aisha Bello', 'one_off', 'Bay Commons Charitable Trust', 'daf', 2500, null, -18, 'RCPT-BC-0099', 0, null, 'pending', 0, null,
      'Contribution into my donor-advised fund; I will recommend grants from it next quarter.'],
    ['Marcus Feld', 'one_off', 'Hollow Creek Teachers Collaborative', 'public_charity', 3000, null, -12, null, 0, null, 'pending', 0, null,
      'Gave by card at the school fundraiser; the receipt has not come through yet.'],
    ['Elena Vasquez', 'one_off', 'Committee for Responsible Technology Policy', 'political', 1000, null, -26, 'RCPT-CRTP-77', 0, null, 'pending', 0, null,
      'Advocacy group working on automated decision-making in state law.'],
    ['Dana Okonkwo', 'one_off', 'GoFundMe — medical costs for a neighbour', 'individual', 400, null, -9, null, 0, null, 'pending', 0, null,
      'A neighbour of a colleague; the page is in her own name.'],
    ['Tomas Lindqvist', 'one_off', 'Northgate Youth Robotics', 'public_charity', 20, null, -40, 'RCPT-NYR-301', 0, null, 'pending', 0, null,
      'Small gift at the regional championship.'],
    ['Priya Raman', 'one_off', 'Open Ledger Policy Project', 'public_charity', 15000, null, -120, 'RCPT-OL-5512', 0, null, 'approved', 15000, 'Dollar for dollar. No adjustments.'],
    ['Priya Raman', 'one_off', 'Fulton Street Workforce Alliance', 'public_charity', 12000, null, -44, 'RCPT-FS-7781', 0, null, 'pending', 0, null,
      'Year-end gift.'],
    ['Aisha Bello', 'volunteer_hours', 'Alderpoint Civic Media', 'public_charity', 0, 22, -75, null, 0, null, 'approved', 660, '22 hours at $30 an hour'],
    ['Marcus Feld', 'volunteer_hours', 'Cedar Street Food Bank', 'public_charity', 0, 48, -30, null, 0, null, 'pending', 0, null,
      'Weekly shifts since the spring.'],
    ['Elena Vasquez', 'one_off', 'Ubuntu Digital Futures Trust', 'foreign_charity', 900, null, -55, 'RCPT-UDF-220', 0, null, 'approved', 900, 'Dollar for dollar. Charity outside the US'],
    ['Dana Okonkwo', 'one_off', 'St Columba’s Parish', 'religious_sectarian', 600, null, -88, 'RCPT-SC-11', 0, null, 'pending', 0, null,
      'Annual gift to my parish.'],
    /* The hardest one on the queue, and the reason the rules engine reads the
       diligence table from here. Everything about this gift is in order — a
       real receipt, a real charity, a thoughtful note — and the company still
       cannot match it, because our own Pub. 78 check on this organisation came
       back failed. The employee did nothing wrong, and the refusal has to say
       so. */
    ['Priya Raman', 'one_off', 'Ridgeline Mutual Aid Collective', 'public_charity', 450, null, -26, 'RCPT-RMA-0042', 0, null, 'pending', 0, null,
      'They ran the cooling centre on my street through the August heat.'],
  ];

  let n = 0;
  for (const [name, kind, org, orgKind, amount, hours, when, receipt, benefit, benefitNote, status, matched, matchNote, note] of GIFTS) {
    n += 1;
    const known = one('SELECT id FROM organizations WHERE legal_name = ?', org);
    insert('employee_gifts', {
      ref: `EG-2026-${String(n).padStart(4, '0')}`,
      staff_name: name, staff_email: EMAIL[name], fiscal_year: 2026,
      kind, org_id: known?.id ?? null, org_name: org, org_ein: null, org_kind: orgKind,
      amount_usd: amount, hours: hours ?? null,
      benefit_received: benefit ?? 0, benefit_note: benefitNote ?? null,
      occurred_at: d(when), receipt_ref: receipt ?? null, note: note ?? null,
      match_requested: 1, match_status: status,
      match_amount_usd: matched ?? 0,
      match_decided_at: status === 'approved' ? ts(when + 3) : null,
      match_decided_by: status === 'approved' ? 'Jordan Reyes' : null,
      match_note: matchNote ?? null,
      created_at: ts(when), updated_at: ts(when),
    });
  }

  insert('payroll_pledges', {
    staff_name: 'Jordan Reyes', staff_email: EMAIL['Jordan Reyes'],
    org_id: one('SELECT id FROM organizations WHERE legal_name = ?', 'Rio Grande Adult Learning Network')?.id ?? null,
    org_name: 'Rio Grande Adult Learning Network',
    per_period_usd: 75, periods_per_yr: 24, started_at: '2026-02-01', ended_at: null, created_at: ts(-320),
  });
  insert('payroll_pledges', {
    staff_name: 'Aisha Bello', staff_email: EMAIL['Aisha Bello'],
    org_id: null, org_name: 'Cedar Street Food Bank',
    per_period_usd: 40, periods_per_yr: 24, started_at: '2026-06-01', ended_at: null, created_at: ts(-200),
  });
}

/* A few runs already on the board, so the page opens on work in progress
   rather than an empty state. Each one is driven by the real runner against
   the real portfolio — nothing here is a mock-up of a task. */
function seedAgentRuns() {
  const drain = (max = 60) => { for (let i = 0; i < max; i += 1) if (!tickOnce()) break; };
  const make = (o) => createTask({ createdBy: 'Jordan Reyes', ...o });
  const suggestions = (key) => {
    try { return (PLAYBOOKS[key]?.suggest?.() ?? []).map((x) => x.id); } catch { return []; }
  };

  // 1. Finished last week: reports chased, most sent, one declined because the
  //    grantee had already been called.
  const chase = make({
    agentKey: 'report-chaser',
    title: 'Chase reports due before year end',
    instruction: 'Keep it warm — these are small teams in their busiest month.',
    scopeIds: suggestions('report-chaser'),
    autonomy: 'approve',
    notify: { slack: true, email: true, sms: false, on: 'needs_input,finished', slackChannel: '#grants-ops', emailTo: 'jordan.reyes@example.com' },
  });
  drain();
  const chaseProposals = all("SELECT id FROM agent_task_events WHERE task_id = ? AND kind = 'proposal' AND status = 'pending' ORDER BY seq", chase.id);
  chaseProposals.forEach((p, i) => {
    decideProposal(p.id, i === chaseProposals.length - 1 && chaseProposals.length > 1
      ? { approve: false, actor: 'Jordan Reyes', note: 'Already spoke to them on the phone this morning.' }
      : { approve: true, actor: 'Jordan Reyes' });
  });

  // 2. Ran itself overnight: internal tasks only, so no approval was needed.
  make({
    agentKey: 'reconciler',
    title: 'Open reconciliation queries with Finance',
    scopeIds: suggestions('reconciler'),
    autonomy: 'auto',
    notify: { slack: true, email: false, sms: false, on: 'finished', slackChannel: '#grants-ops' },
  });
  drain();

  // 3. Waiting on a person: diligence refreshes are a compliance record, so
  //    they are never applied without someone attesting to the result.
  make({
    agentKey: 'diligence-refresh',
    title: 'Refresh diligence before the January payment run',
    instruction: 'Rio Grande first — there is money against it on 9 January.',
    scopeIds: suggestions('diligence-refresh'),
    autonomy: 'approve',
    notify: { slack: true, email: true, sms: true, on: 'needs_input,needs_review,finished', slackChannel: '#grants-ops', emailTo: 'jordan.reyes@example.com', smsTo: '+1 415 555 0168' },
  });
  drain();

  // 4. Also waiting: dates that would land on a closed bank.
  make({
    agentKey: 'payment-dates',
    title: 'Check the January run against the Fed calendar',
    scopeIds: suggestions('payment-dates'),
    autonomy: 'approve',
    notify: { slack: true, email: false, sms: true, on: 'needs_input,needs_review', slackChannel: '#grants-ops', smsTo: '+1 415 555 0168' },
  });
  drain();

  // 5. Standing: every Monday, before the week's payments are prepared.
  make({
    agentKey: 'diligence-refresh',
    title: 'Monday diligence sweep',
    instruction: 'Whatever has gone stale since last week.',
    scopeIds: suggestions('diligence-refresh'),
    autonomy: 'approve',
    schedule: 'weekly',
    notify: { slack: true, email: false, sms: false, on: 'needs_review', slackChannel: '#grants-ops' },
  });
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop());
if (isMain || process.argv.includes('--force')) {
  console.log('Seeded:', seed());
}

export { seed };
