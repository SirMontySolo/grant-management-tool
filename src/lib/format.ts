export const usd = (n: number | null | undefined, opts: Intl.NumberFormatOptions = {}) =>
  n == null
    ? '—'
    : n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0, ...opts });

/** Compact money for stat tiles and axis ticks: $1.2M, $840k. */
export const usdShort = (n: number | null | undefined) => {
  if (n == null) return '—';
  const a = Math.abs(n);
  const sign = n < 0 ? '−' : '';
  if (a >= 1e9) return `${sign}$${(a / 1e9).toFixed(a >= 1e10 ? 0 : 1)}B`;
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(a >= 1e7 ? 1 : 2)}M`;
  if (a >= 1e3) return `${sign}$${Math.round(a / 1e3)}k`;
  return `${sign}$${Math.round(a)}`;
};

export const money = (n: number | null | undefined, currency = 'USD') =>
  n == null ? '—' : n.toLocaleString('en-US', { style: 'currency', currency, maximumFractionDigits: 0 });

export const num = (n: number | null | undefined) => (n == null ? '—' : n.toLocaleString('en-US'));
export const pct = (n: number | null | undefined, digits = 0) =>
  n == null ? '—' : `${(n * 100).toFixed(digits)}%`;

const UTC = { timeZone: 'UTC' as const };

export const date = (s?: string | null) =>
  s
    ? new Date(`${s.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        ...UTC,
      })
    : '—';

export const dateShort = (s?: string | null) =>
  s
    ? new Date(`${s.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...UTC })
    : '—';

export const monthLabel = (s: string) =>
  new Date(`${s}-01T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', ...UTC });

export const dateTime = (s?: string | null) =>
  s
    ? new Date(s).toLocaleString('en-US', {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        ...UTC,
      })
    : '—';

/* Words that are acronyms in this domain and must not be title-cased.
   Without this, `ach` renders as "Ach" and `daf` as "Daf" on a payment run a
   finance team reads — small, but it is the kind of thing that makes a tool
   look like it does not know the subject. */
const ACRONYMS = new Set([
  'ach', 'daf', 'ein', 'er', 'ed', 'irs', 'ofac', 'sdn', 'bmf', 'coi', 'usd',
  'gl', 'fy', 'us', 'uk', 'eu', 'ngo', 'w9', 'w8', 'pto', 'moe', 'id', 'dba',
]);

const word = (w: string) =>
  ACRONYMS.has(w.toLowerCase()) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1);

export const titleCase = (s?: string | null) =>
  !s ? '—' : s.replace(/_/g, ' ').split(' ').map(word).join(' ');

export const sentence = (s?: string | null) => {
  if (!s) return '—';
  const t = s.replace(/_/g, ' ');
  return t.charAt(0).toUpperCase() + t.slice(1);
};

export const relativeDays = (days: number) => {
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  if (days === -1) return 'yesterday';
  if (days < 0) return `${Math.abs(days)} days ago`;
  return `in ${days} days`;
};

export const initials = (name?: string | null) =>
  (name || '?')
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');

/** Fiscal-year label used throughout the UI. The programme runs on a calendar year. */
export const fyLabel = (fy: number) => `FY${fy}`;

/* "GB" is a code, not a place. Grantees read these screens too, and a funder
   that writes their country as two letters looks like a database, not a
   partner. Intl has the full list, so there is nothing to maintain. */
let regionNames: Intl.DisplayNames | null = null;
try {
  regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
} catch {
  regionNames = null;
}
export const country = (code?: string | null) => {
  if (!code) return '';
  if (code === 'US') return 'United States';
  try {
    return regionNames?.of(code) ?? code;
  } catch {
    return code;
  }
};

/* City plus the country it is in, for organisations outside the US; inside the
   US a city and state is what people expect to see. */
export const place = (c?: string | null, city?: string | null, state?: string | null) =>
  (c === 'US'
    ? [city, state].filter(Boolean).join(', ')
    : [city, country(c)].filter(Boolean).join(', ')) || '—';

/** "1 grantee", not "1 grantees". The nouns this is used with are plain plurals. */
export const countOf = (n: number, noun: string) =>
  `${n} ${n === 1 && noun.endsWith('s') ? noun.slice(0, -1) : noun}`;
