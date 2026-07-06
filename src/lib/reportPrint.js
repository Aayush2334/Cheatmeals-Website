/* Printable PDF reports for the Business Tracker — zero dependencies.
 *
 * Each function builds a fully self-contained HTML document (its own styles,
 * brand header, an auto-print script), opens it in a new window and lets the
 * browser's Print dialog save it as a PDF. Everything is computed from the SAME
 * live rollups the on-screen tracker uses, so a report can never drift from what
 * the admin sees. Returns `true` on success, `false` if the pop-up was blocked
 * (the caller surfaces a toast in that case). */

import { money, pct } from './adminShared.js';
import {
  WEEKDAYS, WEEKDAYS_LONG, MAX_WEEK,
  weekLabel, formatMonthLong, formatMonthShort, formatTime, shiftHours, timeToHours,
} from './weeks.js';
import {
  EXPENSE_CATEGORIES, FIXED_COST_NAMES,
  dashboardKpis, monthlySalesRollup, monthlyExpenseRollup, inventoryVsRevenue,
  avgByWeekday, weeklyTotals, employeeWeeklyHours,
} from './businessData.js';

const DOW_ORDER = [1, 2, 3, 4, 5, 6, 0]; // Mon…Sun columns (matches the tracker)

/* ---------- tiny helpers ---------- */
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));
const growth = (g) => (g == null ? '–' : (g > 0 ? '+' : '') + g.toFixed(1) + '%');
const growthCls = (g) => (g == null ? '' : g >= 0 ? 'pos' : 'neg');
const noData = (cols, msg = 'No data recorded yet.') =>
  `<tr><td colspan="${cols}" class="off" style="text-align:center;padding:18px;">${esc(msg)}</td></tr>`;

function stamp() {
  const d = new Date();
  const day = d.toLocaleDateString('en-CA', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  const time = d.toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' });
  return day + ' · ' + time;
}

const PRINT_CSS = `
:root{--red:#FB0403;--ink:#1a1a1a;--muted:#6b6b6b;--line:#e3e3e3;--soft:#f7f7f7;}
*{box-sizing:border-box;}
html,body{margin:0;padding:0;}
body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:var(--ink);background:#ececec;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
.doc{max-width:900px;margin:0 auto;padding:30px;background:#fff;box-shadow:0 2px 18px rgba(0,0,0,.12);}
.topbar{display:flex;justify-content:flex-end;margin-bottom:18px;}
.printbtn{background:var(--red);color:#fff;border:0;border-radius:8px;padding:11px 18px;font-size:14px;font-weight:700;cursor:pointer;}
.printbtn:hover{opacity:.9;}
.rhead{display:flex;align-items:flex-end;gap:16px;border-bottom:3px solid var(--red);padding-bottom:14px;margin-bottom:24px;}
.brand{font-size:26px;font-weight:800;letter-spacing:-.02em;color:var(--red);line-height:1;}
.rhead__meta{margin-left:auto;text-align:right;}
.rtitle{font-size:20px;font-weight:800;line-height:1.1;}
.rsub{font-size:12.5px;color:var(--muted);margin-top:3px;}
h2{font-size:13px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);margin:26px 0 10px;border-bottom:1px solid var(--line);padding-bottom:6px;}
table{width:100%;border-collapse:collapse;font-size:13px;margin-bottom:6px;}
th,td{padding:7px 10px;text-align:left;border-bottom:1px solid var(--line);vertical-align:top;}
th{background:var(--soft);font-size:10.5px;text-transform:uppercase;letter-spacing:.04em;color:var(--muted);font-weight:700;}
td.num,th.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;}
tr.total td{font-weight:800;border-top:2px solid var(--ink);}
.pos{color:#0a7d33;} .neg{color:var(--red);} .off{color:var(--muted);}
.kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:6px;}
.kpi{border:1px solid var(--line);border-radius:8px;padding:9px 12px;}
.kpi b{display:block;font-size:10px;text-transform:uppercase;letter-spacing:.04em;color:var(--muted);font-weight:700;margin-bottom:2px;}
.kpi span{font-size:17px;font-weight:800;}
.rfoot{margin-top:30px;padding-top:12px;border-top:1px solid var(--line);font-size:11px;color:var(--muted);text-align:center;}
@media print{
  body{background:#fff;}
  .doc{padding:0;max-width:none;box-shadow:none;}
  .noprint{display:none !important;}
  h2{page-break-after:avoid;}
  tr{page-break-inside:avoid;}
  thead{display:table-header-group;}
}
`;

/* Open a print window with the given document. Returns false if blocked. */
function openReport({ title, subtitle, body, landscape }) {
  const win = window.open('', '_blank', 'width=980,height=1200');
  if (!win) return false;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} — Cheatmeals</title>
<style>${PRINT_CSS}@page{size:${landscape ? 'landscape' : 'portrait'};margin:14mm;}</style>
</head><body>
<div class="doc">
  <div class="topbar noprint"><button class="printbtn" onclick="window.print()">Print / Save as PDF</button></div>
  <header class="rhead">
    <div class="brand">Cheatmeals</div>
    <div class="rhead__meta"><div class="rtitle">${esc(title)}</div><div class="rsub">${esc(subtitle)}</div></div>
  </header>
  ${body}
  <footer class="rfoot">Generated ${esc(stamp())} · Cheatmeals Business Tracker</footer>
</div>
<script>window.addEventListener('load',function(){setTimeout(function(){try{window.focus();window.print();}catch(e){}},250);});</script>
</body></html>`;
  win.document.open();
  win.document.write(html);
  win.document.close();
  return true;
}

/* ============================================================ business report */
export function printBusinessReport(db, { monthKey, weekNum }) {
  const k = dashboardKpis(db, monthKey, weekNum);
  const salesRows = monthlySalesRollup(db.sales).filter((r) => r.hasData);
  const expRows = monthlyExpenseRollup(db.weeklyExpenses, db.vendors).filter((r) => r.total > 0);
  const invRev = inventoryVsRevenue(db.sales, db.weeklyExpenses, db.vendors).filter((r) => r.revenue > 0 || r.inventory > 0);
  const weekdays = avgByWeekday(db.sales);
  const weekly = weeklyTotals(db.sales, MAX_WEEK).filter((w) => w.total > 0);
  const cats = EXPENSE_CATEGORIES;

  const kpi = (label, value, cls) => `<div class="kpi"><b>${esc(label)}</b><span class="${cls || ''}">${value}</span></div>`;

  const body = `
  <div class="kpis">
    ${kpi('Revenue · month', money(k.revenueMonth))}
    ${kpi('Revenue · week', money(k.revenueWeek))}
    ${kpi('Net profit', money(k.netProfit), k.netProfit >= 0 ? 'pos' : 'neg')}
    ${kpi('Profit margin', k.profitMargin == null ? '–' : pct(k.netProfit, k.revenueMonth))}
    ${kpi('Prime cost', k.primeCost == null ? '–' : pct(k.labour + k.inventoryMonth, k.revenueMonth))}
    ${kpi('Labour % rev', k.labourPct == null ? '–' : pct(k.labour, k.revenueMonth))}
    ${kpi('Food/inv % rev', k.foodPct == null ? '–' : pct(k.inventoryMonth, k.revenueMonth))}
    ${kpi('Fixed costs', money(k.fixedTotal))}
  </div>

  <h2>Expenses — ${esc(formatMonthLong(monthKey))}</h2>
  <table><tbody>
    <tr><td>Labour (from schedule)</td><td class="num">${money(k.labour)}</td></tr>
    <tr><td>Inventory (packaging + grocery)</td><td class="num">${money(k.inventoryMonth)}</td></tr>
    ${FIXED_COST_NAMES.map((nm) => `<tr><td>${esc(nm)}</td><td class="num">${money(k.fixedByName[nm] || 0)}</td></tr>`).join('')}
    <tr class="total"><td>Total expenses</td><td class="num">${money(k.totalExpenses)}</td></tr>
    <tr class="total"><td>Net profit</td><td class="num ${k.netProfit >= 0 ? 'pos' : 'neg'}">${money(k.netProfit)}</td></tr>
  </tbody></table>

  <h2>Monthly sales</h2>
  <table>
    <thead><tr><th>Month</th><th class="num">Total</th><th class="num">Weekly avg</th><th class="num">Growth</th></tr></thead>
    <tbody>${salesRows.length ? salesRows.map((r) => `<tr><td>${esc(formatMonthLong(r.month))}</td><td class="num">${money(r.total)}</td><td class="num">${money(r.weeklyAvg)}</td><td class="num ${growthCls(r.growth)}">${growth(r.growth)}</td></tr>`).join('') : noData(4)}</tbody>
  </table>

  <h2>Monthly expenses by category</h2>
  <table>
    <thead><tr><th>Month</th>${cats.map((c) => `<th class="num">${esc(c.label)}</th>`).join('')}<th class="num">Total</th></tr></thead>
    <tbody>${expRows.length ? expRows.map((r) => `<tr><td>${esc(formatMonthShort(r.month))}</td>${cats.map((c) => `<td class="num">${money(r[c.key])}</td>`).join('')}<td class="num">${money(r.total)}</td></tr>`).join('') : noData(cats.length + 2)}</tbody>
  </table>

  <h2>Inventory vs revenue</h2>
  <table>
    <thead><tr><th>Month</th><th class="num">Revenue</th><th class="num">Packaging</th><th class="num">Grocery</th><th class="num">Inventory</th><th class="num">Inv %</th></tr></thead>
    <tbody>${invRev.length ? invRev.map((r) => `<tr><td>${esc(formatMonthShort(r.month))}</td><td class="num">${money(r.revenue)}</td><td class="num">${money(r.packaging)}</td><td class="num">${money(r.grocery)}</td><td class="num">${money(r.inventory)}</td><td class="num">${pct(r.inventory, r.revenue)}</td></tr>`).join('') : noData(6)}</tbody>
  </table>

  <h2>Average by day of week</h2>
  <table>
    <thead><tr>${weekdays.map((w) => `<th class="num">${esc(w.label)}</th>`).join('')}</tr></thead>
    <tbody><tr>${weekdays.map((w) => `<td class="num">${w.count ? money(w.avg) : '–'}</td>`).join('')}</tr></tbody>
  </table>

  <h2>Weekly sales</h2>
  <table>
    <thead><tr><th>Week</th><th class="num">Total</th></tr></thead>
    <tbody>${weekly.length ? weekly.map((w) => `<tr><td>${esc(weekLabel(w.week))}</td><td class="num">${money(w.total)}</td></tr>`).join('') : noData(2)}</tbody>
  </table>`;

  return openReport({
    title: 'Business Report',
    subtitle: `${formatMonthLong(monthKey)} · ${weekLabel(weekNum)}`,
    body,
  });
}

/* ============================================================ schedule */
export function printSchedule(db, { mode, dow }) {
  return mode === 'day' ? printScheduleDay(db, dow) : printScheduleWeek(db);
}

function activeEmployees(db) {
  return db.employees.filter((e) => e.is_active).sort((a, b) => a.sort_order - b.sort_order);
}
function shiftFor(db, empId, d) {
  return db.shifts.find((s) => s.employee_id === empId && s.day_of_week === d) || null;
}
function isOff(s) {
  return !s || (!s.start_time && !s.end_time);
}
function shiftCell(s) {
  return isOff(s) ? '<span class="off">Off</span>' : esc(formatTime(s.start_time) + ' – ' + formatTime(s.end_time));
}

function printScheduleWeek(db) {
  const emps = activeEmployees(db);
  const dayTotals = DOW_ORDER.map((d) => emps.reduce((sum, e) => {
    const s = shiftFor(db, e.id, d);
    return sum + (isOff(s) ? 0 : shiftHours(s.start_time, s.end_time));
  }, 0));
  const weekHrs = dayTotals.reduce((a, b) => a + b, 0);

  const rows = emps.map((e) => {
    const wh = employeeWeeklyHours(db.shifts, e.id);
    return `<tr>
      <td><strong>${esc(e.name)}</strong>${e.role ? `<br><span class="off">${esc(e.role)}</span>` : ''}</td>
      ${DOW_ORDER.map((d) => `<td>${shiftCell(shiftFor(db, e.id, d))}</td>`).join('')}
      <td class="num">${wh ? wh.toFixed(1) + 'h' : '0'}</td>
    </tr>`;
  }).join('');

  const body = `
  <table>
    <thead><tr><th>Employee</th>${DOW_ORDER.map((d) => `<th>${esc(WEEKDAYS[d])}</th>`).join('')}<th class="num">Hours</th></tr></thead>
    <tbody>${rows || noData(DOW_ORDER.length + 2, 'No active employees.')}</tbody>
    ${emps.length ? `<tfoot><tr class="total"><td>Daily hours</td>${dayTotals.map((t) => `<td>${t ? t.toFixed(1) + 'h' : '–'}</td>`).join('')}<td class="num">${weekHrs.toFixed(1)}h</td></tr></tfoot>` : ''}
  </table>`;

  return openReport({
    title: 'Weekly Schedule',
    subtitle: `Recurring weekly template · Total weekly hours ${weekHrs.toFixed(1)}h`,
    body,
    landscape: true,
  });
}

function printScheduleDay(db, dow) {
  const working = activeEmployees(db)
    .map((e) => ({ e, s: shiftFor(db, e.id, dow) }))
    .filter((x) => !isOff(x.s))
    .sort((a, b) => (timeToHours(a.s.start_time) || 0) - (timeToHours(b.s.start_time) || 0));

  const dayHrs = working.reduce((sum, { s }) => sum + shiftHours(s.start_time, s.end_time), 0);

  const rows = working.map(({ e, s }) => {
    const h = shiftHours(s.start_time, s.end_time);
    return `<tr>
      <td><strong>${esc(e.name)}</strong></td>
      <td>${esc(e.role || '—')}</td>
      <td class="num">${esc(formatTime(s.start_time))}</td>
      <td class="num">${esc(formatTime(s.end_time))}</td>
      <td class="num">${h.toFixed(1)}h</td>
    </tr>`;
  }).join('');

  const body = `
  <table>
    <thead><tr><th>Employee</th><th>Role</th><th class="num">Start</th><th class="num">End</th><th class="num">Hours</th></tr></thead>
    <tbody>${rows || noData(5, 'No one is scheduled on ' + WEEKDAYS_LONG[dow] + '.')}</tbody>
    ${working.length ? `<tfoot><tr class="total"><td colspan="4">Total (${working.length} scheduled)</td><td class="num">${dayHrs.toFixed(1)}h</td></tr></tfoot>` : ''}
  </table>`;

  return openReport({
    title: WEEKDAYS_LONG[dow] + ' Schedule',
    subtitle: 'Recurring weekly shift roster',
    body,
  });
}
