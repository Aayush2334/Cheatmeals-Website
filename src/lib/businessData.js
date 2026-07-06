/* Data layer + live computations for the Business Tracker. Stores only raw
 * rows; every rollup the workbook used to hold (weekly/monthly totals, growth,
 * labour $, dashboard KPIs) is computed here from those rows. */

import { getSupabase, dbInsert, dbUpdate, dbDelete, dbUpsert } from './adminShared.js';
import {
  weekNumberForDate, weekStartISO, weekDates, monthKeyForISO, MONTHS_2026,
  shiftHours, WEEKDAYS,
} from './weeks.js';

export const EXPENSE_CATEGORIES = [
  { key: 'packaging', label: 'Packaging' },
  { key: 'vehicle_delivery', label: 'Vehicle & Delivery' },
  { key: 'grocery', label: 'Grocery' },
  { key: 'food_misc', label: 'Food & Misc' },
];
export const FIXED_COST_NAMES = [
  'POS transaction fees', 'POS equipment rental', 'Rent', 'Utilities', 'Miscellaneous',
];

/* ---------- fetch ---------- */
export async function fetchBusiness() {
  const sb = await getSupabase();
  const [sales, vendors, wexp, fixed, emps, shifts] = await Promise.all([
    sb.from('daily_sales').select('id,date,revenue,notes,updated_at').order('date'),
    sb.from('expense_vendors').select('id,name,category,sort_order,is_active').order('sort_order').order('name'),
    sb.from('weekly_expenses').select('id,week_start,vendor_id,amount'),
    sb.from('fixed_monthly_costs').select('id,month,name,amount'),
    sb.from('employees').select('id,name,role,wage,sort_order,is_active').order('sort_order').order('name'),
    sb.from('schedule_shifts').select('id,employee_id,day_of_week,start_time,end_time'),
  ]);
  for (const r of [sales, vendors, wexp, fixed, emps, shifts]) if (r.error) throw r.error;
  const n = (v) => (v === null || v === undefined ? 0 : Number(v));
  return {
    sales: sales.data.map((r) => ({ ...r, revenue: n(r.revenue) })),
    vendors: vendors.data,
    weeklyExpenses: wexp.data.map((r) => ({ ...r, amount: n(r.amount) })),
    fixedCosts: fixed.data.map((r) => ({ ...r, amount: n(r.amount) })),
    employees: emps.data.map((r) => ({ ...r, wage: n(r.wage) })),
    shifts: shifts.data,
  };
}

/* ---------- raw writes ---------- */
export function upsertDailySale(date, revenue) {
  return dbUpsert('daily_sales', { date, revenue }, 'date');
}
export function upsertWeeklyExpense(weekStart, vendorId, amount) {
  return dbUpsert('weekly_expenses', { week_start: weekStart, vendor_id: vendorId, amount }, 'week_start,vendor_id');
}
export function upsertFixedCost(month, name, amount) {
  return dbUpsert('fixed_monthly_costs', { month, name, amount }, 'month,name');
}
export function upsertShift(employeeId, dow, start, end) {
  return dbUpsert('schedule_shifts', { employee_id: employeeId, day_of_week: dow, start_time: start, end_time: end }, 'employee_id,day_of_week');
}
export function deleteShift(id) { return dbDelete('schedule_shifts', id); }
export function insertVendor(values) { return dbInsert('expense_vendors', values); }
export function updateVendor(id, patch) { return dbUpdate('expense_vendors', id, patch); }
export function insertEmployee(values) { return dbInsert('employees', values); }
export function updateEmployee(id, patch) { return dbUpdate('employees', id, patch); }

/* ================= computations ================= */

/* date -> revenue lookup */
export function salesByDate(sales) {
  const m = new Map();
  for (const s of sales) m.set(s.date, s.revenue);
  return m;
}

/* Total revenue for a week number. */
export function weekRevenue(sales, weekNum) {
  const byDate = salesByDate(sales);
  return weekDates(weekNum).reduce((sum, d) => sum + (byDate.get(d) || 0), 0);
}

/* Weekly totals across weeks 1..maxWeek (for the trend chart). */
export function weeklyTotals(sales, maxWeek = 53) {
  const byDate = salesByDate(sales);
  const out = [];
  for (let w = 1; w <= maxWeek; w++) {
    const total = weekDates(w).reduce((s, d) => s + (byDate.get(d) || 0), 0);
    out.push({ week: w, total });
  }
  return out;
}

/* Per-month sales rollup: total, weekly average (avg of that month's weekly
 * totals), and growth % vs the previous month with any sales. */
export function monthlySalesRollup(sales) {
  const byMonth = new Map(); // monthKey -> { total, weekTotals: Map(week->sum) }
  for (const s of sales) {
    const mk = monthKeyForISO(s.date);
    const wk = weekNumberForDate(s.date);
    if (!byMonth.has(mk)) byMonth.set(mk, { total: 0, weeks: new Map() });
    const rec = byMonth.get(mk);
    rec.total += s.revenue;
    rec.weeks.set(wk, (rec.weeks.get(wk) || 0) + s.revenue);
  }
  const rows = MONTHS_2026.map((mk) => {
    const rec = byMonth.get(mk);
    if (!rec) return { month: mk, total: 0, weeklyAvg: 0, hasData: false };
    const weekVals = [...rec.weeks.values()];
    const weeklyAvg = weekVals.length ? rec.total / weekVals.length : 0;
    return { month: mk, total: rec.total, weeklyAvg, hasData: true };
  });
  // growth vs previous month that had data
  let prevTotal = null;
  for (const r of rows) {
    if (prevTotal == null || prevTotal === 0) r.growth = null;
    else if (r.hasData) r.growth = ((r.total - prevTotal) / prevTotal) * 100;
    else r.growth = null;
    if (r.hasData) prevTotal = r.total;
  }
  return rows;
}

/* Average revenue by weekday (Sun..Sat) across all recorded days. */
export function avgByWeekday(sales) {
  const sum = Array(7).fill(0);
  const cnt = Array(7).fill(0);
  for (const s of sales) {
    const dow = new Date(s.date + 'T00:00:00Z').getUTCDay();
    sum[dow] += s.revenue;
    cnt[dow] += 1;
  }
  return WEEKDAYS.map((label, i) => ({ label, avg: cnt[i] ? sum[i] / cnt[i] : 0, count: cnt[i] }));
}

/* (weekStart, vendorId) -> amount lookup */
export function expenseLookup(weeklyExpenses) {
  const m = new Map();
  for (const e of weeklyExpenses) m.set(e.week_start + '|' + e.vendor_id, e.amount);
  return m;
}

/* Category subtotals + total for one week. */
export function weekExpenseSummary(weeklyExpenses, vendors, weekNum) {
  const ws = weekStartISO(weekNum);
  const look = expenseLookup(weeklyExpenses);
  const byCat = {};
  for (const c of EXPENSE_CATEGORIES) byCat[c.key] = 0;
  let total = 0;
  for (const v of vendors) {
    const amt = look.get(ws + '|' + v.id) || 0;
    byCat[v.category] = (byCat[v.category] || 0) + amt;
    total += amt;
  }
  return { byCat, total };
}

/* Per-month expense rollup (assign a week to a month by its week_start's month):
 * category subtotals + total, plus packaging/grocery for the inventory view. */
export function monthlyExpenseRollup(weeklyExpenses, vendors) {
  const vendorCat = new Map(vendors.map((v) => [v.id, v.category]));
  const byMonth = new Map();
  for (const mk of MONTHS_2026) {
    const rec = { total: 0 };
    for (const c of EXPENSE_CATEGORIES) rec[c.key] = 0;
    byMonth.set(mk, rec);
  }
  for (const e of weeklyExpenses) {
    const mk = monthKeyForISO(e.week_start);
    const rec = byMonth.get(mk);
    if (!rec) continue;
    const cat = vendorCat.get(e.vendor_id);
    if (cat) { rec[cat] += e.amount; rec.total += e.amount; }
  }
  return MONTHS_2026.map((mk) => ({ month: mk, ...byMonth.get(mk) }));
}

/* Inventory vs Revenue per month: revenue vs (packaging + grocery). */
export function inventoryVsRevenue(sales, weeklyExpenses, vendors) {
  const salesRows = monthlySalesRollup(sales);
  const expRows = monthlyExpenseRollup(weeklyExpenses, vendors);
  return MONTHS_2026.map((mk, i) => {
    const rev = salesRows[i].total;
    const packaging = expRows[i].packaging;
    const grocery = expRows[i].grocery;
    const inv = packaging + grocery;
    return { month: mk, revenue: rev, packaging, grocery, inventory: inv };
  });
}

/* ---------- labour ---------- */
export function employeeWeeklyHours(shifts, employeeId) {
  return shifts
    .filter((s) => s.employee_id === employeeId)
    .reduce((sum, s) => sum + shiftHours(s.start_time, s.end_time), 0);
}
export function weeklyLabour(employees, shifts) {
  return employees
    .filter((e) => e.is_active)
    .reduce((sum, e) => sum + employeeWeeklyHours(shifts, e.id) * e.wage, 0);
}
/* The schedule is a repeating weekly template, so monthly labour = weekly × 52 ÷ 12. */
export function monthlyLabour(employees, shifts) {
  return (weeklyLabour(employees, shifts) * 52) / 12;
}

/* ---------- dashboard KPIs for a month ---------- */
export function dashboardKpis(data, monthKey, currentWeekNum) {
  const { sales, weeklyExpenses, vendors, fixedCosts, employees, shifts } = data;
  const salesRows = monthlySalesRollup(sales);
  const idx = MONTHS_2026.indexOf(monthKey);
  const revenueMonth = idx >= 0 ? salesRows[idx].total : 0;
  const revenueWeek = weekRevenue(sales, currentWeekNum);

  const expRows = monthlyExpenseRollup(weeklyExpenses, vendors);
  const monthExp = idx >= 0 ? expRows[idx] : { packaging: 0, grocery: 0 };
  const inventoryMonth = monthExp.packaging + monthExp.grocery;

  const labour = monthlyLabour(employees, shifts);

  const fixedByName = {};
  let fixedTotal = 0;
  for (const name of FIXED_COST_NAMES) fixedByName[name] = 0;
  for (const f of fixedCosts) {
    if (f.month === monthKey && FIXED_COST_NAMES.includes(f.name)) {
      fixedByName[f.name] = f.amount;
      fixedTotal += f.amount;
    }
  }

  const totalExpenses = labour + inventoryMonth + fixedTotal;
  const netProfit = revenueMonth - totalExpenses;
  return {
    revenueMonth, revenueWeek,
    labour, inventoryMonth, fixedByName, fixedTotal,
    totalExpenses, netProfit,
    profitMargin: revenueMonth ? netProfit / revenueMonth : null,
    primeCost: revenueMonth ? (labour + inventoryMonth) / revenueMonth : null,
    labourPct: revenueMonth ? labour / revenueMonth : null,
    foodPct: revenueMonth ? inventoryMonth / revenueMonth : null,
  };
}
