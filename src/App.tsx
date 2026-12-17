import { useEffect, useMemo, useRef, useState } from 'react';
import { NavLink, Route, Routes, useNavigate } from 'react-router-dom';
import { useQuery } from './lib/api';
import { country, initials, usdShort } from './lib/format';
import type { Bootstrap, Finding, Grant, Organization } from './lib/types';
import {
  IconAgent, IconBudget, IconDashboard, IconDoc, IconGlobe, IconGrants, IconLibrary,
  IconMail, IconMoney, IconMoon, IconOrg, IconReport, IconSearch, IconShield, IconSun,
  IconUsers,
} from './components/icons';

import Dashboard from './pages/Dashboard';
import GrantsPage from './pages/Grants';
import GrantDetail from './pages/GrantDetail';
import Grantees from './pages/Grantees';
import GranteeDetail from './pages/GranteeDetail';
import Payments from './pages/Payments';
import Reporting from './pages/Reporting';
import Budget from './pages/Budget';
import Compliance from './pages/Compliance';
import PublicBenefit from './pages/PublicBenefit';
import Library from './pages/Library';
import Tasks from './pages/Tasks';
import Fund from './pages/Fund';
import Apply from './pages/Apply';
import Inbound from './pages/Inbound';
import Giving from './pages/Giving';

/* ------------------------------------------------------------------ search */

function GlobalSearch() {
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  const { data: grants } = useQuery<Grant[]>('/grants');
  const { data: orgs } = useQuery<Organization[]>('/organizations');

  const results = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (t.length < 2) return [];
    const out: { to: string; title: string; sub: string }[] = [];
    for (const g of grants ?? []) {
      if (
        g.grant_number.toLowerCase().includes(t) ||
        g.title.toLowerCase().includes(t) ||
        (g.org_name ?? '').toLowerCase().includes(t)
      ) {
        out.push({ to: `/grants/${g.id}`, title: `${g.grant_number} · ${g.title}`, sub: `${g.org_name} — ${usdShort(g.usd_amount)} · ${g.stage}` });
      }
    }
    for (const o of orgs ?? []) {
      if (o.legal_name.toLowerCase().includes(t) || (o.ein ?? '').includes(t)) {
        out.push({ to: `/grantees/${o.id}`, title: o.legal_name, sub: `${o.ein ? `EIN ${o.ein}` : country(o.country)} · ${o.grant_count ?? 0} grants` });
      }
    }
    return out.slice(0, 9);
  }, [q, grants, orgs]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        input.current?.focus();
        setOpen(true);
      }
    };
    const onClick = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onClick);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onClick);
    };
  }, []);

  const go = (to: string) => {
    nav(to);
    setQ('');
    setOpen(false);
    input.current?.blur();
  };

  return (
    <div className="search" ref={box}>
      <IconSearch size={15} />
      <input
        ref={input}
        value={q}
        placeholder="Search grants, grantees, EIN…   ⌘K"
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
          setCursor(0);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setCursor((c) => Math.min(c + 1, results.length - 1)); }
          if (e.key === 'ArrowUp') { e.preventDefault(); setCursor((c) => Math.max(c - 1, 0)); }
          if (e.key === 'Enter' && results[cursor]) go(results[cursor].to);
          if (e.key === 'Escape') { setOpen(false); input.current?.blur(); }
        }}
        aria-label="Search"
      />
      {open && results.length > 0 && (
        <div className="search-results">
          {results.map((r, i) => (
            <a
              key={r.to + i}
              className={`search-result${i === cursor ? ' cursor' : ''}`}
              onMouseEnter={() => setCursor(i)}
              onClick={(e) => { e.preventDefault(); go(r.to); }}
              href={r.to}
            >
              <div className="search-result-title">{r.title}</div>
              <div className="search-result-sub">{r.sub}</div>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------- shell */

interface NavItem {
  to: string;
  label: string;
  icon: (p: { size?: number; className?: string }) => JSX.Element;
  end?: boolean;
  key?: 'findings' | 'payments' | 'reports' | 'tasks' | 'inbound' | 'giving';
}

const NAV: { label: string; items: NavItem[] }[] = [
  {
    label: 'Work',
    items: [
      { to: '/', label: 'Today', icon: IconDashboard, end: true },
      { to: '/compliance', label: 'Needs attention', icon: IconShield, key: 'findings' },
      { to: '/payments', label: 'Payments', icon: IconMoney, key: 'payments' },
      { to: '/reporting', label: 'Reporting', icon: IconReport, key: 'reports' },
      { to: '/inbound', label: 'Inbound', icon: IconMail, key: 'inbound' },
      { to: '/tasks', label: 'Agent tasks', icon: IconAgent, key: 'tasks' },
    ],
  },
  {
    label: 'Portfolio',
    items: [
      { to: '/grants', label: 'Grants', icon: IconGrants },
      { to: '/grantees', label: 'Grantees', icon: IconOrg },
      { to: '/budget', label: 'Budget', icon: IconBudget },
      { to: '/giving', label: 'Employee giving', icon: IconUsers, key: 'giving' },
    ],
  },
  {
    label: 'Reporting out',
    items: [
      { to: '/public-benefit', label: 'Public benefit', icon: IconGlobe },
      { to: '/library', label: 'Library', icon: IconLibrary },
    ],
  },
];

function InternalShell() {
  const { data: boot } = useQuery<Bootstrap>('/bootstrap');
  const { data: compliance } = useQuery<{ counts: { blocker: number; warning: number } }>('/compliance');
  const { data: run } = useQuery<{ totals: { count: number } }>('/payment-run');
  const { data: overdue } = useQuery<unknown[]>('/deliverables?overdue=true');
  const { data: agentTasks } = useQuery<{ totals: { needs_you: number } }>('/agent-tasks');
  const { data: inbound } = useQuery<{ totals: { stale: number; pendingDrafts: number } }>('/applications?round=open');
  const { data: giving } = useQuery<{ totals: { waiting: number } }>('/giving/programme');

  const [theme, setTheme] = useState(document.documentElement.dataset.theme ?? 'light');
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('gms-theme', theme);
  }, [theme]);

  const counts: Record<string, { n: number; tone?: string }> = {
    findings: { n: compliance?.counts.blocker ?? 0, tone: 'crit' },
    payments: { n: run?.totals.count ?? 0 },
    reports: { n: overdue?.length ?? 0, tone: (overdue?.length ?? 0) > 0 ? 'warn' : undefined },
    tasks: { n: agentTasks?.totals.needs_you ?? 0, tone: 'crit' },
    /* The count that belongs in the sidebar is not how many applications
       there are — it is how many people are waiting on us. */
    inbound: {
      n: (inbound?.totals.stale ?? 0) + (inbound?.totals.pendingDrafts ?? 0),
      tone: (inbound?.totals.stale ?? 0) > 0 ? 'crit' : 'warn',
    },
    giving: { n: giving?.totals.waiting ?? 0, tone: 'warn' },
  };

  return (
    <div className="app">
      <nav className="sidebar" aria-label="Main">
        <div className="brand">
          <div className="brand-mark">G</div>
          <div className="brand-text">
            <div className="brand-title">Grants</div>
            <div className="brand-sub">Corporate Philanthropy</div>
          </div>
        </div>

        <div className="nav">
          {NAV.map((group) => (
            <div className="nav-group" key={group.label}>
              <div className="nav-group-label">{group.label}</div>
              {group.items.map((item) => {
                const c = item.key ? counts[item.key] : undefined;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}
                  >
                    <item.icon size={15} />
                    {item.label}
                    {c && c.n > 0 && <span className={`nav-count${c.tone ? ` ${c.tone}` : ''}`}>{c.n}</span>}
                  </NavLink>
                );
              })}
            </div>
          ))}
        </div>

        <div className="sidebar-foot">
          <div className="avatar">{initials(boot?.me?.name)}</div>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {boot?.me?.name ?? '—'}
            </div>
            <div style={{ fontSize: 10.5, color: 'var(--ink-3)' }}>Grants Manager</div>
          </div>
          <button
            className="x-btn"
            onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
            title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
          >
            {theme === 'dark' ? <IconSun size={15} /> : <IconMoon size={15} />}
          </button>
        </div>
      </nav>

      <div className="main">
        <header className="topbar">
          <GlobalSearch />
          <div className="spacer" />
          <span className="demo-banner" title="Every organisation, EIN and figure in this system is invented for demonstration.">
            <IconDoc size={12} />
            Synthetic demo data
          </span>
        </header>

        <main className="content">
          <div className="content-inner">
            <Routes>
              <Route path="/" element={<Dashboard />} />
              <Route path="/grants" element={<GrantsPage />} />
              <Route path="/grants/:id" element={<GrantDetail />} />
              <Route path="/grantees" element={<Grantees />} />
              <Route path="/grantees/:id" element={<GranteeDetail />} />
              <Route path="/payments" element={<Payments />} />
              <Route path="/reporting" element={<Reporting />} />
              <Route path="/budget" element={<Budget />} />
              <Route path="/compliance" element={<Compliance />} />
              <Route path="/public-benefit" element={<PublicBenefit />} />
              <Route path="/library" element={<Library />} />
              <Route path="/inbound" element={<Inbound />} />
              <Route path="/giving" element={<Giving />} />
              <Route path="/tasks" element={<Tasks />} />
            </Routes>
          </div>
        </main>
      </div>
    </div>
  );
}

/* The public page is not the internal tool with the sidebar hidden — it is a
   different site that happens to be served from the same bundle. Routing it
   above the shell means none of the shell's queries (findings, payment run,
   overdue reports, agent tasks) are ever issued for a visitor who should not
   see those numbers at all. */
export default function App() {
  return (
    <Routes>
      <Route path="/fund" element={<Fund />} />
      <Route path="/apply" element={<Apply />} />
      <Route path="*" element={<InternalShell />} />
    </Routes>
  );
}
