import React from 'react';
import {
  fetchInventory, orderCount, needsOrder,
  insertItem, updateItem, deleteItem, resetCounts,
  insertLocation, updateLocation, deleteLocation,
} from '../../../lib/inventoryData.js';
import { useToast, useSaver, parseNum, niceNum } from '../../../lib/adminShared.js';
import { SavingPill } from '../AdminShell.jsx';

const DS = window.CheatMealsDesignSystem_e4e564;

/* ============================================================ helpers */
function fmtUpdated(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const time = d.toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit' });
  if (sameDay) return 'Updated ' + time;
  return 'Updated ' + d.toLocaleDateString('en-CA', { month: 'short', day: 'numeric' });
}

function itemMatches(it, q) {
  if (!q) return true;
  const s = q.toLowerCase();
  return (
    it.name.toLowerCase().includes(s) ||
    (it.unit && it.unit.toLowerCase().includes(s)) ||
    (it.notes && it.notes.toLowerCase().includes(s))
  );
}

/* ============================================================ count control
   Stepper + free numeric entry. Keeps its own text while focused so decimals
   type cleanly; commits a parsed number (or null when cleared) on every edit. */
function CountControl({ value, onCommit }) {
  const [text, setText] = React.useState(() => (value == null ? '' : niceNum(value)));
  const editing = React.useRef(false);
  React.useEffect(() => {
    if (!editing.current) setText(value == null ? '' : niceNum(value));
  }, [value]);

  const bump = (delta) => {
    const base = value == null ? 0 : value;
    const next = Math.max(0, Math.round((base + delta) * 100) / 100);
    setText(niceNum(next));
    onCommit(next);
  };

  return (
    <div className="am-count">
      <button type="button" className="am-count__btn" aria-label="Decrease count" onClick={() => bump(-1)}>−</button>
      <input
        className="am-count__field"
        inputMode="decimal"
        aria-label="Present count"
        value={text}
        onFocus={() => { editing.current = true; }}
        onBlur={() => { editing.current = false; const v = text.trim(); onCommit(v === '' ? null : parseNum(v)); }}
        onChange={(e) => { setText(e.target.value); const v = e.target.value.trim(); onCommit(v === '' ? null : parseNum(v)); }}
      />
      <button type="button" className="am-count__btn" aria-label="Increase count" onClick={() => bump(1)}>＋</button>
    </div>
  );
}

/* ============================================================ count row */
function CountRow({ item, onCommit }) {
  const order = orderCount(item);
  const range = [item.min_count, item.max_count].some((v) => v != null)
    ? 'min ' + (item.min_count == null ? '—' : niceNum(item.min_count)) + ' · max ' + (item.max_count == null ? '—' : niceNum(item.max_count))
    : null;
  return (
    <div className={'am-item' + (needsOrder(item) ? ' am-item--order' : '')}>
      <div className="am-item__main">
        <span className="am-item__name">{item.name}</span>
        <span className="am-item__meta">
          {item.unit ? <span>{item.unit}</span> : null}
          {range ? <span>{range}</span> : null}
          {item.updated_at ? <span className="am-item__stamp">{fmtUpdated(item.updated_at)}</span> : null}
        </span>
        {item.notes ? <span className="am-item__note">{item.notes}</span> : null}
      </div>
      <div className="am-item__right">
        {order != null ? <span className="am-badge am-badge--order">order {niceNum(order)}</span> : null}
        <CountControl value={item.present_count} onCommit={onCommit} />
      </div>
    </div>
  );
}

/* ============================================================ count view */
function CountView({ db, query, save, mutateItems, errorToast }) {
  const [collapsed, setCollapsed] = React.useState(() => new Set());
  const toggle = (id) => setCollapsed((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });

  const commit = (item, next) => {
    const prev = item.present_count;
    mutateItems((list) => list.map((x) => (x.id === item.id ? { ...x, present_count: next } : x)));
    save(
      item.id,
      async () => {
        await updateItem(item.id, { present_count: next });
        mutateItems((list) => list.map((x) => (x.id === item.id ? { ...x, updated_at: new Date().toISOString() } : x)));
      },
      () => { mutateItems((list) => list.map((x) => (x.id === item.id ? { ...x, present_count: prev } : x))); errorToast(); }
    );
  };

  const locsWithItems = db.locations
    .map((loc) => ({ loc, items: db.items.filter((i) => i.location_id === loc.id && i.is_active && itemMatches(i, query)) }))
    .filter((g) => g.items.length || !query);

  return (
    <div className="am-stack">
      {locsWithItems.map(({ loc, items }) => {
        const orders = items.filter(needsOrder).length;
        const isOpen = !collapsed.has(loc.id);
        return (
          <section className="am-group" key={loc.id}>
            <button type="button" className="am-group__head" aria-expanded={isOpen} onClick={() => toggle(loc.id)}>
              <span className="am-group__title">{loc.name}</span>
              <span className="am-group__meta">
                {orders ? <span className="am-badge am-badge--order">{orders} to order</span> : null}
                <span className="cm-label">{items.length}</span>
                <span className="am-group__chev" aria-hidden="true">{isOpen ? '▾' : '▸'}</span>
              </span>
            </button>
            {isOpen ? (
              <div className="am-group__body">
                {items.length ? items.map((it) => (
                  <CountRow key={it.id} item={it} onCommit={(next) => commit(it, next)} />
                )) : <p className="cm-aside am-empty">No matches here.</p>}
              </div>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}

/* ============================================================ shopping list */
function ShoppingView({ db, errorToast, saved }) {
  const [ticked, setTicked] = React.useState(() => new Set());
  const groups = db.locations
    .map((loc) => ({
      loc,
      items: db.items
        .filter((i) => i.location_id === loc.id && i.is_active && needsOrder(i))
        .map((i) => ({ ...i, order: orderCount(i) })),
    }))
    .filter((g) => g.items.length);

  const total = groups.reduce((n, g) => n + g.items.length, 0);
  const toggle = (id) => setTicked((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });

  const copyList = async () => {
    const lines = ['CheatMeals — shopping list', ''];
    for (const g of groups) {
      lines.push(g.loc.name.toUpperCase());
      for (const it of g.items) {
        lines.push('  [ ] ' + it.name + ' — ' + niceNum(it.order) + (it.unit ? ' (' + it.unit + ')' : ''));
      }
      lines.push('');
    }
    try {
      await navigator.clipboard.writeText(lines.join('\n').trim());
      saved && saved();
    } catch (e) {
      errorToast("Couldn't copy — long-press to select instead.");
    }
  };

  if (!total) {
    return (
      <div className="pt-empty">
        <span className="cm-aside">Nothing to order right now.</span>
        <span className="cm-label" style={{ color: 'var(--color-text-muted)' }}>Everything is at or above its minimum.</span>
      </div>
    );
  }

  return (
    <div className="am-stack">
      <div className="am-toolbar">
        <span className="cm-label">{total} item{total === 1 ? '' : 's'} to buy</span>
        <button type="button" className="am-btn am-btn--secondary" onClick={copyList}>Copy list</button>
      </div>
      {groups.map(({ loc, items }) => (
        <section className="am-group" key={loc.id}>
          <div className="am-group__head am-group__head--static">
            <span className="am-group__title">{loc.name}</span>
            <span className="cm-label">{items.length}</span>
          </div>
          <div className="am-group__body">
            {items.map((it) => {
              const done = ticked.has(it.id);
              return (
                <label className={'am-shop' + (done ? ' am-shop--done' : '')} key={it.id}>
                  <input type="checkbox" checked={done} onChange={() => toggle(it.id)} />
                  <span className="am-shop__name">{it.name}{it.unit ? <span className="am-shop__unit"> · {it.unit}</span> : null}</span>
                  <span className="am-shop__qty am-badge am-badge--order">{niceNum(it.order)}</span>
                </label>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

/* ============================================================ item editor (manage) */
function ItemEditor({ item, locationId, nextSort, onDone, saved, errorToast }) {
  const { Input, Textarea, Toggle, Button } = DS;
  const isNew = !item;
  const [name, setName] = React.useState(item ? item.name : '');
  const [unit, setUnit] = React.useState((item && item.unit) || '');
  const [min, setMin] = React.useState(item && item.min_count != null ? String(item.min_count) : '');
  const [max, setMax] = React.useState(item && item.max_count != null ? String(item.max_count) : '');
  const [notes, setNotes] = React.useState((item && item.notes) || '');
  const [active, setActive] = React.useState(item ? item.is_active : true);
  const [busy, setBusy] = React.useState(false);

  const save = async () => {
    if (!name.trim()) { errorToast('Name the item first.'); return; }
    setBusy(true);
    const patch = {
      name: name.trim(),
      unit: unit.trim() || null,
      min_count: min.trim() === '' ? null : parseNum(min),
      max_count: max.trim() === '' ? null : parseNum(max),
      notes: notes.trim() || null,
      is_active: active,
    };
    try {
      const row = isNew
        ? await insertItem({ ...patch, location_id: locationId, sort_order: nextSort })
        : await updateItem(item.id, patch);
      saved();
      onDone(true, row);
    } catch (e) {
      errorToast(/duplicate|unique/i.test(String(e && e.message)) ? 'That item already exists here.' : undefined);
      setBusy(false);
    }
  };

  return (
    <div className="am-editcard">
      <Input label="Item name" value={name} onChange={(e) => setName(e.target.value)} />
      <Input label="Unit" value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="e.g. Pack of 16, 1 L, Block" />
      <div className="am-editcard__row">
        <Input label="Min" inputMode="decimal" value={min} onChange={(e) => setMin(e.target.value)} />
        <Input label="Max" inputMode="decimal" value={max} onChange={(e) => setMax(e.target.value)} />
      </div>
      <Textarea label="Notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional" />
      <Toggle label="Active (uncheck to hide seasonal items)" checked={active} onChange={setActive} />
      <div className="am-editcard__actions">
        {!isNew ? (
          <Button variant="ghost" onClick={() => onDone('delete')} disabled={busy}>Delete</Button>
        ) : null}
        <Button variant="ghost" onClick={() => onDone(false)} disabled={busy}>Cancel</Button>
        <Button variant="primary" onClick={save} disabled={busy}>Save</Button>
      </div>
    </div>
  );
}

/* ============================================================ manage view */
function ManageView({ db, mutateItems, mutateLocations, saved, errorToast }) {
  const { Input, Button, Modal } = DS;
  const [activeLoc, setActiveLoc] = React.useState(() => (db.locations[0] ? db.locations[0].id : null));
  const [editingId, setEditingId] = React.useState(null);
  const [adding, setAdding] = React.useState(false);
  const [newLoc, setNewLoc] = React.useState('');
  const [renaming, setRenaming] = React.useState(null);
  const [renameVal, setRenameVal] = React.useState('');
  const [confirmItem, setConfirmItem] = React.useState(null);
  const [confirmLoc, setConfirmLoc] = React.useState(null);
  const [resetScope, setResetScope] = React.useState(null); // locationId | 'all'
  const [busy, setBusy] = React.useState(false);

  const locs = [...db.locations].sort((a, b) => a.sort_order - b.sort_order);
  const loc = locs.find((l) => l.id === activeLoc) || locs[0];
  const items = loc ? db.items.filter((i) => i.location_id === loc.id).sort((a, b) => a.sort_order - b.sort_order) : [];
  const nextSort = items.length ? Math.max(...items.map((i) => i.sort_order)) + 1 : 1;

  /* ---- locations ---- */
  const addLocation = async () => {
    const name = newLoc.trim();
    if (!name) return;
    const sort = locs.length ? Math.max(...locs.map((l) => l.sort_order)) + 1 : 1;
    try {
      const row = await insertLocation(name, sort);
      mutateLocations((l) => l.concat(row));
      setNewLoc('');
      setActiveLoc(row.id);
      saved();
    } catch (e) {
      errorToast(/duplicate|unique/i.test(String(e && e.message)) ? 'That location already exists.' : undefined);
    }
  };
  const renameLocation = async (id) => {
    const name = renameVal.trim();
    setRenaming(null);
    const before = locs.find((l) => l.id === id);
    if (!name || !before || name === before.name) return;
    mutateLocations((l) => l.map((x) => (x.id === id ? { ...x, name } : x)));
    try { await updateLocation(id, { name }); saved(); }
    catch (e) { mutateLocations((l) => l.map((x) => (x.id === id ? { ...x, name: before.name } : x))); errorToast(); }
  };
  const moveLocation = async (id, dir) => {
    const idx = locs.findIndex((l) => l.id === id);
    const j = idx + dir;
    if (j < 0 || j >= locs.length) return;
    const a = locs[idx], b = locs[j];
    mutateLocations((l) => l.map((x) => (x.id === a.id ? { ...x, sort_order: b.sort_order } : x.id === b.id ? { ...x, sort_order: a.sort_order } : x)));
    try { await Promise.all([updateLocation(a.id, { sort_order: b.sort_order }), updateLocation(b.id, { sort_order: a.sort_order })]); saved(); }
    catch (e) { mutateLocations((l) => l.map((x) => (x.id === a.id ? { ...x, sort_order: a.sort_order } : x.id === b.id ? { ...x, sort_order: b.sort_order } : x))); errorToast(); }
  };
  const doDeleteLocation = async (id) => {
    setBusy(true);
    try {
      await deleteLocation(id);
      mutateLocations((l) => l.filter((x) => x.id !== id));
      mutateItems((list) => list.filter((i) => i.location_id !== id));
      if (activeLoc === id) setActiveLoc((locs.find((l) => l.id !== id) || {}).id || null);
      setConfirmLoc(null);
      saved();
    } catch (e) { errorToast("Couldn't delete — try again."); }
    finally { setBusy(false); }
  };

  /* ---- items ---- */
  const moveItem = async (id, dir) => {
    const idx = items.findIndex((i) => i.id === id);
    const j = idx + dir;
    if (j < 0 || j >= items.length) return;
    const a = items[idx], b = items[j];
    mutateItems((list) => list.map((x) => (x.id === a.id ? { ...x, sort_order: b.sort_order } : x.id === b.id ? { ...x, sort_order: a.sort_order } : x)));
    try { await Promise.all([updateItem(a.id, { sort_order: b.sort_order }), updateItem(b.id, { sort_order: a.sort_order })]); saved(); }
    catch (e) { mutateItems((list) => list.map((x) => (x.id === a.id ? { ...x, sort_order: a.sort_order } : x.id === b.id ? { ...x, sort_order: b.sort_order } : x))); errorToast(); }
  };
  const doDeleteItem = async (it) => {
    setBusy(true);
    try {
      await deleteItem(it.id);
      mutateItems((list) => list.filter((x) => x.id !== it.id));
      setConfirmItem(null);
      setEditingId(null);
      saved();
    } catch (e) { errorToast("Couldn't delete — try again."); }
    finally { setBusy(false); }
  };
  const doReset = async () => {
    const scope = resetScope;
    setResetScope(null);
    setBusy(true);
    const affected = scope === 'all' ? db.items : db.items.filter((i) => i.location_id === scope);
    const prev = new Map(affected.map((i) => [i.id, i.present_count]));
    mutateItems((list) => list.map((x) => (prev.has(x.id) ? { ...x, present_count: null } : x)));
    try { await resetCounts(scope); saved(); }
    catch (e) { mutateItems((list) => list.map((x) => (prev.has(x.id) ? { ...x, present_count: prev.get(x.id) } : x))); errorToast(); }
    finally { setBusy(false); }
  };

  return (
    <div className="am-stack">
      {/* location manager */}
      <div className="am-locmgr">
        {locs.map((l, i) => (
          <div className="am-locrow" key={l.id}>
            {renaming === l.id ? (
              <form className="am-locrow__rename" onSubmit={(e) => { e.preventDefault(); renameLocation(l.id); }}>
                <Input label="Location name" value={renameVal} onChange={(e) => setRenameVal(e.target.value)} />
                <Button type="submit" variant="primary" size="sm">Save</Button>
                <Button type="button" variant="ghost" size="sm" onClick={() => setRenaming(null)}>Cancel</Button>
              </form>
            ) : (
              <React.Fragment>
                <button
                  type="button"
                  className={'am-locrow__name' + (loc && loc.id === l.id ? ' is-active' : '')}
                  onClick={() => { setActiveLoc(l.id); setEditingId(null); setAdding(false); }}
                >
                  {l.name}
                </button>
                <div className="am-locrow__actions">
                  <Button variant="ghost" size="sm" disabled={i === 0} onClick={() => moveLocation(l.id, -1)} aria-label="Move up">↑</Button>
                  <Button variant="ghost" size="sm" disabled={i === locs.length - 1} onClick={() => moveLocation(l.id, 1)} aria-label="Move down">↓</Button>
                  <Button variant="ghost" size="sm" onClick={() => { setRenaming(l.id); setRenameVal(l.name); }}>Rename</Button>
                  <Button variant="ghost" size="sm" disabled={locs.length <= 1} onClick={() => setConfirmLoc(l.id)}>Delete</Button>
                </div>
              </React.Fragment>
            )}
          </div>
        ))}
        <form className="am-locmgr__add" onSubmit={(e) => { e.preventDefault(); addLocation(); }}>
          <Input label="New location" value={newLoc} onChange={(e) => setNewLoc(e.target.value)} placeholder="e.g. Superstore" />
          <Button type="submit" variant="primary" size="sm" icon="plus">Add location</Button>
        </form>
      </div>

      {/* items for the active location */}
      {loc ? (
        <section className="am-group">
          <div className="am-group__head am-group__head--static">
            <span className="am-group__title">{loc.name} · {items.length}</span>
            <div className="am-group__meta">
              <Button variant="ghost" size="sm" onClick={() => setResetScope(loc.id)}>Reset counts</Button>
              <Button variant="secondary" size="sm" icon="plus" onClick={() => { setAdding(true); setEditingId(null); }}>Add item</Button>
            </div>
          </div>
          <div className="am-group__body">
            {adding ? (
              <ItemEditor
                item={null}
                locationId={loc.id}
                nextSort={nextSort}
                saved={saved}
                errorToast={errorToast}
                onDone={(res, row) => { setAdding(false); if (res === true && row) mutateItems((list) => list.concat(row)); }}
              />
            ) : null}
            {items.map((it, i) =>
              editingId === it.id ? (
                <ItemEditor
                  key={it.id}
                  item={it}
                  saved={saved}
                  errorToast={errorToast}
                  onDone={(res, row) => {
                    if (res === 'delete') { setConfirmItem(it); return; }
                    setEditingId(null);
                    if (res === true && row) mutateItems((list) => list.map((x) => (x.id === it.id ? { ...x, ...row } : x)));
                  }}
                />
              ) : (
                <div className="am-manage-row" key={it.id}>
                  <div className="am-manage-row__main">
                    <span className={'am-item__name' + (it.is_active ? '' : ' am-item__name--off')}>{it.name}</span>
                    <span className="am-item__meta">
                      {it.unit ? <span>{it.unit}</span> : null}
                      <span>min {it.min_count == null ? '—' : niceNum(it.min_count)} · max {it.max_count == null ? '—' : niceNum(it.max_count)}</span>
                      {!it.is_active ? <span className="am-item__stamp">hidden</span> : null}
                    </span>
                  </div>
                  <div className="am-manage-row__actions">
                    <Button variant="ghost" size="sm" disabled={i === 0} onClick={() => moveItem(it.id, -1)} aria-label="Move up">↑</Button>
                    <Button variant="ghost" size="sm" disabled={i === items.length - 1} onClick={() => moveItem(it.id, 1)} aria-label="Move down">↓</Button>
                    <Button variant="ghost" size="sm" onClick={() => { setEditingId(it.id); setAdding(false); }}>Edit</Button>
                  </div>
                </div>
              )
            )}
            {!items.length && !adding ? <p className="cm-aside am-empty">No items here yet.</p> : null}
          </div>
        </section>
      ) : null}

      <div className="am-dangerzone">
        <Button variant="ghost" size="sm" onClick={() => setResetScope('all')}>Reset ALL counts</Button>
      </div>

      <Modal
        open={!!confirmItem}
        title="Delete this item?"
        onClose={() => setConfirmItem(null)}
        actions={
          <React.Fragment>
            <Button variant="ghost" onClick={() => setConfirmItem(null)} disabled={busy}>Keep it</Button>
            <Button variant="primary" onClick={() => doDeleteItem(confirmItem)} disabled={busy}>Delete</Button>
          </React.Fragment>
        }
      >
        <p style={{ margin: 0 }}>{(confirmItem && confirmItem.name) || 'This item'} is removed for good. To hide a seasonal item instead, uncheck Active.</p>
      </Modal>

      <Modal
        open={!!confirmLoc}
        title="Delete this location?"
        onClose={() => setConfirmLoc(null)}
        actions={
          <React.Fragment>
            <Button variant="ghost" onClick={() => setConfirmLoc(null)} disabled={busy}>Keep it</Button>
            <Button variant="primary" onClick={() => doDeleteLocation(confirmLoc)} disabled={busy}>Delete</Button>
          </React.Fragment>
        }
      >
        <p style={{ margin: 0 }}>{(locs.find((l) => l.id === confirmLoc) || {}).name || 'This location'} and all of its items are removed. No undo.</p>
      </Modal>

      <Modal
        open={!!resetScope}
        title="Reset counts?"
        onClose={() => setResetScope(null)}
        actions={
          <React.Fragment>
            <Button variant="ghost" onClick={() => setResetScope(null)} disabled={busy}>Cancel</Button>
            <Button variant="primary" onClick={doReset} disabled={busy}>Reset</Button>
          </React.Fragment>
        }
      >
        <p style={{ margin: 0 }}>
          Clears the present count {resetScope === 'all' ? 'for every item' : 'for ' + ((locs.find((l) => l.id === resetScope) || {}).name || 'this location')} so you can start a fresh count. Min/max and items stay.
        </p>
      </Modal>
    </div>
  );
}

/* ============================================================ module */
export function InventoryModule() {
  const { Tabs, Toast, Input } = DS;
  const [db, setDb] = React.useState(null);
  const [loadError, setLoadError] = React.useState(false);
  const [view, setView] = React.useState(0); // 0 count, 1 shopping, 2 manage
  const [query, setQuery] = React.useState('');
  const { toast, saved, errorToast } = useToast();
  const { save, saving, savedAt } = useSaver();

  React.useEffect(() => {
    let mounted = true;
    fetchInventory()
      .then((d) => mounted && setDb(d))
      .catch((e) => { console.warn('[inventory] load failed:', e); if (mounted) setLoadError(true); });
    return () => { mounted = false; };
  }, []);

  const mutateItems = (fn) => setDb((d) => ({ ...d, items: fn(d.items) }));
  const mutateLocations = (fn) => setDb((d) => ({ ...d, locations: fn(d.locations) }));

  const dock = toast ? <div className="pt-toastdock"><Toast icon={toast.icon}>{toast.msg}</Toast></div> : null;

  if (loadError) {
    return (
      <div className="pt-section am-module">
        <div className="pt-empty">
          <span className="cm-aside">Couldn't load inventory.</span>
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
        <Tabs items={['Count', 'Shopping list', 'Manage']} active={view} onChange={setView} />
        <SavingPill saving={saving} savedAt={savedAt} />
      </div>
      {view !== 1 ? (
        <div className="am-search">
          <Input label="" placeholder="Search items…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search items" />
        </div>
      ) : null}
      {view === 0 ? (
        <CountView db={db} query={query} save={save} mutateItems={mutateItems} errorToast={errorToast} />
      ) : view === 1 ? (
        <ShoppingView db={db} errorToast={errorToast} saved={saved} />
      ) : (
        <ManageView db={db} mutateItems={mutateItems} mutateLocations={mutateLocations} saved={saved} errorToast={errorToast} />
      )}
      {dock}
    </div>
  );
}
