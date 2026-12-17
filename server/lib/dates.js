export const DAY = 86400000;

export const iso = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
export const parse = (s) => new Date(`${iso(s)}T00:00:00Z`);
export const todayISO = () => (process.env.GMS_TODAY ? iso(process.env.GMS_TODAY) : iso(new Date()));

export const addDays = (s, n) => iso(new Date(parse(s).getTime() + n * DAY));
/** Whole days from a to b (positive when b is later). */
export const daysBetween = (a, b) => Math.round((parse(b) - parse(a)) / DAY);
/** Days until `d` from today; negative means overdue. */
export const daysUntil = (d) => daysBetween(todayISO(), d);

export const isWeekend = (s) => [0, 6].includes(parse(s).getUTCDay());

const nthWeekday = (y, month, weekday, n) => {
  const first = new Date(Date.UTC(y, month, 1));
  const shift = (weekday - first.getUTCDay() + 7) % 7;
  return new Date(Date.UTC(y, month, 1 + shift + (n - 1) * 7));
};
const lastWeekday = (y, month, weekday) => {
  const last = new Date(Date.UTC(y, month + 1, 0));
  const shift = (last.getUTCDay() - weekday + 7) % 7;
  return new Date(Date.UTC(y, month + 1, 0 - shift));
};

/**
 * US Federal Reserve bank holidays for a year, including the Sunday->Monday
 * observance rule. The Fed does not shift Saturday holidays to Friday, so a
 * Saturday-dated holiday leaves the preceding Friday a normal banking day.
 */
export function bankHolidays(year) {
  const fixed = [
    [0, 1, "New Year's Day"],
    [5, 19, 'Juneteenth'],
    [6, 4, 'Independence Day'],
    [10, 11, 'Veterans Day'],
    [11, 25, 'Christmas Day'],
  ];
  const out = new Map();
  for (const [m, d, name] of fixed) {
    let dt = new Date(Date.UTC(year, m, d));
    if (dt.getUTCDay() === 0) dt = new Date(dt.getTime() + DAY); // observed Monday
    out.set(iso(dt), name);
  }
  out.set(iso(nthWeekday(year, 0, 1, 3)), 'Martin Luther King Jr. Day');
  out.set(iso(nthWeekday(year, 1, 1, 3)), "Washington's Birthday");
  out.set(iso(lastWeekday(year, 4, 1)), 'Memorial Day');
  out.set(iso(nthWeekday(year, 8, 1, 1)), 'Labor Day');
  out.set(iso(nthWeekday(year, 9, 1, 2)), 'Columbus Day');
  out.set(iso(nthWeekday(year, 10, 4, 4)), 'Thanksgiving Day');
  return out;
}

/** Returns the holiday name if the date is a US bank holiday, else null. */
export function holidayName(s) {
  const d = iso(s);
  return bankHolidays(parse(d).getUTCFullYear()).get(d) ?? null;
}

export const isBankingDay = (s) => !isWeekend(s) && !holidayName(s);

/** Next day on which a US bank wire or ACH would actually settle. */
export function nextBankingDay(s) {
  let d = iso(s);
  while (!isBankingDay(d)) d = addDays(d, 1);
  return d;
}

export const fmtDate = (s) =>
  s ? parse(s).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '—';
