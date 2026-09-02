import React from 'react';
import { Screen } from '../shared/Screen.jsx';
import { Logo } from '../shared/Logo.jsx';
import { ensureIndicFonts } from '../../lib/indicFonts.js';
import { invalidate } from '../../lib/cache.js';
import { AdminShell, sectionForPath, pathForSection } from './AdminShell.jsx';
import { InventoryModule } from './inventory/InventoryModule.jsx';
import { BusinessModule } from './business/BusinessModule.jsx';

const DS = window.CheatMealsDesignSystem_e4e564;

/* Languages the owner can author jokes in — the subset that's fully wired
   end-to-end (label + font + public-page rendering), mirroring the public
   /jokes page's supported set. The DB check allows more codes; adding one
   here, plus a matching entry on the public page and an @font-face in
   tokens/fonts-indic.css, lights it up everywhere. `script` drives the
   [data-indic] font mapping so Devanagari (and future scripts) render in
   the row list and the entry field, not as tofu. */
const JOKE_LANGS = [
  { code: 'en', label: 'English' },
  { code: 'hi', label: 'Hindi', script: 'devanagari' },
];
const scriptFor = (code) => (JOKE_LANGS.find((l) => l.code === code) || {}).script;

/* Auth plumbing — supabase is imported lazily so a missing env config
   can only ever affect the admin screens, never the public site. */
function getSupabase() {
  return import('../../lib/supabase.js').then((m) => m.supabase);
}

/* Session state for the /admin route guard: resolves the persisted
   session on mount, then tracks sign-in/sign-out events. */
export function useAdminSession() {
  const [state, setState] = React.useState({ loading: true, session: null });
  React.useEffect(() => {
    let mounted = true;
    let sub = null;
    getSupabase()
      .then((sb) => {
        if (!mounted) return;
        sb.auth.getSession().then(({ data: d }) => {
          if (mounted) setState({ loading: false, session: d.session });
        });
        sub = sb.auth.onAuthStateChange((_evt, session) => {
          if (mounted) setState({ loading: false, session });
        }).data.subscription;
      })
      .catch(() => {
        if (mounted) setState({ loading: false, session: null });
      });
    return () => {
      mounted = false;
      if (sub) sub.unsubscribe();
    };
  }, []);
  return state;
}

/* Route entry for /admin* — lazy-loaded as its own chunk from App. Owns the
   session guard and, once signed in, the top-level section routing (Menu
   Editor · Inventory · Business) inside the shared AdminShell. The three
   sections deep-link to /admin, /admin/inventory, /admin/business without a
   router: the section is reflected into the URL and back/forward is honoured. */
export function AdminApp({ mobile = true }) {
  const { loading, session } = useAdminSession();
  const [section, setSection] = React.useState(() => sectionForPath(window.location.pathname));

  React.useEffect(() => {
    const onPop = () => setSection(sectionForPath(window.location.pathname));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigate = React.useCallback((key) => {
    const path = pathForSection(key);
    if (window.location.pathname !== path) window.history.pushState({}, '', path);
    setSection(key);
  }, []);

  const signOut = React.useCallback(async () => {
    try {
      const sb = await getSupabase();
      await sb.auth.signOut();
    } catch (e) {
      console.warn('[admin] sign-out failed:', e);
    }
  }, []);

  if (loading) {
    return (
      <div className="pt-boot" role="status" aria-label="Loading">
        <span className="pt-boot__dot" /><span className="pt-boot__dot" /><span className="pt-boot__dot" />
      </div>
    );
  }
  if (!session) return <AdminLogin mobile={mobile} />;

  return (
    <AdminShell mobile={mobile} active={section} onNavigate={navigate} onSignOut={signOut}>
      {section === 'inventory' ? (
        <InventoryModule mobile={mobile} />
      ) : section === 'business' ? (
        <BusinessModule mobile={mobile} />
      ) : (
        <MenuEditor mobile={mobile} />
      )}
    </AdminShell>
  );
}

/* ============================================================ login */
export function AdminLogin({ mobile = true }) {
  const { Input, Button } = DS;
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [error, setError] = React.useState(null);
  const [busy, setBusy] = React.useState(false);

  const signIn = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const sb = await getSupabase();
      const { error: err } = await sb.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (err) setError('Not the secret recipe. Try again.');
      /* success: onAuthStateChange flips the route guard to the editor */
    } catch (e) {
      setError("Kitchen's offline — try again in a minute.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen mobile={mobile} label="Admin — login">
      <div className="pt-login">
        <Logo variant="icon" height={88} counter="var(--color-bg)" label="CheatMeals" />
        <h1 className="cm-display" style={{ margin: 0, fontSize: 'var(--text-3xl)' }}>ADMIN</h1>
        <form
          className="pt-login__card"
          onSubmit={(e) => { e.preventDefault(); signIn(); }}
        >
          <Input
            label="Email"
            type="email"
            inputMode="email"
            placeholder="you@cheatmeals.ca"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="username"
          />
          <Input
            label="Password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            error={error || undefined}
            autoComplete="current-password"
          />
          <Button type="submit" variant="primary" size="lg" disabled={busy}>Sign In</Button>
        </form>
        <span className="cm-label" style={{ color: 'var(--color-text-muted)' }}>Staff only · cheatmeals.ca/admin</span>
      </div>
    </Screen>
  );
}

/* ============================================================ db ops
   Every write re-selects the affected rows: with RLS, an unauthorized
   write "succeeds" with zero rows — that must surface as a failure so
   the UI can revert and show the error toast. */
async function dbUpdateItem(id, patch) {
  const sb = await getSupabase();
  const { data, error } = await sb.from('items').update(patch).eq('id', id).select();
  if (error) throw error;
  if (!data || !data.length) throw new Error('No row updated — are you signed in?');
  return data[0];
}

async function dbInsertItem(values) {
  const sb = await getSupabase();
  const { data, error } = await sb.from('items').insert(values).select();
  if (error) throw error;
  if (!data || !data.length) throw new Error('No row inserted — are you signed in?');
  return data[0];
}

async function dbDeleteItem(id) {
  const sb = await getSupabase();
  const { data, error } = await sb.from('items').delete().eq('id', id).select();
  if (error) throw error;
  if (!data || !data.length) throw new Error('No row deleted — are you signed in?');
}

async function dbInsertJoke(values) {
  const sb = await getSupabase();
  const { data, error } = await sb.from('jokes').insert(values).select();
  if (error) throw error;
  if (!data || !data.length) throw new Error('No joke added — are you signed in?');
  invalidate('cm-jokes'); // the owner's next /jokes view refetches instead of serving the 24h cache
  return data[0];
}

async function dbUpdateJoke(id, patch) {
  const sb = await getSupabase();
  const { data, error } = await sb.from('jokes').update(patch).eq('id', id).select();
  if (error) throw error;
  if (!data || !data.length) throw new Error('No joke saved — are you signed in?');
  invalidate('cm-jokes');
  return data[0];
}

async function dbDeleteJoke(id) {
  const sb = await getSupabase();
  const { data, error } = await sb.from('jokes').delete().eq('id', id).select();
  if (error) throw error;
  if (!data || !data.length) throw new Error('No joke deleted — are you signed in?');
  invalidate('cm-jokes');
}

async function dbUpdateCategoryNote(id, note) {
  const sb = await getSupabase();
  const { data, error } = await sb.from('categories').update({ note }).eq('id', id).select();
  if (error) throw error;
  if (!data || !data.length) throw new Error('No row updated — are you signed in?');
}

/* categories.slug is NOT NULL, unique, and must match ^[a-z0-9-]+$ — derive it
   from the name so the owner never has to think about it. */
function slugify(name) {
  return String(name)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

async function dbInsertCategory(values) {
  const sb = await getSupabase();
  const { data, error } = await sb.from('categories').insert(values).select();
  if (error) throw error;
  if (!data || !data.length) throw new Error('No category added — are you signed in?');
  return data[0];
}

async function dbUpdateCategory(id, patch) {
  const sb = await getSupabase();
  const { data, error } = await sb.from('categories').update(patch).eq('id', id).select();
  if (error) throw error;
  if (!data || !data.length) throw new Error('No category saved — are you signed in?');
  return data[0];
}

async function dbDeleteCategory(id) {
  const sb = await getSupabase();
  const { data, error } = await sb.from('categories').delete().eq('id', id).select();
  if (error) throw error;
  if (!data || !data.length) throw new Error('No category deleted — are you signed in?');
}

/* rename a sub-section: rewrite the section label on every item in this category
   that carries the old label. Returns the rows touched so the caller can patch
   local state. Only named sub-sections are renamable from the UI. */
async function dbRenameSection(categoryId, oldSection, newSection) {
  const sb = await getSupabase();
  const { data, error } = await sb
    .from('items')
    .update({ section: newSection })
    .eq('category_id', categoryId)
    .eq('section', oldSection)
    .select();
  if (error) throw error;
  return data || [];
}

async function dbUpsertSiteContent(key, value) {
  const sb = await getSupabase();
  const { data, error } = await sb.from('site_content').upsert({ key, value }).select();
  if (error) throw error;
  if (!data || !data.length) throw new Error('Nothing saved — are you signed in?');
}

/* ---------- photo pipeline: resize to max 1200px WebP, upload ---------- */
async function resizeToWebP(file, max = 1200) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * scale);
  const h = Math.round(bmp.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d').drawImage(bmp, 0, 0, w, h);
  bmp.close();
  /* q0.75 keeps menu photos visually clean while cutting the uploaded (and thus
     Vercel-fetched + Storage-stored) bytes vs the old 0.85. Max width stays 1200. */
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.75));
  if (!blob) throw new Error('Could not encode the photo');
  return blob;
}

async function uploadPhoto(file, itemKey) {
  const blob = await resizeToWebP(file);
  const sb = await getSupabase();
  const path = `items/${itemKey}-${Date.now()}.webp`;
  const { error } = await sb.storage
    .from('menu-photos')
    .upload(path, blob, { contentType: 'image/webp', upsert: true });
  if (error) throw error;
  return sb.storage.from('menu-photos').getPublicUrl(path).data.publicUrl;
}

/* ---------- badges jsonb <-> picker state ---------- */
function badgesToState(badges) {
  const s = { pick: false, spicy1: false, spicy2: false, jain: false };
  for (const b of badges || []) {
    if (b.kind === 'pick') s.pick = true;
    else if (b.kind === 'spicy' && b.level === 2) s.spicy2 = true;
    else if (b.kind === 'spicy') s.spicy1 = true;
    else if (b.kind === 'diet') s.jain = true;
  }
  return s;
}
function stateToBadges(s) {
  const out = [];
  if (s.pick) out.push({ kind: 'pick', label: "Chef's Pick" });
  if (s.spicy2) out.push({ kind: 'spicy', level: 2, label: 'Extra Spicy' });
  else if (s.spicy1) out.push({ kind: 'spicy', level: 1, label: 'Spicy' });
  if (s.jain) out.push({ kind: 'diet', label: 'Jain' });
  return out;
}

/* ---------- toast ---------- */
function useToast() {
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

/* ============================================================ edit card */
function EditCard({ item, section, categoryId, nextSort, existingSections = [], requireSection = false, onDone, onDeleted, onPatched, saved, errorToast }) {
  const { Input, Textarea, PriceInput, Toggle, Dropzone, Button, Badge, Modal } = DS;
  const isNew = !item;
  const sectionListId = React.useId();
  const [name, setName] = React.useState(item ? item.name : '');
  const [desc, setDesc] = React.useState((item && item.description) || '');
  const [sectionVal, setSectionVal] = React.useState(item ? (item.section || '') : (section || ''));
  const [price, setPrice] = React.useState(item ? item.price : null);
  const [badges, setBadges] = React.useState(badgesToState(item && item.badges));
  const [avail, setAvail] = React.useState(item ? item.is_available : true);
  const [photoUrl, setPhotoUrl] = React.useState((item && item.photo_url) || null);
  const [busy, setBusy] = React.useState(false);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const cardRef = React.useRef(null);

  /* The DS Modal ships role/aria-modal but no keyboard behaviour. For a
     destructive confirm we add Escape-to-close, move focus into the dialog
     on open, and restore it to the trigger on close. */
  React.useEffect(() => {
    if (!confirmDelete) return;
    const opener = document.activeElement;
    const onKey = (e) => { if (e.key === 'Escape') setConfirmDelete(false); };
    document.addEventListener('keydown', onKey);
    const focusTimer = setTimeout(() => {
      const btn = document.querySelector('.cm-modal button');
      if (btn) btn.focus();
    }, 0);
    return () => {
      document.removeEventListener('keydown', onKey);
      clearTimeout(focusTimer);
      if (opener && typeof opener.focus === 'function') opener.focus();
    };
  }, [confirmDelete]);

  const flip = (k) => setBadges({ ...badges, [k]: !badges[k] });

  const onFiles = async (files) => {
    const f = files && files[0];
    if (!f || !f.type.startsWith('image/')) return;
    setBusy(true);
    try {
      const url = await uploadPhoto(f, item ? item.id : 'new');
      setPhotoUrl(url);
      if (item) {
        await dbUpdateItem(item.id, { photo_url: url });
        if (onPatched) onPatched({ photo_url: url });
      }
      saved();
    } catch (e) {
      console.warn('[admin] photo upload failed:', e);
      errorToast("Photo didn't upload — try again.");
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    /* read the price field from the DOM so a cleared field saves null ("N/A") */
    const raw = cardRef.current.querySelector('.cm-price .cm-input').value.trim();
    const parsed = parseFloat(raw.replace(/[^0-9.]/g, ''));
    const priceVal = raw === '' || isNaN(parsed) ? null : Math.round(parsed * 100) / 100;
    if (!name.trim()) {
      errorToast('Name the burger first.');
      return;
    }
    if (requireSection && !sectionVal.trim()) {
      errorToast('Name the sub-section first.');
      return;
    }
    setBusy(true);
    const patch = {
      name: name.trim(),
      description: desc.trim() || null,
      section: sectionVal.trim() || null,
      price: priceVal,
      badges: stateToBadges(badges),
      is_available: avail,
    };
    try {
      if (isNew) {
        const row = await dbInsertItem({
          ...patch,
          category_id: categoryId,
          photo_url: photoUrl,
          sort_order: nextSort,
        });
        saved();
        onDone(true, row);
      } else {
        const row = await dbUpdateItem(item.id, patch);
        saved();
        onDone(true, row);
      }
    } catch (e) {
      console.warn('[admin] save failed:', e);
      errorToast();
      setBusy(false);
    }
  };

  const doDelete = async () => {
    setBusy(true);
    try {
      await dbDeleteItem(item.id);
      saved();
      onDeleted();
    } catch (e) {
      console.warn('[admin] delete failed:', e);
      errorToast("Couldn't delete — try again.");
      setBusy(false);
      setConfirmDelete(false);
    }
  };

  return (
    <div className="pt-editcard" ref={cardRef}>
      <Input label="Item name" value={name} onChange={(e) => setName(e.target.value)} />
      <Textarea
        label="Description"
        rows={2}
        value={desc}
        onChange={(e) => setDesc(e.target.value)}
        placeholder="Optional — or let the name do the talking"
      />
      <Input
        label="Sub-section"
        value={sectionVal}
        onChange={(e) => setSectionVal(e.target.value)}
        placeholder="Optional — e.g. Double Patty"
        list={existingSections.length ? sectionListId : undefined}
      />
      {existingSections.length ? (
        <datalist id={sectionListId}>
          {existingSections.map((s) => <option key={s} value={s} />)}
        </datalist>
      ) : null}
      <PriceInput label="Price" value={price} onChange={setPrice} />
      <div className="cm-field">
        <span className="cm-field__label">Badges</span>
        <div className="pt-badgepick" role="group" aria-label="Badge picker">
          <button type="button" aria-pressed={badges.pick} onClick={() => flip('pick')}>
            <Badge kind="pick">Chef's Pick</Badge>
          </button>
          <button type="button" aria-pressed={badges.spicy1} onClick={() => flip('spicy1')}>
            <Badge kind="spicy" level={1}>Spicy</Badge>
          </button>
          <button type="button" aria-pressed={badges.spicy2} onClick={() => flip('spicy2')}>
            <Badge kind="spicy" level={2}>Extra Spicy</Badge>
          </button>
          <button type="button" aria-pressed={badges.jain} onClick={() => flip('jain')}>
            <Badge kind="diet">Jain</Badge>
          </button>
        </div>
      </div>
      <Toggle label="Available" checked={avail} onChange={setAvail} />
      {photoUrl ? <img className="pt-editcard__photo" src={photoUrl} alt={name || 'Item photo'} loading="lazy" decoding="async" /> : null}
      <Dropzone onFiles={onFiles} hint={photoUrl ? 'Drop a new photo to replace it' : undefined} />
      <div className="pt-editcard__actions">
        {!isNew ? (
          <Button variant="ghost" onClick={() => setConfirmDelete(true)} disabled={busy}>Delete</Button>
        ) : null}
        <Button variant="ghost" onClick={() => onDone(false)} disabled={busy}>Cancel</Button>
        <Button variant="primary" onClick={save} disabled={busy}>Save</Button>
      </div>
      <Modal
        open={confirmDelete}
        title="Delete this item?"
        onClose={() => setConfirmDelete(false)}
        actions={
          <React.Fragment>
            <Button variant="ghost" onClick={() => setConfirmDelete(false)} disabled={busy}>Keep it</Button>
            <Button variant="primary" onClick={doDelete} disabled={busy}>Delete</Button>
          </React.Fragment>
        }
      >
        <p style={{ margin: 0 }}>{name || 'This item'} comes off the menu everywhere. No undo.</p>
      </Modal>
    </div>
  );
}

/* ============================================================ rows + reorder */
function groupBySection(items) {
  const order = [];
  const map = new Map();
  for (const it of items) {
    const key = it.section || '';
    if (!map.has(key)) {
      map.set(key, []);
      order.push(key);
    }
    map.get(key).push(it);
  }
  return order.map((k) => ({ title: k, items: map.get(k) }));
}

function EditorGroups({ items, categoryId, mutate, saved, errorToast }) {
  const { EditorRow, Button, Input } = DS;
  const [editingId, setEditingId] = React.useState(null);
  const [addingIn, setAddingIn] = React.useState(null); // section title or '' for unsectioned
  const [addingNew, setAddingNew] = React.useState(false); // brand-new sub-section + first item
  const [renamingSection, setRenamingSection] = React.useState(null); // section title being renamed
  const [renameVal, setRenameVal] = React.useState('');
  const [drag, setDrag] = React.useState(null); // { id, dy, rowH }
  const dragRef = React.useRef(null);

  const groups = groupBySection(items);
  const existingSections = groups.map((g) => g.title).filter(Boolean);
  const nextSort = items.length ? Math.max(...items.map((i) => i.sort_order)) + 1 : 1;

  /* Rename a sub-section by rewriting the section label on every item that
     carries it (optimistic, with revert on failure). Merging into an existing
     name is allowed — it just folds the two groups together. */
  const doRenameSection = async (oldTitle, raw) => {
    const next = raw.trim();
    setRenamingSection(null);
    if (!next || next === oldTitle) return;
    const affected = items.filter((i) => (i.section || '') === oldTitle).map((i) => i.id);
    mutate((list) => list.map((x) => (affected.includes(x.id) ? { ...x, section: next } : x)));
    try {
      await dbRenameSection(categoryId, oldTitle, next);
      saved();
    } catch (e) {
      console.warn('[admin] section rename failed:', e);
      /* only revert rows still holding `next`, so a concurrent edit isn't stomped */
      mutate((list) => list.map((x) => (affected.includes(x.id) && x.section === next ? { ...x, section: oldTitle } : x)));
      errorToast();
    }
  };

  const toggleAvail = async (it, v) => {
    mutate((list) => list.map((x) => (x.id === it.id ? { ...x, is_available: v } : x)));
    try {
      await dbUpdateItem(it.id, { is_available: v });
      saved();
    } catch (e) {
      console.warn('[admin] availability toggle failed:', e);
      mutate((list) => list.map((x) => (x.id === it.id ? { ...x, is_available: !v } : x)));
      errorToast();
    }
  };

  /* pointer-drag reorder within a group (touch-friendly: the handle has
     touch-action none). Drop reassigns the group's existing sort_order
     slots, so only rows that actually moved get written. */
  const startDrag = (e, group, item) => {
    if (!e.target.closest('.cm-editor-row__drag')) return;
    if (editingId || addingIn !== null) return;
    e.preventDefault();
    const wrap = e.currentTarget;
    const rowH = wrap.getBoundingClientRect().height + 8;
    const state = { id: item.id, startY: e.clientY, dy: 0, rowH, group };
    dragRef.current = state;
    setDrag({ id: item.id, dy: 0 });

    const move = (ev) => {
      state.dy = ev.clientY - state.startY;
      setDrag({ id: state.id, dy: state.dy });
    };
    const up = async () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      dragRef.current = null;
      setDrag(null);
      const from = state.group.items.findIndex((x) => x.id === state.id);
      const to = Math.max(
        0,
        Math.min(state.group.items.length - 1, from + Math.round(state.dy / state.rowH))
      );
      if (to === from) return;
      const slots = state.group.items.map((x) => x.sort_order).sort((a, b) => a - b);
      const reordered = [...state.group.items];
      const [moved] = reordered.splice(from, 1);
      reordered.splice(to, 0, moved);
      const updates = [];
      const next = reordered.map((x, i) => {
        if (x.sort_order !== slots[i]) updates.push({ id: x.id, sort_order: slots[i] });
        return { ...x, sort_order: slots[i] };
      });
      const prev = state.group.items;
      mutate((list) =>
        list
          .map((x) => next.find((n) => n.id === x.id) || x)
          .sort((a, b) => a.sort_order - b.sort_order)
      );
      try {
        await Promise.all(updates.map((u) => dbUpdateItem(u.id, { sort_order: u.sort_order })));
        saved();
      } catch (err) {
        console.warn('[admin] reorder failed:', err);
        mutate((list) =>
          list
            .map((x) => prev.find((p) => p.id === x.id) || x)
            .sort((a, b) => a.sort_order - b.sort_order)
        );
        errorToast();
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return (
    <React.Fragment>
      <div className="pt-rowgroup__newsection">
        <Button
          variant="secondary"
          size="sm"
          icon="plus"
          onClick={() => { setAddingNew(true); setEditingId(null); setAddingIn(null); setRenamingSection(null); }}
        >
          New sub-section
        </Button>
      </div>
      {addingNew ? (
        <div className="pt-rowgroup">
          <div className="pt-rowgroup__head">
            <span className="cm-label">New sub-section</span>
          </div>
          <div className="pt-rows">
            <EditCard
              item={null}
              section={''}
              categoryId={categoryId}
              nextSort={nextSort}
              existingSections={existingSections}
              requireSection
              saved={saved}
              errorToast={errorToast}
              onDone={(didSave, row) => {
                setAddingNew(false);
                if (didSave && row) {
                  mutate((list) =>
                    list
                      .concat({ ...row, price: row.price === null ? null : Number(row.price) })
                      .sort((a, b) => a.sort_order - b.sort_order)
                  );
                }
              }}
            />
          </div>
        </div>
      ) : null}
      {groups.map((g) => (
        <div className="pt-rowgroup" key={g.title || '_'}>
          <div className="pt-rowgroup__head">
            {renamingSection === g.title && g.title ? (
              <form
                className="pt-sectionrename"
                onSubmit={(e) => { e.preventDefault(); doRenameSection(g.title, renameVal); }}
              >
                <Input label="Sub-section name" value={renameVal} onChange={(e) => setRenameVal(e.target.value)} />
                <div className="pt-sectionrename__actions">
                  <Button type="button" variant="ghost" size="sm" onClick={() => setRenamingSection(null)}>Cancel</Button>
                  <Button type="submit" variant="primary" size="sm">Save</Button>
                </div>
              </form>
            ) : (
              <React.Fragment>
                <span className="cm-label">{(g.title || 'Items')} · {g.items.length}</span>
                <div className="pt-rowgroup__headactions">
                  {g.title ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => { setRenamingSection(g.title); setRenameVal(g.title); setEditingId(null); setAddingIn(null); setAddingNew(false); }}
                    >
                      Rename
                    </Button>
                  ) : null}
                  <Button variant="ghost" size="sm" icon="plus" onClick={() => { setAddingIn(g.title); setEditingId(null); setAddingNew(false); setRenamingSection(null); }}>
                    Add item
                  </Button>
                </div>
              </React.Fragment>
            )}
          </div>
          <div className="pt-rows">
            {g.items.map((it) =>
              editingId === it.id ? (
                <EditCard
                  key={it.id}
                  item={it}
                  categoryId={categoryId}
                  existingSections={existingSections}
                  saved={saved}
                  errorToast={errorToast}
                  onPatched={(row) => {
                    mutate((list) => list.map((x) => (x.id === it.id ? { ...x, ...row } : x)));
                  }}
                  onDone={(didSave, row) => {
                    setEditingId(null);
                    if (didSave && row) {
                      mutate((list) => list.map((x) => (x.id === it.id ? { ...x, ...row, price: row.price === null ? null : Number(row.price) } : x)));
                    }
                  }}
                  onDeleted={() => {
                    setEditingId(null);
                    mutate((list) => list.filter((x) => x.id !== it.id));
                  }}
                />
              ) : (
                <div
                  key={it.id}
                  className="pt-rowwrap"
                  onPointerDown={(e) => startDrag(e, g, it)}
                  style={
                    drag && drag.id === it.id
                      ? { transform: `translateY(${drag.dy}px)`, position: 'relative', zIndex: 2 }
                      : undefined
                  }
                >
                  <EditorRow
                    name={it.name}
                    price={it.price === null ? 'N/A' : it.price}
                    available={it.is_available}
                    dragging={!!drag && drag.id === it.id}
                    onToggle={(v) => toggleAvail(it, v)}
                    onEdit={() => { setEditingId(it.id); setAddingIn(null); setAddingNew(false); setRenamingSection(null); }}
                  />
                </div>
              )
            )}
            {addingIn === g.title ? (
              <EditCard
                item={null}
                section={g.title || null}
                categoryId={categoryId}
                nextSort={nextSort}
                existingSections={existingSections}
                saved={saved}
                errorToast={errorToast}
                onDone={(didSave, row) => {
                  setAddingIn(null);
                  if (didSave && row) {
                    mutate((list) =>
                      list
                        .concat({ ...row, price: row.price === null ? null : Number(row.price) })
                        .sort((a, b) => a.sort_order - b.sort_order)
                    );
                  }
                }}
              />
            ) : null}
          </div>
        </div>
      ))}
      {groups.length === 0 && !addingNew ? (
        <div className="pt-rowgroup">
          <div className="pt-rowgroup__head">
            <span className="cm-label">Items · 0</span>
            <Button variant="ghost" size="sm" icon="plus" onClick={() => setAddingIn('')}>Add item</Button>
          </div>
          <div className="pt-rows">
            {addingIn === '' ? (
              <EditCard
                item={null}
                section={null}
                categoryId={categoryId}
                nextSort={1}
                saved={saved}
                errorToast={errorToast}
                onDone={(didSave, row) => {
                  setAddingIn(null);
                  if (didSave && row) {
                    mutate((list) => list.concat({ ...row, price: row.price === null ? null : Number(row.price) }));
                  }
                }}
              />
            ) : null}
          </div>
        </div>
      ) : null}
    </React.Fragment>
  );
}

/* ============================================================ joke edit card
   Mirrors the menu EditCard: an inline form for add (language picker shown)
   and edit (language fixed). The text field carries lang + data-indic so a
   Hindi joke is typed and shown in the Devanagari face, matching the public
   page. Writes re-select their rows (see db ops) so an RLS-blocked write
   surfaces as a failure and the caller can revert. */
function JokeEditCard({ joke, lang, nextSort, onDone, onDeleted, saved, errorToast }) {
  const { Input, Textarea, Select, Button, Modal } = DS;
  const isNew = !joke;
  const [jlang, setJlang] = React.useState(joke ? joke.lang : (lang || JOKE_LANGS[0].code));
  const [text, setText] = React.useState(joke ? joke.text : '');
  const [category, setCategory] = React.useState((joke && joke.category) || '');
  const [busy, setBusy] = React.useState(false);
  const [confirmDelete, setConfirmDelete] = React.useState(false);

  /* Same destructive-confirm keyboard/focus handling as the menu EditCard. */
  React.useEffect(() => {
    if (!confirmDelete) return;
    const opener = document.activeElement;
    const onKey = (e) => { if (e.key === 'Escape') setConfirmDelete(false); };
    document.addEventListener('keydown', onKey);
    const focusTimer = setTimeout(() => {
      const btn = document.querySelector('.cm-modal button');
      if (btn) btn.focus();
    }, 0);
    return () => {
      document.removeEventListener('keydown', onKey);
      clearTimeout(focusTimer);
      if (opener && typeof opener.focus === 'function') opener.focus();
    };
  }, [confirmDelete]);

  const activeLang = isNew ? jlang : joke.lang;
  const script = scriptFor(activeLang);
  const len = text.trim().length;

  const save = async () => {
    const t = text.trim();
    if (!t) { errorToast('Type the joke first.'); return; }
    if (t.length > 500) { errorToast('Keep it under 500 characters.'); return; }
    setBusy(true);
    const patch = { text: t, category: category.trim() || null };
    try {
      if (isNew) {
        const row = await dbInsertJoke({ ...patch, lang: jlang, is_active: true, sort_order: nextSort });
        saved();
        onDone(true, row);
      } else {
        const row = await dbUpdateJoke(joke.id, patch);
        saved();
        onDone(true, row);
      }
    } catch (e) {
      console.warn('[admin] joke save failed:', e);
      errorToast();
      setBusy(false);
    }
  };

  const doDelete = async () => {
    setBusy(true);
    try {
      await dbDeleteJoke(joke.id);
      saved();
      onDeleted();
    } catch (e) {
      console.warn('[admin] joke delete failed:', e);
      errorToast("Couldn't delete — try again.");
      setBusy(false);
      setConfirmDelete(false);
    }
  };

  return (
    <div className="pt-editcard">
      {isNew ? (
        <Select
          label="Language"
          value={jlang}
          onChange={(e) => setJlang(e.target.value)}
          options={JOKE_LANGS.map((l) => ({ value: l.code, label: l.label }))}
        />
      ) : null}
      <Textarea
        label="Joke"
        rows={3}
        value={text}
        onChange={(e) => setText(e.target.value)}
        lang={activeLang}
        data-indic={script}
        placeholder="One-liner while the order's on the grill"
        hint={len + '/500'}
        error={len > 500 ? 'Too long — trim it to 500 characters.' : undefined}
      />
      <Input
        label="Category"
        value={category}
        onChange={(e) => setCategory(e.target.value)}
        placeholder="Optional — e.g. burger, desi, dad"
      />
      <div className="pt-editcard__actions">
        {!isNew ? (
          <Button variant="ghost" onClick={() => setConfirmDelete(true)} disabled={busy}>Delete</Button>
        ) : null}
        <Button variant="ghost" onClick={() => onDone(false)} disabled={busy}>Cancel</Button>
        <Button variant="primary" onClick={save} disabled={busy}>Save</Button>
      </div>
      <Modal
        open={confirmDelete}
        title="Delete this joke?"
        onClose={() => setConfirmDelete(false)}
        actions={
          <React.Fragment>
            <Button variant="ghost" onClick={() => setConfirmDelete(false)} disabled={busy}>Keep it</Button>
            <Button variant="primary" onClick={doDelete} disabled={busy}>Delete</Button>
          </React.Fragment>
        }
      >
        <p style={{ margin: 0 }}>This joke is gone for good. No undo. (To pull it from rotation without deleting, switch it off instead.)</p>
      </Modal>
    </div>
  );
}

/* ============================================================ jokes editor
   One language at a time (chosen by the language tab in the shell), mirroring
   how the menu shows one category per tab. Same row affordances as the menu:
   pointer-drag reorder, an is_active toggle (red = in rotation), inline edit,
   and add. sort_order is per-language; reorder reassigns the language's own
   existing slots so only moved rows get written. */
function JokesEditor({ jokes, lang, mutate, saved, errorToast }) {
  const { EditorRow, Button } = DS;
  const [editingId, setEditingId] = React.useState(null);
  const [adding, setAdding] = React.useState(false);
  const [drag, setDrag] = React.useState(null);
  const dragRef = React.useRef(null);

  const list = jokes
    .filter((j) => j.lang === lang)
    .sort((a, b) => a.sort_order - b.sort_order);
  const nextSort = list.length ? Math.max(...list.map((j) => j.sort_order)) + 1 : 0;
  const langMeta = JOKE_LANGS.find((l) => l.code === lang) || { label: lang.toUpperCase() };
  const script = scriptFor(lang);

  const toggleActive = async (j, v) => {
    mutate((all) => all.map((x) => (x.id === j.id ? { ...x, is_active: v } : x)));
    try {
      await dbUpdateJoke(j.id, { is_active: v });
      saved();
    } catch (e) {
      console.warn('[admin] joke toggle failed:', e);
      mutate((all) => all.map((x) => (x.id === j.id ? { ...x, is_active: !v } : x)));
      errorToast();
    }
  };

  /* pointer-drag reorder within the current language (same mechanics as the
     menu editor — the handle has touch-action:none for mobile). */
  const startDrag = (e, item) => {
    if (!e.target.closest('.cm-editor-row__drag')) return;
    if (editingId || adding) return;
    e.preventDefault();
    const wrap = e.currentTarget;
    const rowH = wrap.getBoundingClientRect().height + 8;
    const state = { id: item.id, startY: e.clientY, dy: 0, rowH };
    dragRef.current = state;
    setDrag({ id: item.id, dy: 0 });

    const move = (ev) => {
      state.dy = ev.clientY - state.startY;
      setDrag({ id: state.id, dy: state.dy });
    };
    const up = async () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      dragRef.current = null;
      setDrag(null);
      const from = list.findIndex((x) => x.id === state.id);
      const to = Math.max(0, Math.min(list.length - 1, from + Math.round(state.dy / state.rowH)));
      if (to === from) return;
      const slots = list.map((x) => x.sort_order).sort((a, b) => a - b);
      const reordered = [...list];
      const [moved] = reordered.splice(from, 1);
      reordered.splice(to, 0, moved);
      const updates = [];
      const next = reordered.map((x, i) => {
        if (x.sort_order !== slots[i]) updates.push({ id: x.id, sort_order: slots[i] });
        return { ...x, sort_order: slots[i] };
      });
      const prev = list;
      mutate((all) =>
        all
          .map((x) => next.find((n) => n.id === x.id) || x)
          .sort((a, b) => a.sort_order - b.sort_order)
      );
      try {
        await Promise.all(updates.map((u) => dbUpdateJoke(u.id, { sort_order: u.sort_order })));
        saved();
      } catch (err) {
        console.warn('[admin] joke reorder failed:', err);
        mutate((all) =>
          all
            .map((x) => prev.find((p) => p.id === x.id) || x)
            .sort((a, b) => a.sort_order - b.sort_order)
        );
        errorToast();
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return (
    <div className="pt-jokes-editor">
      <div className="pt-rowgroup">
        <div className="pt-rowgroup__head">
          <span className="cm-label">{langMeta.label} · {list.length}</span>
          <Button variant="ghost" size="sm" icon="plus" onClick={() => { setAdding(true); setEditingId(null); }}>
            Add joke
          </Button>
        </div>
        <div className="pt-rows">
          {list.map((j) =>
            editingId === j.id ? (
              <JokeEditCard
                key={j.id}
                joke={j}
                saved={saved}
                errorToast={errorToast}
                onDone={(didSave, row) => {
                  setEditingId(null);
                  if (didSave && row) mutate((all) => all.map((x) => (x.id === j.id ? { ...x, ...row } : x)));
                }}
                onDeleted={() => {
                  setEditingId(null);
                  mutate((all) => all.filter((x) => x.id !== j.id));
                }}
              />
            ) : (
              <div
                key={j.id}
                className="pt-rowwrap"
                onPointerDown={(e) => startDrag(e, j)}
                style={
                  drag && drag.id === j.id
                    ? { transform: `translateY(${drag.dy}px)`, position: 'relative', zIndex: 2 }
                    : undefined
                }
              >
                <EditorRow
                  name={<span lang={j.lang} data-indic={script}>{j.text}</span>}
                  price={null}
                  available={j.is_active}
                  dragging={!!drag && drag.id === j.id}
                  onToggle={(v) => toggleActive(j, v)}
                  onEdit={() => { setEditingId(j.id); setAdding(false); }}
                />
              </div>
            )
          )}
          {adding ? (
            <JokeEditCard
              joke={null}
              lang={lang}
              nextSort={nextSort}
              saved={saved}
              errorToast={errorToast}
              onDone={(didSave, row) => {
                setAdding(false);
                if (didSave && row) mutate((all) => all.concat(row));
              }}
            />
          ) : null}
          {list.length === 0 && !adding ? (
            <p className="pt-jokes-editor__empty cm-aside">No {langMeta.label} jokes yet. Add the first one.</p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/* ============================================================ category note */
/* ============================================================ category manager
   Add / rename / reorder / delete top-level menu categories. Collapsed by
   default so the day-to-day item editing stays front-and-centre. Slug is
   derived from the name (NOT NULL + unique + ^[a-z0-9-]+$ in the schema), so the
   owner only ever types a friendly name. Delete cascades to the category's items
   (FK on delete cascade), hence the confirm step. */
function CategoryManager({ cats, tab, setTab, mutateCats, dropCategory, saved, errorToast }) {
  const { Input, Button, Modal } = DS;
  const [open, setOpen] = React.useState(false);
  const [newName, setNewName] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [renamingId, setRenamingId] = React.useState(null);
  const [renameVal, setRenameVal] = React.useState('');
  const [confirmDeleteId, setConfirmDeleteId] = React.useState(null);

  const sorted = [...cats].sort((a, b) => a.sort_order - b.sort_order);
  const dupMsg = (e, fallback) => {
    const m = String(e && e.message);
    if (/slug/i.test(m)) return errorToast('That name is too similar to an existing one — tweak the spelling.');
    return errorToast(/duplicate|unique|already exists/i.test(m) ? 'That name already exists.' : fallback);
  };

  const addCategory = async () => {
    if (busy) return; // guard the Enter-key path (the disabled button only blocks clicks)
    const name = newName.trim();
    if (!name) { errorToast('Name the category first.'); return; }
    /* slug is internal-only (the friendly name drives all rendering); fall back to
       a synthetic valid slug so a non-Latin name can still be added. */
    const slug = slugify(name) || ('cat-' + Date.now().toString(36));
    setBusy(true);
    try {
      const sort_order = cats.length ? Math.max(...cats.map((c) => c.sort_order)) + 1 : 1;
      const row = await dbInsertCategory({ name, slug, sort_order, is_dietary: false });
      mutateCats((list) => list.concat(row).sort((a, b) => a.sort_order - b.sort_order));
      setNewName('');
      saved();
    } catch (e) {
      console.warn('[admin] add category failed:', e);
      dupMsg(e);
    } finally {
      setBusy(false);
    }
  };

  const renameCategory = async (id) => {
    const name = renameVal.trim();
    setRenamingId(null);
    const before = cats.find((c) => c.id === id);
    if (!name || !before || name === before.name) return;
    mutateCats((list) => list.map((c) => (c.id === id ? { ...c, name } : c)));
    try {
      await dbUpdateCategory(id, { name });
      saved();
    } catch (e) {
      console.warn('[admin] rename category failed:', e);
      mutateCats((list) => list.map((c) => (c.id === id ? { ...c, name: before.name } : c)));
      dupMsg(e);
    }
  };

  const move = async (id, dir) => {
    const idx = sorted.findIndex((c) => c.id === id);
    const j = idx + dir;
    if (j < 0 || j >= sorted.length) return;
    const a = sorted[idx];
    const b = sorted[j];
    const swap = (list) =>
      list
        .map((c) => (c.id === a.id ? { ...c, sort_order: b.sort_order } : c.id === b.id ? { ...c, sort_order: a.sort_order } : c))
        .sort((x, y) => x.sort_order - y.sort_order);
    mutateCats(swap);
    if (tab === idx) setTab(j); else if (tab === j) setTab(idx);
    try {
      await Promise.all([
        dbUpdateCategory(a.id, { sort_order: b.sort_order }),
        dbUpdateCategory(b.id, { sort_order: a.sort_order }),
      ]);
      saved();
    } catch (e) {
      console.warn('[admin] reorder category failed:', e);
      mutateCats((list) =>
        list
          .map((c) => (c.id === a.id ? { ...c, sort_order: a.sort_order } : c.id === b.id ? { ...c, sort_order: b.sort_order } : c))
          .sort((x, y) => x.sort_order - y.sort_order)
      );
      errorToast();
    }
  };

  const deleteCategory = async (id) => {
    const delIdx = sorted.findIndex((c) => c.id === id);
    setBusy(true);
    try {
      await dbDeleteCategory(id);
      dropCategory(id);
      setConfirmDeleteId(null);
      /* keep the editor on the category the owner was viewing, not the deleted
         row: shift left only if the deleted one sat before it; clamp if it WAS it. */
      if (delIdx < tab) setTab(tab - 1);
      else if (delIdx === tab) setTab(Math.max(0, Math.min(tab, cats.length - 2)));
      saved();
    } catch (e) {
      console.warn('[admin] delete category failed:', e);
      errorToast("Couldn't delete — try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pt-catmgr">
      <button
        type="button"
        className="pt-catmgr__toggle cm-label"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {open ? 'Hide categories' : 'Manage categories'}
      </button>
      {open ? (
        <div className="pt-catmgr__panel">
          {sorted.map((c, i) => (
            <div className="pt-catrow" key={c.id}>
              {renamingId === c.id ? (
                <form className="pt-catrow__rename" onSubmit={(e) => { e.preventDefault(); renameCategory(c.id); }}>
                  <Input label="Category name" value={renameVal} onChange={(e) => setRenameVal(e.target.value)} />
                  <div className="pt-catrow__actions">
                    <Button type="button" variant="ghost" size="sm" onClick={() => setRenamingId(null)}>Cancel</Button>
                    <Button type="submit" variant="primary" size="sm">Save</Button>
                  </div>
                </form>
              ) : (
                <React.Fragment>
                  <span className="pt-catrow__name">{c.name}</span>
                  <div className="pt-catrow__actions">
                    <Button variant="ghost" size="sm" disabled={i === 0} onClick={() => move(c.id, -1)} aria-label={'Move ' + c.name + ' up'}>↑</Button>
                    <Button variant="ghost" size="sm" disabled={i === sorted.length - 1} onClick={() => move(c.id, 1)} aria-label={'Move ' + c.name + ' down'}>↓</Button>
                    <Button variant="ghost" size="sm" onClick={() => { setRenamingId(c.id); setRenameVal(c.name); }}>Rename</Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={sorted.length <= 1}
                      title={sorted.length <= 1 ? 'Keep at least one category' : undefined}
                      onClick={() => setConfirmDeleteId(c.id)}
                    >
                      Delete
                    </Button>
                  </div>
                </React.Fragment>
              )}
            </div>
          ))}
          <form className="pt-catmgr__add" onSubmit={(e) => { e.preventDefault(); addCategory(); }}>
            <Input label="New category" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. Paneer Burgers" />
            <Button type="submit" variant="primary" size="sm" icon="plus" disabled={busy}>Add category</Button>
          </form>
        </div>
      ) : null}
      <Modal
        open={confirmDeleteId !== null}
        title="Delete this category?"
        onClose={() => setConfirmDeleteId(null)}
        actions={
          <React.Fragment>
            <Button variant="ghost" onClick={() => setConfirmDeleteId(null)} disabled={busy}>Keep it</Button>
            <Button variant="primary" onClick={() => deleteCategory(confirmDeleteId)} disabled={busy}>Delete</Button>
          </React.Fragment>
        }
      >
        <p style={{ margin: 0 }}>
          {(cats.find((c) => c.id === confirmDeleteId) || {}).name || 'This category'} and all of its items come off the menu everywhere. No undo.
        </p>
      </Modal>
    </div>
  );
}

function CategoryNote({ category, onSaved, saved, errorToast }) {
  const { Textarea, Button } = DS;
  const [note, setNote] = React.useState(category.note || '');
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => setNote(category.note || ''), [category.id]);

  const save = async () => {
    setBusy(true);
    try {
      await dbUpdateCategoryNote(category.id, note.trim() || null);
      saved();
      onSaved(note.trim() || null);
    } catch (e) {
      console.warn('[admin] note save failed:', e);
      errorToast();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pt-notefield">
      <Textarea
        label="Category note"
        rows={2}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="Shown under the category header"
        hint="Voice lines live here — keep it cheeky"
      />
      <Button variant="ghost" size="sm" onClick={save} disabled={busy}>Save note</Button>
    </div>
  );
}

/* ============================================================ site content */
function SiteContentEditor({ site, onSaved, saved, errorToast }) {
  const { Input, Textarea, Button } = DS;
  const [announcement, setAnnouncement] = React.useState(site.announcement || '');
  const [aboutCopy, setAboutCopy] = React.useState((site.about && site.about.copy) || '');
  const [hours, setHours] = React.useState(site.hours || []);
  const [team, setTeam] = React.useState(site.team || []);
  const [busy, setBusy] = React.useState(null);

  const persist = async (key, value, label) => {
    setBusy(label);
    try {
      await dbUpsertSiteContent(key, value);
      saved();
      onSaved(key, value);
    } catch (e) {
      console.warn('[admin] site content save failed:', e);
      errorToast();
    } finally {
      setBusy(null);
    }
  };

  return (
    <React.Fragment>
      <div className="pt-rowgroup">
        <div className="pt-rowgroup__head"><span className="cm-label">Announcement</span></div>
        <div className="pt-sitefields">
          <Input label="Announcement bar" value={announcement} onChange={(e) => setAnnouncement(e.target.value)} />
          <Button variant="ghost" size="sm" disabled={busy === 'announcement'} onClick={() => persist('announcement', announcement.trim(), 'announcement')}>
            Save announcement
          </Button>
        </div>
      </div>

      <div className="pt-rowgroup">
        <div className="pt-rowgroup__head"><span className="cm-label">About story</span></div>
        <div className="pt-sitefields">
          <Textarea label="Our story" rows={4} value={aboutCopy} onChange={(e) => setAboutCopy(e.target.value)} />
          <Button variant="ghost" size="sm" disabled={busy === 'about'} onClick={() => persist('about', { ...(site.about || {}), copy: aboutCopy.trim() }, 'about')}>
            Save story
          </Button>
        </div>
      </div>

      <div className="pt-rowgroup">
        <div className="pt-rowgroup__head"><span className="cm-label">Hours</span></div>
        <div className="pt-sitefields">
          {hours.map((h, i) => (
            <Input
              key={h.day}
              label={h.day}
              value={h.time}
              onChange={(e) => setHours(hours.map((x, j) => (j === i ? { ...x, time: e.target.value } : x)))}
            />
          ))}
          <Button variant="ghost" size="sm" disabled={busy === 'hours'} onClick={() => persist('hours', hours, 'hours')}>
            Save hours
          </Button>
        </div>
      </div>

      <div className="pt-rowgroup">
        <div className="pt-rowgroup__head"><span className="cm-label">Team</span></div>
        <div className="pt-sitefields">
          {team.map((m, i) => (
            <React.Fragment key={i}>
              <Input
                label={'Member ' + (i + 1) + ' name'}
                value={m.name}
                onChange={(e) => setTeam(team.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
              />
              <Textarea
                label={'Member ' + (i + 1) + ' bio'}
                rows={2}
                value={m.bio}
                onChange={(e) => setTeam(team.map((x, j) => (j === i ? { ...x, bio: e.target.value } : x)))}
              />
            </React.Fragment>
          ))}
          <Button variant="ghost" size="sm" disabled={busy === 'team'} onClick={() => persist('team', team, 'team')}>
            Save team
          </Button>
        </div>
      </div>
    </React.Fragment>
  );
}

/* ============================================================ editor shell */
async function fetchAdminData() {
  const sb = await getSupabase();
  const [cats, items, site, jokes] = await Promise.all([
    sb.from('categories').select('id,name,slug,sort_order,note,is_dietary').order('sort_order').order('id'),
    sb.from('items').select('id,category_id,section,name,description,price,badges,photo_url,is_available,sort_order').order('sort_order').order('id'),
    sb.from('site_content').select('key,value'),
    /* staff RLS lets authenticated read ALL jokes (active + retired) so the
       owner can manage the retired ones; the public anon read is active-only. */
    sb.from('jokes').select('id,lang,text,category,is_active,sort_order').order('lang').order('sort_order'),
  ]);
  if (cats.error) throw cats.error;
  if (items.error) throw items.error;
  if (site.error) throw site.error;
  if (jokes.error) throw jokes.error;
  return {
    cats: cats.data,
    items: items.data.map((i) => ({ ...i, price: i.price === null ? null : Number(i.price) })),
    site: Object.fromEntries(site.data.map((r) => [r.key, r.value])),
    jokes: jokes.data,
  };
}

function MenuEditor({ mobile = true }) {
  const { Tabs, Toast, Icon } = DS;
  const [db, setDb] = React.useState(null);
  const [loadError, setLoadError] = React.useState(false);
  const [view, setView] = React.useState(0); // 0 = Menu, 1 = Site, 2 = Jokes
  const [tab, setTab] = React.useState(0);
  const [jokeLang, setJokeLang] = React.useState(0); // index into JOKE_LANGS
  const { toast, saved, errorToast } = useToast();

  React.useEffect(() => {
    let mounted = true;
    fetchAdminData()
      .then((d) => mounted && setDb(d))
      .catch((e) => {
        console.warn('[admin] load failed:', e);
        if (mounted) setLoadError(true);
      });
    return () => { mounted = false; };
  }, []);

  /* Pull the route-scoped Devanagari face only when the owner opens the Jokes
     tab — same philosophy as the public page, so the menu/site views never
     pay for it. Idempotent. */
  React.useEffect(() => { if (view === 2) ensureIndicFonts(); }, [view]);

  if (loadError) {
    return (
      <div className="pt-empty">
        <span className="cm-aside">The kitchen's offline.</span>
        <span className="cm-label" style={{ color: 'var(--color-text-muted)' }}>Reload to try again.</span>
      </div>
    );
  }

  if (!db) {
    return (
      <div className="pt-boot" role="status" aria-label="Loading" style={{ minHeight: '50dvh' }}>
        <span className="pt-boot__dot" /><span className="pt-boot__dot" /><span className="pt-boot__dot" />
      </div>
    );
  }

  if (!db.cats.length) {
    return (
      <div className="pt-empty">
        <span className="cm-aside">No menu categories yet.</span>
        <span className="cm-label" style={{ color: 'var(--color-text-muted)' }}>Add a category in Supabase to start editing.</span>
      </div>
    );
  }

  /* clamp so a stale/out-of-range tab index can never deref undefined */
  const activeCat = db.cats[Math.min(tab, db.cats.length - 1)];
  const catItems = db.items.filter((i) => i.category_id === activeCat.id);
  const mutateItems = (fn) => setDb((d) => ({ ...d, items: fn(d.items) }));
  const mutateJokes = (fn) => setDb((d) => ({ ...d, jokes: fn(d.jokes) }));

  const crumbs = (
    <div className="pt-crumbs cm-label">
      <span>Menu</span>
      <Icon name="arrowRight" size={12} />
      <span className="pt-crumb--here">{view === 1 ? 'Site content' : view === 2 ? 'Jokes' : activeCat.name}</span>
    </div>
  );

  const menuBody = (
    <React.Fragment>
      <CategoryManager
        cats={db.cats}
        tab={tab}
        setTab={setTab}
        mutateCats={(fn) => setDb((d) => ({ ...d, cats: fn(d.cats) }))}
        dropCategory={(id) =>
          setDb((d) => ({
            ...d,
            cats: d.cats.filter((c) => c.id !== id),
            items: d.items.filter((i) => i.category_id !== id),
          }))
        }
        saved={saved}
        errorToast={errorToast}
      />
      <Tabs items={db.cats.map((c) => c.name)} active={tab} onChange={setTab} />
      <CategoryNote
        key={activeCat.id}
        category={activeCat}
        saved={saved}
        errorToast={errorToast}
        onSaved={(note) => setDb((d) => ({ ...d, cats: d.cats.map((c) => (c.id === activeCat.id ? { ...c, note } : c)) }))}
      />
      <EditorGroups
        items={catItems}
        categoryId={activeCat.id}
        mutate={mutateItems}
        saved={saved}
        errorToast={errorToast}
      />
    </React.Fragment>
  );

  const siteBody = (
    <SiteContentEditor
      site={db.site}
      saved={saved}
      errorToast={errorToast}
      onSaved={(key, value) => setDb((d) => ({ ...d, site: { ...d.site, [key]: value } }))}
    />
  );

  const jokesBody = (
    <React.Fragment>
      <Tabs items={JOKE_LANGS.map((l) => l.label)} active={jokeLang} onChange={setJokeLang} />
      <JokesEditor
        jokes={db.jokes || []}
        lang={JOKE_LANGS[jokeLang].code}
        mutate={mutateJokes}
        saved={saved}
        errorToast={errorToast}
      />
    </React.Fragment>
  );

  const body = (
    <React.Fragment>
      {crumbs}
      <Tabs items={['Menu', 'Site content', 'Jokes']} active={view} onChange={setView} />
      {view === 0 ? menuBody : view === 1 ? siteBody : jokesBody}
    </React.Fragment>
  );

  const dock = toast ? (
    <div className="pt-toastdock"><Toast icon={toast.icon}>{toast.msg}</Toast></div>
  ) : null;

  if (mobile) {
    return (
      <React.Fragment>
        <div className="pt-section" style={{ padding: 'var(--space-5) var(--space-4) var(--space-8)', gap: 'var(--space-4)' }}>
          {body}
        </div>
        {dock}
      </React.Fragment>
    );
  }

  return (
    <React.Fragment>
      <div className="pt-section" style={{ maxWidth: 1280 }}>
        <div className="pt-admin-grid">
          <nav className="pt-tree" aria-label="Menu tree">
            <span className="cm-label" style={{ color: 'var(--color-text-muted)', padding: 'var(--space-2) var(--space-3)' }}>Menu</span>
            {db.cats.map((c, i) => (
              <button
                key={c.id}
                type="button"
                aria-current={view === 0 && i === tab ? 'true' : undefined}
                onClick={() => { setView(0); setTab(i); }}
              >
                {c.name}
              </button>
            ))}
            <button
              type="button"
              aria-current={view === 1 ? 'true' : undefined}
              onClick={() => setView(1)}
            >
              Site content
            </button>
            <button
              type="button"
              aria-current={view === 2 ? 'true' : undefined}
              onClick={() => setView(2)}
            >
              Jokes
            </button>
          </nav>
          <div style={{ display: 'grid', gap: 'var(--space-6)' }}>
            {body}
          </div>
        </div>
      </div>
      {dock}
    </React.Fragment>
  );
}
