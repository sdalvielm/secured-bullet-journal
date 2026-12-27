// Local-calendar date helpers. Dates are stored as 'YYYY-MM-DD' strings in the user's local
// calendar (no time zone conversions), which sort correctly as strings.

const pad = (n) => String(n).padStart(2, '0');

export function toDateStr(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function todayStr(now = new Date()) {
  return toDateStr(now);
}

export function parseDateStr(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s ?? '');
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  // reject overflow like 2026-02-31
  return toDateStr(d) === s ? d : null;
}

export function isValidDateStr(s) {
  return parseDateStr(s) !== null;
}

export function addDays(s, n) {
  const d = parseDateStr(s);
  d.setDate(d.getDate() + n);
  return toDateStr(d);
}

export function addMonths(year, month, n) {
  const d = new Date(year, month + n, 1);
  return { year: d.getFullYear(), month: d.getMonth() };
}

export function daysBetween(a, b) {
  return Math.round((parseDateStr(b) - parseDateStr(a)) / 86_400_000);
}

export function monthStart(s) {
  return s.slice(0, 8) + '01';
}

export function monthEnd(s) {
  const d = parseDateStr(monthStart(s));
  return toDateStr(new Date(d.getFullYear(), d.getMonth() + 1, 0));
}

/** 6x7 grid of date strings covering the month (weekStart: 0 = Sunday, 1 = Monday). */
export function monthGrid(year, month, weekStart = 1) {
  const first = new Date(year, month, 1);
  const offset = (first.getDay() - weekStart + 7) % 7;
  const start = new Date(year, month, 1 - offset);
  const cells = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    cells.push({ date: toDateStr(d), day: d.getDate(), inMonth: d.getMonth() === month });
  }
  return cells;
}

export function weekdayNames(weekStart = 1, style = 'short', locale = undefined) {
  const fmt = new Intl.DateTimeFormat(locale, { weekday: style });
  // 2023-01-01 was a Sunday
  return Array.from({ length: 7 }, (_, i) => fmt.format(new Date(2023, 0, 1 + ((i + weekStart) % 7))));
}

export function monthLabel(year, month, locale = undefined) {
  return new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(new Date(year, month, 1));
}

/** Human label: "Today", "Tomorrow", "Yesterday", "Fri 2 Jan", "2 Jan 2027". */
export function formatDue(s, today = todayStr(), locale = undefined) {
  const d = parseDateStr(s);
  if (!d) return '';
  const diff = daysBetween(today, s);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  const sameYear = s.slice(0, 4) === today.slice(0, 4);
  const opts =
    Math.abs(diff) < 7
      ? { weekday: 'short', day: 'numeric', month: 'short' }
      : sameYear
        ? { day: 'numeric', month: 'short' }
        : { day: 'numeric', month: 'short', year: 'numeric' };
  return new Intl.DateTimeFormat(locale, opts).format(d);
}

export function formatLongDate(s, locale = undefined) {
  const d = parseDateStr(s);
  if (!d) return '';
  return new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(d);
}
