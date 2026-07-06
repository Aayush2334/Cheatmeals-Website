/* Shared plumbing for the admin modules (Inventory Manager + Business Tracker).
 * Mirrors the menu editor's conventions: supabase is lazy-imported so a missing
 * env config can only affect admin; every write re-selects its rows so an
 * RLS-blocked write ("succeeds" with zero rows) surfaces as a real failure the
 * UI can revert. */

import React from 'react';

export function getSupabase() {
  return import('./supabase.js').then((m) => m.supabase);
}

/* ---------- generic re-selecting CRUD ----------
   Each throws on error OR on a zero-row result (the RLS "silent" case). */
export async function dbInsert(table, values) {
  const sb = await getSupabase();
  const { data, error } = await sb.from(table).insert(values).select();
  if (error) throw error;
  if (!data || !data.length) throw new Error('Nothing inserted — are you signed in?');
  return Array.isArray(values) ? data : data[0];
}

export async function dbUpdate(table, id, patch) {
  const sb = await getSupabase();
  const { data, error } = await sb.from(table).update(patch).eq('id', id).select();
  if (error) throw error;
  if (!data || !data.length) throw new Error('Nothing saved — are you signed in?');
  return data[0];
}

export async function dbDelete(table, id) {
  const sb = await getSupabase();
  const { data, error } = await sb.from(table).delete().eq('id', id).select();
  if (error) throw error;
  if (!data || !data.length) throw new Error('Nothing deleted — are you signed in?');
}

/* Upsert on a natural key (e.g. daily_sales.date). Returns the stored row. */
export async function dbUpsert(table, values, onConflict) {
  const sb = await getSupabase();
  const q = sb.from(table).upsert(values, onConflict ? { onConflict } : undefined).select();
  const { data, error } = await q;
  if (error) throw error;
  if (!data || !data.length) throw new Error('Nothing saved — are you signed in?');
  return data[0];
}

/* ---------- toast (same behaviour + copy voice as the menu editor) ---------- */
export function useToast() {
  const [toast, setToast] = React.useState(null);
  const timer = React.useRef(null);
  React.useEffect(() => () => clearTimeout(timer.current), []);
  const show = React.useCallback((msg, icon) => {
    clearTimeout(timer.current);
    setToast({ msg, icon });
    timer.current = setTimeout(() => setToast(null), 2200);
  }, []);
  return {
    toast,
    saved: React.useCallback(() => show('Saved', 'check'), [show]),
    errorToast: React.useCallback((msg) => show(msg || "Didn't save — try again.", 'alert'), [show]),
  };
}

/* ---------- debounced optimistic saver ----------
   For the number grids (counts, sales, expenses, shifts): the caller updates
   local state immediately, then calls save(key, writeFn). Repeated edits to the
   same key collapse to one debounced write (latest wins). `saving` drives a
   subtle indicator; `savedAt` bumps on every completed flush for a "Saved" pulse.
   On failure onErr fires so the caller can revert + toast. */
export function useSaver(delay = 600) {
  const timers = React.useRef({});
  const [saving, setSaving] = React.useState(0);
  const [savedAt, setSavedAt] = React.useState(0);

  React.useEffect(
    () => () => { Object.values(timers.current).forEach((e) => clearTimeout(e.id)); },
    []
  );

  const flush = React.useCallback((key) => {
    const entry = timers.current[key];
    if (!entry) return;
    delete timers.current[key];
    setSaving((n) => n + 1);
    Promise.resolve()
      .then(entry.fn)
      .then(() => { if (entry.onOk) entry.onOk(); })
      .catch((e) => { console.warn('[admin] save failed:', e); if (entry.onErr) entry.onErr(e); })
      .finally(() => {
        setSaving((n) => Math.max(0, n - 1));
        setSavedAt(Date.now());
      });
  }, []);

  const save = React.useCallback((key, fn, onErr, onOk) => {
    const existing = timers.current[key];
    if (existing) clearTimeout(existing.id);
    timers.current[key] = { fn, onErr, onOk, id: setTimeout(() => flush(key), delay) };
  }, [flush, delay]);

  return { save, saving: saving > 0, savedAt };
}

/* Parse a free-typed number field into a number or null (blank / garbage). */
export function parseNum(raw) {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (s === '') return null;
  const n = Number(s.replace(/[^0-9.\-]/g, ''));
  return Number.isFinite(n) ? n : null;
}

/* Money formatter — "$1,234.50". null/blank -> "$0.00". */
export function money(n) {
  const v = Number(n) || 0;
  return '$' + v.toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
/* Percent formatter guarded against divide-by-zero -> "–". */
export function pct(num, denom) {
  if (!denom) return '–';
  return (Math.round((num / denom) * 1000) / 10).toFixed(1) + '%';
}
/* Trim trailing zeros off inventory counts: 0.5, 12, 1.25. */
export function niceNum(n) {
  if (n == null) return '';
  return String(Math.round(Number(n) * 100) / 100);
}
