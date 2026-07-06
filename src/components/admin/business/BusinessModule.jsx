import React from 'react';
import {
  fetchBusiness, EXPENSE_CATEGORIES, FIXED_COST_NAMES,
  upsertDailySale, upsertWeeklyExpense, upsertFixedCost, upsertShift, deleteShift,
  insertVendor, updateVendor, insertEmployee, updateEmployee,
  salesByDate, weekRevenue, weeklyTotals, monthlySalesRollup, avgByWeekday,
  weekExpenseSummary, monthlyExpenseRollup, inventoryVsRevenue,
  employeeWeeklyHours, weeklyLabour, monthlyLabour, dashboardKpis,
} from '../../../lib/businessData.js';
import {
  WEEKDAYS, WEEKDAYS_LONG, MONTHS_2026, MAX_WEEK,
  weekStartISO, weekSlots, weekLabel, currentWeekNumber, currentMonthKey,
  formatMonthLong, formatMonthShort, weekNumberForDate, shiftHours, fromISO,
} from '../../../lib/weeks.js';
import { useToast, useSaver, parseNum, money, pct } from '../../../lib/adminShared.js';
import { printBusinessReport, printSchedule } from '../../../lib/reportPrint.js';
import { SavingPill, Collapsible } from '../AdminShell.jsx';

const DS = window.CheatMealsDesignSystem_e4e564;
const DOW_ORDER = [1, 2, 3, 4, 5, 6, 0]; // Mon…Sun columns

/* ============================================================ number field
   Blank -> 0. Keeps its own text while focused for clean typing; commits a
   parsed number on every edit (the parent debounces the DB write). */
function NumField({ value, onCommit, prefix = '$', ariaLabel }) {
  const [text, setText] = React.useState(() => (value ? String(value) : ''));
  const editing = React.useRef(false);
  React.useEffect(() => { if (!editing.current) setText(value ? String(value) : ''); }, [value]);
  const commit = (raw) => onCommit(raw.trim() === '' ? 0 : (parseNum(raw) || 0));
  return (
    <span className="am-numfield">
      {prefix ? <span className="am-numfield__prefix">{prefix}</span> : null}
      <input
        className="am-numfield__input"
        inputMode="decimal"
        aria-label={ariaLabel}
        value={text}
        onFocus={() => { editing.current = true; }}
        onBlur={() => { editing.current = false; commit(text); }}
        onChange={(e) => { setText(e.target.value); commit(e.target.value); }}
      />
    </span>
  );
}

/* ============================================================ mini charts (SVG, theme-aware via CSS) */
function BarChart({ data, formatValue }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  const W = 360, H = 130, pad = 22, gap = 10;
  const n = data.length || 1;
  const bw = (W - pad * 2 - gap * (n - 1)) / n;
  return (
    <svg className="am-chart" viewBox={`0 0 ${W} ${H + 30}`} role="img" aria-label="Averages by weekday" preserveAspectRatio="xMidYMid meet">
      {data.map((d, i) => {
        const h = (d.value / max) * (H - pad);
        const x = pad + i * (bw + gap);
        const y = H - h;
        return (
          <g key={i}>
            <rect className="am-chart__bar" x={x} y={y} width={Math.max(1, bw)} height={Math.max(0, h)} rx="3" />
            {formatValue ? <text className="am-chart__vlabel" x={x + bw / 2} y={y - 4} textAnchor="middle">{formatValue(d.value)}</text> : null}
            <text className="am-chart__xlabel" x={x + bw / 2} y={H + 16} textAnchor="middle">{d.label}</text>
          </g>
        );
      })}
    </svg>
  );
}
function LineChart({ data }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  const W = 360, H = 130, pad = 20;
  const n = data.length;
  const xf = (i) => (n <= 1 ? pad : pad + i * ((W - pad * 2) / (n - 1)));
  const yf = (v) => H - (v / max) * (H - pad);
  const pts = data.map((d, i) => `${xf(i)},${yf(d.value)}`).join(' ');
  return (
    <svg className="am-chart" viewBox={`0 0 ${W} ${H + 20}`} role="img" aria-label="Weekly revenue trend" preserveAspectRatio="xMidYMid meet">
      <polyline className="am-chart__line" points={pts} fill="none" />
      {data.map((d, i) => <circle key={i} className="am-chart__dot" cx={xf(i)} cy={yf(d.value)} r="2.4" />)}
    </svg>
  );
}

/* ============================================================ week nav */
function WeekNav({ weekNum, setWeekNum }) {
  const { Button } = DS;
  return (
    <div className="am-weeknav">
      <div className="am-weeknav__bar">
        <Button variant="ghost" size="sm" disabled={weekNum <= 1} onClick={() => setWeekNum(weekNum - 1)} aria-label="Previous week">‹</Button>
        <span className="am-weeknav__label">{weekLabel(weekNum)}</span>
        <Button variant="ghost" size="sm" disabled={weekNum >= MAX_WEEK} onClick={() => setWeekNum(weekNum + 1)} aria-label="Next week">›</Button>
      </div>
      <label className="am-weeknav__jump">
        <span className="am-weeknav__jumplabel">Jump to date</span>
        <input
          className="am-weeknav__date"
          type="date"
          onChange={(e) => { const w = weekNumberForDate(e.target.value); if (w) setWeekNum(w); }}
          aria-label="Jump to the week of a date"
        />
      </label>
    </div>
  );
}

/* ============================================================ SALES */
function SalesTab({ db, mutate, save, saved, errorToast }) {
  const [weekNum, setWeekNum] = React.useState(() => currentWeekNumber());
  const byDate = salesByDate(db.sales);
  const slots = weekSlots(weekNum);
  const weekTotal = weekRevenue(db.sales, weekNum);

  const commit = (date, revenue) => {
    const prevRow = db.sales.find((s) => s.date === date);
    const prev = prevRow ? prevRow.revenue : null;
    mutate((d) => ({
      ...d,
      sales: d.sales.some((s) => s.date === date)
        ? d.sales.map((s) => (s.date === date ? { ...s, revenue } : s))
        : d.sales.concat({ id: 'tmp-' + date, date, revenue }),
    }));
    save('sale-' + date,
      async () => { const row = await upsertDailySale(date, revenue); mutate((d) => ({ ...d, sales: d.sales.map((s) => (s.date === date ? { ...s, id: row.id, revenue: Number(row.revenue) } : s)) })); },
      () => { mutate((d) => ({ ...d, sales: prev == null ? d.sales.filter((s) => s.date !== date) : d.sales.map((s) => (s.date === date ? { ...s, revenue: prev } : s)) })); errorToast(); }
    );
  };

  const months = monthlySalesRollup(db.sales).filter((r) => r.hasData);
  const weekdays = avgByWeekday(db.sales);

  return (
    <div className="am-stack">
      <WeekNav weekNum={weekNum} setWeekNum={setWeekNum} />
      <div className="am-daygrid">
        {slots.map((s) => (
          <div className={'am-daycell' + (s.date ? '' : ' am-daycell--empty')} key={s.dow}>
            <span className="am-daycell__label">
              <span className="am-daycell__day">{WEEKDAYS[s.dow]}</span>
              <span className="am-daycell__date">{s.date ? formatDayShort(s.date) : '—'}</span>
            </span>
            {s.date ? (
              <NumField value={byDate.get(s.date) || 0} onCommit={(v) => commit(s.date, v)} ariaLabel={WEEKDAYS_LONG[s.dow] + ' revenue'} />
            ) : <span className="am-daycell__na">—</span>}
          </div>
        ))}
      </div>
      <div className="am-weektotal">
        <span className="cm-label">Week total</span>
        <span className="am-weektotal__val">{money(weekTotal)}</span>
      </div>

      <section className="am-panel">
        <h3 className="cm-label am-panel__title">Monthly sales</h3>
        <div className="am-tablewrap">
          <table className="am-table">
            <thead>
              <tr><th>Month</th><th className="am-num">Total</th><th className="am-num">Weekly avg</th><th className="am-num">Growth</th></tr>
            </thead>
            <tbody>
              {months.length ? months.map((r) => (
                <tr key={r.month}>
                  <td>{formatMonthLong(r.month)}</td>
                  <td className="am-num">{money(r.total)}</td>
                  <td className="am-num">{money(r.weeklyAvg)}</td>
                  <td className={'am-num ' + growthClass(r.growth)}>{growthLabel(r.growth)}</td>
                </tr>
              )) : <tr><td colSpan={4} className="am-empty">No sales recorded yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <section className="am-panel">
        <h3 className="cm-label am-panel__title">Average by day of week</h3>
        <BarChart data={weekdays.map((w) => ({ label: w.label, value: w.avg }))} formatValue={(v) => (v ? '$' + Math.round(v) : '')} />
        <div className="am-tablewrap">
          <table className="am-table am-table--tight">
            <thead><tr>{weekdays.map((w) => <th key={w.label} className="am-num">{w.label}</th>)}</tr></thead>
            <tbody><tr>{weekdays.map((w) => <td key={w.label} className="am-num">{w.count ? money(w.avg) : '–'}</td>)}</tr></tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function formatDayShort(iso) {
  const d = fromISO(iso);
  return (d.getUTCMonth() + 1) + '/' + d.getUTCDate();
}
function growthLabel(g) {
  if (g == null) return '–';
  const sign = g > 0 ? '+' : '';
  return sign + g.toFixed(1) + '%';
}
function growthClass(g) {
  if (g == null) return '';
  return g >= 0 ? 'am-up' : 'am-down';
}

/* ============================================================ EXPENSES */
function ExpensesTab({ db, mutate, save, saved, errorToast }) {
  const [weekNum, setWeekNum] = React.useState(() => currentWeekNumber());
  const [manageOpen, setManageOpen] = React.useState(false);
  const ws = weekStartISO(weekNum);
  const activeVendors = db.vendors.filter((v) => v.is_active);
  const summary = weekExpenseSummary(db.weeklyExpenses, activeVendors, weekNum);
  const look = new Map(db.weeklyExpenses.map((e) => [e.week_start + '|' + e.vendor_id, e.amount]));

  const commit = (vendorId, amount) => {
    const key = ws + '|' + vendorId;
    const prevRow = db.weeklyExpenses.find((e) => e.week_start === ws && e.vendor_id === vendorId);
    const prev = prevRow ? prevRow.amount : null;
    mutate((d) => ({
      ...d,
      weeklyExpenses: d.weeklyExpenses.some((e) => e.week_start === ws && e.vendor_id === vendorId)
        ? d.weeklyExpenses.map((e) => (e.week_start === ws && e.vendor_id === vendorId ? { ...e, amount } : e))
        : d.weeklyExpenses.concat({ id: 'tmp-' + key, week_start: ws, vendor_id: vendorId, amount }),
    }));
    save('exp-' + key,
      async () => { const row = await upsertWeeklyExpense(ws, vendorId, amount); mutate((d) => ({ ...d, weeklyExpenses: d.weeklyExpenses.map((e) => (e.week_start === ws && e.vendor_id === vendorId ? { ...e, id: row.id, amount: Number(row.amount) } : e)) })); },
      () => { mutate((d) => ({ ...d, weeklyExpenses: prev == null ? d.weeklyExpenses.filter((e) => !(e.week_start === ws && e.vendor_id === vendorId)) : d.weeklyExpenses.map((e) => (e.week_start === ws && e.vendor_id === vendorId ? { ...e, amount: prev } : e)) })); errorToast(); }
    );
  };

  const monthExp = monthlyExpenseRollup(db.weeklyExpenses, db.vendors).filter((r) => r.total > 0);
  const invRev = inventoryVsRevenue(db.sales, db.weeklyExpenses, db.vendors).filter((r) => r.revenue > 0 || r.inventory > 0);

  return (
    <div className="am-stack">
      <WeekNav weekNum={weekNum} setWeekNum={setWeekNum} />
      {EXPENSE_CATEGORIES.map((cat) => {
        const vendors = activeVendors.filter((v) => v.category === cat.key);
        if (!vendors.length) return null;
        return (
          <section className="am-panel" key={cat.key}>
            <div className="am-panel__catbar">
              <h3 className="cm-label am-panel__title">{cat.label}</h3>
              <span className="am-panel__subtotal">{money(summary.byCat[cat.key] || 0)}</span>
            </div>
            <div className="am-vendorlist">
              {vendors.map((v) => (
                <div className="am-vendorrow" key={v.id}>
                  <span className="am-vendorrow__name">{v.name}</span>
                  <NumField value={look.get(ws + '|' + v.id) || 0} onCommit={(amt) => commit(v.id, amt)} ariaLabel={v.name + ' amount'} />
                </div>
              ))}
            </div>
          </section>
        );
      })}
      <div className="am-weektotal">
        <span className="cm-label">Week total</span>
        <span className="am-weektotal__val">{money(summary.total)}</span>
      </div>

      <VendorManager open={manageOpen} onToggle={() => setManageOpen((o) => !o)} db={db} mutate={mutate} saved={saved} errorToast={errorToast} />

      <section className="am-panel">
        <h3 className="cm-label am-panel__title">Monthly expenses by category</h3>
        <div className="am-tablewrap">
          <table className="am-table">
            <thead>
              <tr><th>Month</th>{EXPENSE_CATEGORIES.map((c) => <th key={c.key} className="am-num">{c.label}</th>)}<th className="am-num">Total</th></tr>
            </thead>
            <tbody>
              {monthExp.length ? monthExp.map((r) => (
                <tr key={r.month}>
                  <td>{formatMonthShort(r.month)}</td>
                  {EXPENSE_CATEGORIES.map((c) => <td key={c.key} className="am-num">{money(r[c.key])}</td>)}
                  <td className="am-num am-strong">{money(r.total)}</td>
                </tr>
              )) : <tr><td colSpan={EXPENSE_CATEGORIES.length + 2} className="am-empty">No expenses recorded yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <section className="am-panel">
        <h3 className="cm-label am-panel__title">Inventory vs Revenue</h3>
        <div className="am-tablewrap">
          <table className="am-table">
            <thead>
              <tr><th>Month</th><th className="am-num">Revenue</th><th className="am-num">Packaging</th><th className="am-num">Grocery</th><th className="am-num">Inventory</th><th className="am-num">Inv %</th></tr>
            </thead>
            <tbody>
              {invRev.length ? invRev.map((r) => (
                <tr key={r.month}>
                  <td>{formatMonthShort(r.month)}</td>
                  <td className="am-num">{money(r.revenue)}</td>
                  <td className="am-num">{money(r.packaging)}</td>
                  <td className="am-num">{money(r.grocery)}</td>
                  <td className="am-num">{money(r.inventory)}</td>
                  <td className="am-num">{pct(r.inventory, r.revenue)}</td>
                </tr>
              )) : <tr><td colSpan={6} className="am-empty">No data yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function VendorManager({ open, onToggle, db, mutate, saved, errorToast }) {
  const { Input, Select, Button } = DS;
  const [name, setName] = React.useState('');
  const [cat, setCat] = React.useState(EXPENSE_CATEGORIES[0].key);
  const [renaming, setRenaming] = React.useState(null);
  const [renameVal, setRenameVal] = React.useState('');

  const add = async () => {
    if (!name.trim()) return;
    const sort = db.vendors.length ? Math.max(...db.vendors.map((v) => v.sort_order)) + 1 : 1;
    try {
      const row = await insertVendor({ name: name.trim(), category: cat, sort_order: sort, is_active: true });
      mutate((d) => ({ ...d, vendors: d.vendors.concat(row) }));
      setName('');
      saved();
    } catch (e) { errorToast(/duplicate|unique/i.test(String(e && e.message)) ? 'That vendor already exists.' : undefined); }
  };
  const patchVendor = async (id, patch, revert) => {
    mutate((d) => ({ ...d, vendors: d.vendors.map((v) => (v.id === id ? { ...v, ...patch } : v)) }));
    try { await updateVendor(id, patch); saved(); }
    catch (e) { mutate((d) => ({ ...d, vendors: d.vendors.map((v) => (v.id === id ? { ...v, ...revert } : v)) })); errorToast(); }
  };
  const rename = (v) => {
    const next = renameVal.trim();
    setRenaming(null);
    if (!next || next === v.name) return;
    patchVendor(v.id, { name: next }, { name: v.name });
  };

  const vendors = [...db.vendors].sort((a, b) => a.sort_order - b.sort_order);

  return (
    <Collapsible title={open ? 'Hide vendors' : 'Manage vendors'} open={open} onToggle={onToggle}>
      <div className="am-vendormgr">
        {vendors.map((v) => (
          <div className={'am-vendormgr__row' + (v.is_active ? '' : ' is-off')} key={v.id}>
            {renaming === v.id ? (
              <form className="am-inlineform" onSubmit={(e) => { e.preventDefault(); rename(v); }}>
                <Input label="Vendor name" value={renameVal} onChange={(e) => setRenameVal(e.target.value)} />
                <Button type="submit" variant="primary" size="sm">Save</Button>
                <Button type="button" variant="ghost" size="sm" onClick={() => setRenaming(null)}>Cancel</Button>
              </form>
            ) : (
              <React.Fragment>
                <span className="am-vendormgr__name">{v.name}{v.is_active ? '' : ' (hidden)'}</span>
                <Select
                  label=""
                  value={v.category}
                  onChange={(e) => patchVendor(v.id, { category: e.target.value }, { category: v.category })}
                  options={EXPENSE_CATEGORIES.map((c) => ({ value: c.key, label: c.label }))}
                />
                <Button variant="ghost" size="sm" onClick={() => { setRenaming(v.id); setRenameVal(v.name); }}>Rename</Button>
                <Button variant="ghost" size="sm" onClick={() => patchVendor(v.id, { is_active: !v.is_active }, { is_active: v.is_active })}>{v.is_active ? 'Hide' : 'Show'}</Button>
              </React.Fragment>
            )}
          </div>
        ))}
        <form className="am-inlineform am-vendormgr__add" onSubmit={(e) => { e.preventDefault(); add(); }}>
          <Input label="New vendor" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Costco" />
          <Select label="Category" value={cat} onChange={(e) => setCat(e.target.value)} options={EXPENSE_CATEGORIES.map((c) => ({ value: c.key, label: c.label }))} />
          <Button type="submit" variant="primary" size="sm" icon="plus">Add</Button>
        </form>
      </div>
    </Collapsible>
  );
}

/* ============================================================ SCHEDULING */
function SchedulingTab({ db, mutate, save, saved, errorToast }) {
  const { Select, Button } = DS;
  const [manageOpen, setManageOpen] = React.useState(false);
  const [scope, setScope] = React.useState('week');
  const [expanded, setExpanded] = React.useState(() => new Set());
  const downloadSchedule = () => {
    const ok = scope === 'week'
      ? printSchedule(db, { mode: 'week' })
      : printSchedule(db, { mode: 'day', dow: Number(scope.slice(4)) });
    if (!ok) errorToast('Allow pop-ups to download the schedule.');
  };
  const toggle = (id) => setExpanded((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const employees = db.employees.filter((e) => e.is_active).sort((a, b) => a.sort_order - b.sort_order);
  const shiftFor = (empId, dow) => db.shifts.find((s) => s.employee_id === empId && s.day_of_week === dow) || null;

  const commitShift = (emp, dow, field, val) => {
    const cur = shiftFor(emp.id, dow);
    const start = field === 'start' ? (val || null) : (cur ? cur.start_time : null);
    const end = field === 'end' ? (val || null) : (cur ? cur.end_time : null);
    const key = 'shift-' + emp.id + '-' + dow;
    const prevShifts = db.shifts;

    // optimistic
    mutate((d) => {
      const others = d.shifts.filter((s) => !(s.employee_id === emp.id && s.day_of_week === dow));
      if (!start && !end) return { ...d, shifts: others };
      const existing = d.shifts.find((s) => s.employee_id === emp.id && s.day_of_week === dow);
      return { ...d, shifts: others.concat({ id: existing ? existing.id : 'tmp-' + key, employee_id: emp.id, day_of_week: dow, start_time: start, end_time: end }) };
    });

    save(key,
      async () => {
        if (!start && !end) {
          if (cur && !String(cur.id).startsWith('tmp-')) await deleteShift(cur.id);
        } else {
          const row = await upsertShift(emp.id, dow, start, end);
          mutate((d) => ({ ...d, shifts: d.shifts.map((s) => (s.employee_id === emp.id && s.day_of_week === dow ? { ...s, id: row.id, start_time: row.start_time, end_time: row.end_time } : s)) }));
        }
      },
      () => { mutate((d) => ({ ...d, shifts: prevShifts })); errorToast(); }
    );
  };

  const dayTotals = DOW_ORDER.map((dow) => employees.reduce((sum, e) => { const s = shiftFor(e.id, dow); return sum + (s ? shiftHours(s.start_time, s.end_time) : 0); }, 0));
  const weekLabour = weeklyLabour(db.employees, db.shifts);
  const monthLabour = monthlyLabour(db.employees, db.shifts);

  return (
    <div className="am-stack">
      <div className="am-schedtools">
        <Select
          label="Download"
          value={scope}
          onChange={(e) => setScope(e.target.value)}
          options={[{ value: 'week', label: 'Whole week' }, ...DOW_ORDER.map((dow) => ({ value: 'day-' + dow, label: WEEKDAYS_LONG[dow] }))]}
        />
        <Button variant="secondary" size="sm" onClick={downloadSchedule}>Download schedule</Button>
      </div>

      <section className="am-panel">
        <h3 className="cm-label am-panel__title">Hours by day</h3>
        <div className="am-daychips">
          {DOW_ORDER.map((dow, i) => (
            <div className="am-daychip" key={dow}>
              <span>{WEEKDAYS[dow]}</span>
              <strong>{dayTotals[i] ? dayTotals[i].toFixed(1) : '0'}h</strong>
            </div>
          ))}
        </div>
      </section>

      <div className="am-schedcards">
        {employees.map((emp) => {
          const hrs = employeeWeeklyHours(db.shifts, emp.id);
          const open = expanded.has(emp.id);
          return (
            <section className={'am-empcard' + (open ? ' am-empcard--open' : '')} key={emp.id}>
              <button type="button" className="am-empcard__head" aria-expanded={open} onClick={() => toggle(emp.id)}>
                <span className="am-empcard__id">
                  <span className="am-empcard__name">{emp.name}</span>
                  {emp.role ? <span className="am-empcard__role">{emp.role}</span> : null}
                </span>
                <span className="am-empcard__stats">
                  <span className="am-empcard__hrs">{hrs ? hrs.toFixed(1) : '0'}h</span>
                  <span className="am-empcard__pay">{money(hrs * emp.wage)}</span>
                  <span className="am-empcard__chev" aria-hidden="true">{open ? '▾' : '▸'}</span>
                </span>
              </button>
              {open ? (
                <div className="am-empcard__days">
                  {DOW_ORDER.map((dow) => {
                    const s = shiftFor(emp.id, dow);
                    const h = s ? shiftHours(s.start_time, s.end_time) : 0;
                    const off = !s || (!s.start_time && !s.end_time);
                    return (
                      <div className={'am-dayrow' + (off ? ' is-off' : '')} key={dow}>
                        <span className="am-dayrow__day">{WEEKDAYS[dow]}</span>
                        <div className="am-dayrow__times">
                          <input type="time" className="am-time2" aria-label={emp.name + ' ' + WEEKDAYS_LONG[dow] + ' start'} value={s && s.start_time ? String(s.start_time).slice(0, 5) : ''} onChange={(e) => commitShift(emp, dow, 'start', e.target.value)} />
                          <span className="am-dayrow__sep" aria-hidden="true">–</span>
                          <input type="time" className="am-time2" aria-label={emp.name + ' ' + WEEKDAYS_LONG[dow] + ' end'} value={s && s.end_time ? String(s.end_time).slice(0, 5) : ''} onChange={(e) => commitShift(emp, dow, 'end', e.target.value)} />
                        </div>
                        <span className="am-dayrow__hrs">{h ? h + 'h' : (off ? 'Off' : '')}</span>
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </section>
          );
        })}
      </div>

      <div className="am-kpis am-kpis--2">
        <div className="am-kpi"><span className="am-kpi__label">Weekly labour</span><span className="am-kpi__val">{money(weekLabour)}</span></div>
        <div className="am-kpi"><span className="am-kpi__label">Monthly labour (×52÷12)</span><span className="am-kpi__val">{money(monthLabour)}</span></div>
      </div>

      <EmployeeManager open={manageOpen} onToggle={() => setManageOpen((o) => !o)} db={db} mutate={mutate} saved={saved} errorToast={errorToast} />
    </div>
  );
}

function EmployeeManager({ open, onToggle, db, mutate, saved, errorToast }) {
  const { Input, Button } = DS;
  const [name, setName] = React.useState('');
  const [role, setRole] = React.useState('');
  const [wage, setWage] = React.useState('16');
  const [editing, setEditing] = React.useState(null);
  const [ename, setEname] = React.useState('');
  const [erole, setErole] = React.useState('');
  const [ewage, setEwage] = React.useState('');

  const add = async () => {
    if (!name.trim()) return;
    const sort = db.employees.length ? Math.max(...db.employees.map((e) => e.sort_order)) + 1 : 1;
    try {
      const row = await insertEmployee({ name: name.trim(), role: role.trim() || null, wage: parseNum(wage) || 16, sort_order: sort, is_active: true });
      mutate((d) => ({ ...d, employees: d.employees.concat(row) }));
      setName(''); setRole(''); setWage('16');
      saved();
    } catch (e) { errorToast(/duplicate|unique/i.test(String(e && e.message)) ? 'That name already exists.' : undefined); }
  };
  const patchEmp = async (id, patch, revert) => {
    mutate((d) => ({ ...d, employees: d.employees.map((e) => (e.id === id ? { ...e, ...patch } : e)) }));
    try { await updateEmployee(id, patch); saved(); }
    catch (e) { mutate((d) => ({ ...d, employees: d.employees.map((e) => (e.id === id ? { ...e, ...revert } : e)) })); errorToast(); }
  };
  const saveEdit = (emp) => {
    setEditing(null);
    const patch = {};
    const revert = {};
    if (ename.trim() && ename.trim() !== emp.name) { patch.name = ename.trim(); revert.name = emp.name; }
    if ((erole.trim() || null) !== (emp.role || null)) { patch.role = erole.trim() || null; revert.role = emp.role; }
    const w = parseNum(ewage);
    if (w != null && w !== emp.wage) { patch.wage = w; revert.wage = emp.wage; }
    if (Object.keys(patch).length) patchEmp(emp.id, patch, revert);
  };

  const emps = [...db.employees].sort((a, b) => a.sort_order - b.sort_order);
  return (
    <Collapsible title={open ? 'Hide employees' : 'Manage employees'} open={open} onToggle={onToggle}>
      <div className="am-empmgr">
        {emps.map((emp) => (
          <div className={'am-empmgr__row' + (emp.is_active ? '' : ' is-off')} key={emp.id}>
            {editing === emp.id ? (
              <form className="am-inlineform" onSubmit={(e) => { e.preventDefault(); saveEdit(emp); }}>
                <Input label="Name" value={ename} onChange={(e) => setEname(e.target.value)} />
                <Input label="Role" value={erole} onChange={(e) => setErole(e.target.value)} />
                <Input label="Wage/hr" inputMode="decimal" value={ewage} onChange={(e) => setEwage(e.target.value)} />
                <Button type="submit" variant="primary" size="sm">Save</Button>
                <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(null)}>Cancel</Button>
              </form>
            ) : (
              <React.Fragment>
                <span className="am-empmgr__name">{emp.name}{emp.is_active ? '' : ' (hidden)'}</span>
                <span className="am-empmgr__role">{emp.role || '—'}</span>
                <span className="am-empmgr__wage">{money(emp.wage)}/hr</span>
                <Button variant="ghost" size="sm" onClick={() => { setEditing(emp.id); setEname(emp.name); setErole(emp.role || ''); setEwage(String(emp.wage)); }}>Edit</Button>
                <Button variant="ghost" size="sm" onClick={() => patchEmp(emp.id, { is_active: !emp.is_active }, { is_active: emp.is_active })}>{emp.is_active ? 'Hide' : 'Show'}</Button>
              </React.Fragment>
            )}
          </div>
        ))}
        <form className="am-inlineform am-empmgr__add" onSubmit={(e) => { e.preventDefault(); add(); }}>
          <Input label="New employee" value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" />
          <Input label="Role" value={role} onChange={(e) => setRole(e.target.value)} placeholder="Optional" />
          <Input label="Wage/hr" inputMode="decimal" value={wage} onChange={(e) => setWage(e.target.value)} />
          <Button type="submit" variant="primary" size="sm" icon="plus">Add</Button>
        </form>
      </div>
    </Collapsible>
  );
}

/* ============================================================ DASHBOARD */
function DashboardTab({ db, mutate, save, errorToast }) {
  const { Select, Button } = DS;
  const [month, setMonth] = React.useState(() => currentMonthKey());
  const k = dashboardKpis(db, month, currentWeekNumber());

  const commitFixed = (name, amount) => {
    const prevRow = db.fixedCosts.find((f) => f.month === month && f.name === name);
    const prev = prevRow ? prevRow.amount : null;
    mutate((d) => ({
      ...d,
      fixedCosts: d.fixedCosts.some((f) => f.month === month && f.name === name)
        ? d.fixedCosts.map((f) => (f.month === month && f.name === name ? { ...f, amount } : f))
        : d.fixedCosts.concat({ id: 'tmp-' + month + name, month, name, amount }),
    }));
    save('fixed-' + month + '-' + name,
      async () => { const row = await upsertFixedCost(month, name, amount); mutate((d) => ({ ...d, fixedCosts: d.fixedCosts.map((f) => (f.month === month && f.name === name ? { ...f, id: row.id, amount: Number(row.amount) } : f)) })); },
      () => { mutate((d) => ({ ...d, fixedCosts: prev == null ? d.fixedCosts.filter((f) => !(f.month === month && f.name === name)) : d.fixedCosts.map((f) => (f.month === month && f.name === name ? { ...f, amount: prev } : f)) })); errorToast(); }
    );
  };

  // trend: weekly totals up to the last week that has any sales (min 8 wks shown)
  const allWeekly = weeklyTotals(db.sales, MAX_WEEK);
  const lastWithData = allWeekly.reduce((mx, w) => (w.total > 0 ? w.week : mx), 0);
  const trend = allWeekly.slice(0, Math.max(8, lastWithData));

  return (
    <div className="am-stack">
      <div className="am-dashtools">
        <div className="am-monthbar">
          <Select label="" value={month} onChange={(e) => setMonth(e.target.value)} options={MONTHS_2026.map((m) => ({ value: m, label: formatMonthLong(m) }))} />
        </div>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => { if (!printBusinessReport(db, { monthKey: month, weekNum: currentWeekNumber() })) errorToast('Allow pop-ups to download the report.'); }}
        >Download report</Button>
      </div>

      <div className="am-kpis">
        <div className="am-kpi am-kpi--rev"><span className="am-kpi__label">Revenue · this month</span><span className="am-kpi__val">{money(k.revenueMonth)}</span></div>
        <div className="am-kpi"><span className="am-kpi__label">Revenue · this week</span><span className="am-kpi__val">{money(k.revenueWeek)}</span></div>
        <div className="am-kpi"><span className="am-kpi__label">Net profit</span><span className={'am-kpi__val ' + (k.netProfit >= 0 ? 'am-up' : 'am-down')}>{money(k.netProfit)}</span></div>
        <div className="am-kpi"><span className="am-kpi__label">Profit margin</span><span className="am-kpi__val">{k.profitMargin == null ? '–' : pct(k.netProfit, k.revenueMonth)}</span></div>
      </div>

      <section className="am-panel">
        <h3 className="cm-label am-panel__title">Monthly expenses</h3>
        <div className="am-exprows">
          <div className="am-exprow"><span>Labour (from schedule)</span><span className="am-num">{money(k.labour)}</span></div>
          <div className="am-exprow"><span>Inventory (packaging + grocery)</span><span className="am-num">{money(k.inventoryMonth)}</span></div>
          {FIXED_COST_NAMES.map((nm) => (
            <div className="am-exprow" key={nm}>
              <span>{nm}</span>
              <NumField value={k.fixedByName[nm] || 0} onCommit={(v) => commitFixed(nm, v)} ariaLabel={nm} />
            </div>
          ))}
          <div className="am-exprow am-exprow--total"><span>Total expenses</span><span className="am-num am-strong">{money(k.totalExpenses)}</span></div>
        </div>
      </section>

      <div className="am-kpis">
        <div className="am-kpi"><span className="am-kpi__label">Prime cost %</span><span className="am-kpi__val">{k.primeCost == null ? '–' : pct(k.labour + k.inventoryMonth, k.revenueMonth)}</span></div>
        <div className="am-kpi"><span className="am-kpi__label">Labour % of revenue</span><span className="am-kpi__val">{k.labourPct == null ? '–' : pct(k.labour, k.revenueMonth)}</span></div>
        <div className="am-kpi"><span className="am-kpi__label">Food/inventory %</span><span className="am-kpi__val">{k.foodPct == null ? '–' : pct(k.inventoryMonth, k.revenueMonth)}</span></div>
        <div className="am-kpi"><span className="am-kpi__label">Fixed costs</span><span className="am-kpi__val">{money(k.fixedTotal)}</span></div>
      </div>

      <section className="am-panel">
        <h3 className="cm-label am-panel__title">Weekly revenue trend</h3>
        <LineChart data={trend.map((w) => ({ label: 'W' + w.week, value: w.total }))} />
      </section>
    </div>
  );
}

/* ============================================================ module shell */
export function BusinessModule() {
  const { Tabs, Toast } = DS;
  const [db, setDb] = React.useState(null);
  const [loadError, setLoadError] = React.useState(false);
  const [tab, setTab] = React.useState(0); // 0 dash, 1 sales, 2 expenses, 3 scheduling
  const { toast, saved, errorToast } = useToast();
  const { save, saving, savedAt } = useSaver();

  React.useEffect(() => {
    let mounted = true;
    fetchBusiness()
      .then((d) => mounted && setDb(d))
      .catch((e) => { console.warn('[business] load failed:', e); if (mounted) setLoadError(true); });
    return () => { mounted = false; };
  }, []);

  const mutate = (fn) => setDb((d) => fn(d));
  const dock = toast ? <div className="pt-toastdock"><Toast icon={toast.icon}>{toast.msg}</Toast></div> : null;

  if (loadError) {
    return (
      <div className="pt-section am-module">
        <div className="pt-empty">
          <span className="cm-aside">Couldn't load the tracker.</span>
          <span className="cm-label" style={{ color: 'var(--color-text-muted)' }}>Reload to try again — or check you're signed in.</span>
        </div>
      </div>
    );
  }
  if (!db) {
    return (
      <div className="pt-section am-module">
        <div className="pt-boot" role="status" aria-label="Loading" style={{ minHeight: '40dvh' }}>
          <span className="pt-boot__dot" /><span className="pt-boot__dot" /><span className="pt-boot__dot" />
        </div>
      </div>
    );
  }

  return (
    <div className="pt-section am-module">
      <div className="am-module__bar">
        <Tabs items={['Dashboard', 'Sales', 'Expenses', 'Scheduling']} active={tab} onChange={setTab} />
        <SavingPill saving={saving} savedAt={savedAt} />
      </div>
      {tab === 0 ? <DashboardTab db={db} mutate={mutate} save={save} errorToast={errorToast} />
        : tab === 1 ? <SalesTab db={db} mutate={mutate} save={save} saved={saved} errorToast={errorToast} />
        : tab === 2 ? <ExpensesTab db={db} mutate={mutate} save={save} saved={saved} errorToast={errorToast} />
        : <SchedulingTab db={db} mutate={mutate} save={save} saved={saved} errorToast={errorToast} />}
      {dock}
    </div>
  );
}
