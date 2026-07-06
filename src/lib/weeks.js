/* Week + date utilities for the Business Tracker — the SINGLE source of truth
 * for how 2026 dates map to week numbers, shared by the sales grid, the weekly
 * expense grid, the monthly rollups and the dashboard. Mirror of the workbook:
 *
 *   Weeks run Sunday–Saturday. 2026 week 1 is the PARTIAL Jan 1–3 (Thu–Sat).
 *   Week 2 starts Sunday Jan 4. Weeks 2..53 are full Sun–Sat weeks; week 53 is
 *   Dec 27 2026 – Jan 2 2027.
 *
 * All date math is done in UTC so it never shifts under a local timezone.
 * Dates are passed around as 'YYYY-MM-DD' strings (matching Postgres `date`).
 */

export const TRACK_YEAR = 2026;
export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const WEEKDAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const pad2 = (n) => String(n).padStart(2, '0');

/* 'YYYY-MM-DD' -> Date at UTC midnight (parse-safe, no TZ drift). */
export function fromISO(iso) {
  const [y, m, d] = String(iso).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}
/* Date -> 'YYYY-MM-DD' in UTC. */
export function toISO(date) {
  return date.getUTCFullYear() + '-' + pad2(date.getUTCMonth() + 1) + '-' + pad2(date.getUTCDate());
}
export function addDaysISO(iso, days) {
  const d = fromISO(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return toISO(d);
}
/* 0=Sun … 6=Sat for a given ISO date. */
export function dowForISO(iso) {
  return fromISO(iso).getUTCDay();
}

/* Day of the 2026 year, Jan 1 = 1. Returns null for a non-2026 date. */
function dayOfYear2026(iso) {
  const d = fromISO(iso);
  if (d.getUTCFullYear() !== TRACK_YEAR) return null;
  const start = Date.UTC(TRACK_YEAR, 0, 1);
  return Math.floor((d.getTime() - start) / 86400000) + 1;
}

/* 2026 date -> week number 1..53 (or null if the date isn't in 2026). */
export function weekNumberForDate(iso) {
  const doy = dayOfYear2026(iso);
  if (doy == null) return null;
  if (doy <= 3) return 1;                       // Jan 1–3 partial week
  return 2 + Math.floor((doy - 4) / 7);         // weeks start Sun Jan 4
}

/* Week number -> the ISO date its Sunday falls on. Week 1 is the special
 * 2026-01-01 (a Thursday); weeks 2..53 start on a real Sunday. */
export function weekStartISO(weekNum) {
  if (weekNum <= 1) return TRACK_YEAR + '-01-01';
  const d = new Date(Date.UTC(TRACK_YEAR, 0, 4)); // week 2 Sunday
  d.setUTCDate(d.getUTCDate() + (weekNum - 2) * 7);
  return toISO(d);
}

/* Inverse: the Sunday (or 2026-01-01) stored on a row -> its week number. */
export function weekNumberForWeekStart(iso) {
  return weekNumberForDate(iso);
}

export const MAX_WEEK = 53;
export const ALL_WEEKS = Array.from({ length: MAX_WEEK }, (_, i) => i + 1);

/* The 7 weekday slots (Sun..Sat) of a week, each carrying its real date — or
 * null for the days that fall outside 2026 (week 1's Sun–Wed). Used by the
 * sales grid so week 1 correctly shows only Thu/Fri/Sat as enterable. */
export function weekSlots(weekNum) {
  const startDow = weekNum === 1 ? 4 : 0; // week 1 starts Thursday
  const start = weekStartISO(weekNum);
  return WEEKDAYS.map((_, dow) => {
    if (dow < startDow) return { dow, date: null };
    return { dow, date: addDaysISO(start, dow - startDow) };
  });
}

/* Just the real dates in a week (1 or 7 of them). */
export function weekDates(weekNum) {
  return weekSlots(weekNum).filter((s) => s.date).map((s) => s.date);
}

/* "Week 27 · Jun 28 – Jul 4" */
export function weekLabel(weekNum) {
  const dates = weekDates(weekNum);
  const a = fromISO(dates[0]);
  const b = fromISO(dates[dates.length - 1]);
  const left = MONTHS_SHORT[a.getUTCMonth()] + ' ' + a.getUTCDate();
  const right = (b.getUTCMonth() === a.getUTCMonth() ? '' : MONTHS_SHORT[b.getUTCMonth()] + ' ') + b.getUTCDate();
  return 'Week ' + weekNum + ' · ' + left + ' – ' + right;
}

/* ---- months ---- */
export function monthKeyForISO(iso) {
  const d = fromISO(iso);
  return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-01';
}
/* The 12 month keys of 2026, first-of-month ISO strings. */
export const MONTHS_2026 = Array.from({ length: 12 }, (_, i) => TRACK_YEAR + '-' + pad2(i + 1) + '-01');
export function formatMonthLong(monthKey) {
  const d = fromISO(monthKey);
  return MONTHS_LONG[d.getUTCMonth()] + ' ' + d.getUTCFullYear();
}
export function formatMonthShort(monthKey) {
  const d = fromISO(monthKey);
  return MONTHS_SHORT[d.getUTCMonth()] + ' ' + String(d.getUTCFullYear()).slice(2);
}

/* ---- "today" helpers (runtime) ---- */
export function todayISO() {
  const n = new Date();
  return n.getFullYear() + '-' + pad2(n.getMonth() + 1) + '-' + pad2(n.getDate());
}
/* Current week number, clamped into the 2026 range so out-of-year "today"
 * still lands on a usable week (1 before the year, 53 after). */
export function currentWeekNumber() {
  const iso = todayISO();
  const y = fromISO(iso).getUTCFullYear();
  if (y < TRACK_YEAR) return 1;
  if (y > TRACK_YEAR) return MAX_WEEK;
  return weekNumberForDate(iso) || 1;
}
export function currentMonthKey() {
  const iso = todayISO();
  const y = fromISO(iso).getUTCFullYear();
  if (y !== TRACK_YEAR) return TRACK_YEAR + '-01-01';
  return monthKeyForISO(iso);
}

/* ---- shift hours ----
 * 'HH:MM[:SS]' -> decimal hours from midnight, or null. */
export function timeToHours(t) {
  if (!t) return null;
  const [h, m] = String(t).split(':').map(Number);
  if (Number.isNaN(h)) return null;
  return h + (m || 0) / 60;
}
/* Hours worked for a shift. A shift whose end is at or before its start is
 * treated as crossing midnight (e.g. 16:00–02:00 = 10h; 12:00–00:00 = 12h). */
export function shiftHours(start, end) {
  const s = timeToHours(start);
  const e = timeToHours(end);
  if (s == null || e == null) return 0;
  const raw = e <= s ? 24 - s + e : e - s;
  return Math.round(raw * 100) / 100;
}
/* "9:00 AM" style label for a stored 'HH:MM:SS'. */
export function formatTime(t) {
  const h = timeToHours(t);
  if (h == null) return '';
  const [hh, mm] = String(t).split(':').map(Number);
  const ampm = hh >= 12 && hh < 24 ? 'PM' : 'AM';
  let h12 = hh % 12;
  if (h12 === 0) h12 = 12;
  return h12 + ':' + pad2(mm || 0) + ' ' + ampm;
}
