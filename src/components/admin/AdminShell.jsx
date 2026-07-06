import React from 'react';
import { Screen } from '../shared/Screen.jsx';
import { Logo } from '../shared/Logo.jsx';
import { ThemeToggle } from '../shared/ThemeToggle.jsx';

/* Shared chrome for every admin section: the header (logo, theme, sign out) and
 * the top-level section nav (Menu Editor · Inventory · Business). Each section
 * renders its own body as children — the shell owns the Screen so the sections
 * don't double-wrap. Sections deep-link to /admin, /admin/inventory,
 * /admin/business (all already noindex + robots-disallowed via renderKey). */

const DS = window.CheatMealsDesignSystem_e4e564;

export const ADMIN_SECTIONS = [
  { key: 'menu', label: 'Menu Editor', path: '/admin', title: 'MENU EDITOR' },
  { key: 'inventory', label: 'Inventory', path: '/admin/inventory', title: 'INVENTORY' },
  { key: 'business', label: 'Business', path: '/admin/business', title: 'BUSINESS' },
];

export function sectionForPath(pathname) {
  const p = (pathname || '/admin').replace(/\/+$/, '') || '/admin';
  if (p === '/admin/inventory') return 'inventory';
  if (p === '/admin/business') return 'business';
  return 'menu';
}
export function pathForSection(key) {
  return (ADMIN_SECTIONS.find((s) => s.key === key) || ADMIN_SECTIONS[0]).path;
}

export function AdminShell({ mobile, active, onNavigate, onSignOut, children }) {
  const { Button } = DS;
  const meta = ADMIN_SECTIONS.find((s) => s.key === active) || ADMIN_SECTIONS[0];
  return (
    <Screen mobile={mobile} label={'Admin — ' + meta.label}>
      <header className="pt-admin-head">
        <Logo variant="icon" height={34} counter="var(--color-surface)" label="CheatMeals admin" />
        <h1 className="cm-display">{meta.title}</h1>
        <ThemeToggle />
        <Button variant="ghost" size="sm" onClick={onSignOut}>Sign Out</Button>
      </header>
      <nav className="am-nav" aria-label="Admin sections">
        {ADMIN_SECTIONS.map((s) => (
          <button
            key={s.key}
            type="button"
            className="am-nav__btn"
            aria-current={active === s.key ? 'true' : undefined}
            onClick={() => onNavigate(s.key)}
          >
            {s.label}
          </button>
        ))}
      </nav>
      {children}
    </Screen>
  );
}

/* Subtle debounced-save indicator: "Saving…" while writes are in flight, a
 * brief "Saved" pulse after the last one lands, otherwise an inert placeholder
 * so the layout doesn't jump. Pair with useSaver(). */
export function SavingPill({ saving, savedAt }) {
  const [showSaved, setShowSaved] = React.useState(false);
  React.useEffect(() => {
    if (!savedAt) return;
    setShowSaved(true);
    const t = setTimeout(() => setShowSaved(false), 1400);
    return () => clearTimeout(t);
  }, [savedAt]);
  if (saving) return <span className="am-pill am-pill--saving" role="status">Saving…</span>;
  if (showSaved) return <span className="am-pill am-pill--saved" role="status">Saved</span>;
  return <span className="am-pill am-pill--idle" aria-hidden="true" />;
}

/* Small collapsible section used by "Manage" panels. Native-ish disclosure that
 * keeps its content in the DOM (so it prerenders/searches, matching the site). */
export function Collapsible({ title, open, onToggle, children }) {
  return (
    <div className="am-collapse">
      <button
        type="button"
        className="am-collapse__toggle cm-label"
        aria-expanded={open}
        onClick={onToggle}
      >
        {title}
      </button>
      {open ? <div className="am-collapse__body">{children}</div> : null}
    </div>
  );
}
