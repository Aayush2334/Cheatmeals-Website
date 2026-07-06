/* Data layer for the Inventory Manager. Fetch + re-selecting CRUD over
 * inventory_locations / inventory_items. Order Count is DERIVED here, never
 * stored. */

import { getSupabase, dbInsert, dbUpdate, dbDelete } from './adminShared.js';

const ITEM_COLS = 'id,location_id,name,unit,present_count,min_count,max_count,notes,is_active,sort_order,updated_at';

export async function fetchInventory() {
  const sb = await getSupabase();
  const [locs, items] = await Promise.all([
    sb.from('inventory_locations').select('id,name,sort_order').order('sort_order').order('name'),
    sb.from('inventory_items').select(ITEM_COLS).order('sort_order').order('name'),
  ]);
  if (locs.error) throw locs.error;
  if (items.error) throw items.error;
  return {
    locations: locs.data,
    items: items.data.map(normItem),
  };
}

function normItem(r) {
  const num = (v) => (v === null || v === undefined ? null : Number(v));
  return {
    ...r,
    present_count: num(r.present_count),
    min_count: num(r.min_count),
    max_count: num(r.max_count),
  };
}

/* Order Count: if present < min, order up to max (max - present); else none.
 * Any missing min/max/present -> no suggested order (returns null). */
export function orderCount(item) {
  const { present_count: p, min_count: mn, max_count: mx } = item;
  if (p == null || mn == null || mx == null) return null;
  if (p >= mn) return null;
  const order = mx - p;
  return order > 0 ? order : null;
}
export function needsOrder(item) {
  return orderCount(item) != null;
}

/* ---------- items ---------- */
export async function insertItem(values) {
  const row = await dbInsert('inventory_items', values);
  return normItem(row);
}
export async function updateItem(id, patch) {
  const row = await dbUpdate('inventory_items', id, patch);
  return normItem(row);
}
export async function deleteItem(id) {
  return dbDelete('inventory_items', id);
}

/* Reset present counts to null for a fresh count. Scope: a location id, or
 * 'all'. Bulk update returns the affected rows (RLS-safe check upstream). */
export async function resetCounts(scope) {
  const sb = await getSupabase();
  let q = sb.from('inventory_items').update({ present_count: null });
  if (scope !== 'all') q = q.eq('location_id', scope);
  else q = q.not('id', 'is', null); // update-all needs a filter
  const { data, error } = await q.select('id');
  if (error) throw error;
  return data || [];
}

/* ---------- locations ---------- */
export async function insertLocation(name, sortOrder) {
  return dbInsert('inventory_locations', { name, sort_order: sortOrder });
}
export async function updateLocation(id, patch) {
  return dbUpdate('inventory_locations', id, patch);
}
export async function deleteLocation(id) {
  return dbDelete('inventory_locations', id);
}
