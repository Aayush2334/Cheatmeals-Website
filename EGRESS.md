# Supabase Egress Reduction (`perf/egress`)

## TL;DR

The codebase was **already clean** on the usual suspects — no `select('*')`, no
`useEffect` refetch loops, no polling, no realtime, and public text reads are
already CDN-cached behind `/api/bootstrap`. The real egress driver is **menu
photos served straight from Supabase Storage on every page view**, which is
what tripped the plan's **cached-egress** quota.

> ⚠️ **The project is currently restricted.** A live Supabase read returns
> `HTTP 402 … exceed_cached_egress_quota`. Because of that, `/api/bootstrap` and
> `/api/leaderboard` are returning 502 and the public site is running on the
> bundled seed. **Restore service first** (upgrade the plan or lift the spend
> cap, or wait for the cycle reset) — these code changes reduce *future* egress
> but can't un-restrict the current cycle. **Live verification of this branch is
> blocked until service is restored.**

## What changed

| # | Commit | Change | Why |
|---|---|---|---|
| 1 | `serve menu photos via Vercel Image Optimization` | `vercel.json` `images{}` config; new `src/lib/img.js` `menuImage()`; `data.js` wraps `photo_url`. Photos now load via `/_vercel/image?url=…&w=800&q=75`. | **The main win.** Vercel fetches each Storage source **once** (cached 31 days) and serves all traffic as Vercel bandwidth. Per-view Supabase Storage egress → ~0. Also stops phones downloading a 1200px source for a small card. |
| 2 | `compress menu uploads at q0.75` | `resizeToWebP` quality 0.85 → 0.75 (max width stays 1200). | Smaller uploaded / Vercel-fetched / stored bytes, no visible loss. Client-side compression already existed. |
| 3 | `fall back to VITE_ env vars in the cached /api functions` | `api/bootstrap.js` + `api/leaderboard.js` read `SUPABASE_URL || VITE_SUPABASE_URL` (and anon key). | If the un-prefixed server vars aren't set in Vercel, the functions 502 and **every visitor falls through to a direct, uncached Supabase read**. The fallback keeps the CDN cache working. |
| 4 | `localStorage SWR cache (site snapshot + jokes)` | New `src/lib/cache.js`; `main.jsx` keeps a 6h site snapshot (instant paint + outage resilience); `loadJokes` gets true 24h SWR; jokes admin saves `invalidate('cm-jokes')`. | Cuts the one public read *not* already CDN-cached (`/jokes`), and shows last-good data during an outage instead of the older seed. |

Nothing touched: DB schema, RLS, visual design, brand, copy. Light + dark
unaffected. `npx vite build` passes (the full `npm run build` runs a Puppeteer
prerender that only works in the Vercel build env, not locally — unchanged by
this branch).

## Estimated Supabase egress, per public page view

| Path | Before | After |
|---|---|---|
| Menu + site **text** | ~0 via `/api` CDN when healthy; **direct per-visitor read when `/api` 502s** (happening now) | ~0 — `/api` hardened (commit 3) + localStorage snapshot means repeat visits may make **no** network call |
| Menu **photos** | **N × ~50–250 KB straight from Supabase Storage, every view** (cached egress) | **~0 per view** — served from Vercel's cache; Supabase Storage hit ≈ once per image per 31 days |
| `/jokes` | 1 direct Supabase read per session (uncached) | ≤ 1 read per browser per 24h |
| Admin (Menu/Inventory/Business) | whole-table reads on mount, single user | unchanged (negligible — it's just you) |

**Worked example:** a menu with ~30 photos at ~150 KB → **~4.5 MB of Supabase
Storage egress per full menu view before**; after, that same view draws **~0**
from Supabase (Vercel serves the images). At any real traffic level this is the
difference between blowing the 5 GB cached quota and barely touching it.

*(I could not count your live photos — reads are 402-blocked. Check
**Supabase → Reports → Storage egress** for the real number once service is back.)*

## Full call-site audit (Phase 1 summary)

- **`select('*')`:** none — every call site already lists explicit columns.
- **`useEffect` dep bugs:** none — all data-fetching effects are `[]` or `[value]`.
- **Refetch on route/remount:** public reads are fetched once at boot and cached
  (module scope + `window.CM_DATA`); admin remounts a module on section switch
  (single user, negligible).
- **Polling / `setInterval`:** none anywhere.
- **Realtime channels:** none (`liveData.js` is a re-render nudge, not realtime).
- **Static assets on Storage:** none — logos, OG image, game art, fonts and the
  DS bundle are all in `public/` (Vercel). Only runtime menu photos are on Storage.
- **Writes returning full row via `.select()`:** admin only; the re-select is
  load-bearing (0 rows ⇒ RLS-blocked ⇒ surfaced as an error). Negligible egress.

## Found suspicious / not changed — needs your call

1. **Restore service (billing).** The project is restricted *right now*. Upgrade
   / lift the spend cap / wait for reset. I can't do billing.
2. **Confirm image optimization on a preview deploy.** Push this branch → open
   the Vercel **preview** URL → confirm menu photos load. If `/_vercel/image`
   404s, Image Optimization isn't enabled on the plan (or the `images` config
   needs adjusting) — tell me and I'll switch to a plain cache-header/proxy
   approach instead.
3. **Admin list pagination (your item F):** deliberately **not done**. The admin
   loads whole tables (~108 inventory items, a few dozen menu items, the business
   rows), but it's single-user and low-frequency, so pagination adds real
   complexity (the Count/Shopping views actually need all items at once) for
   ~zero egress. Say the word if you still want it.
4. **`optimize:images` script + `sharp` (your item D):** **not added.** Its
   premise — "move static Storage assets into the repo and optimize them" —
   doesn't hold here: there are no static assets on Storage, and the `public/`
   assets are already WebP. Runtime upload compression already runs client-side
   (now q0.75). I skipped adding a heavy native dep for no current input. Happy
   to add it (it's pre-approved) if you want to re-compress the `public/*.png`
   assets for Vercel-bandwidth/perf — just note that's **not** Supabase egress.
5. **`cache.js` for menu/site:** implemented as an *always-revalidate* snapshot
   (instant paint + outage resilience) rather than a long-TTL skip, because the
   text reads are already CDN-cached — a long client TTL would only risk showing
   a stale menu. That's a small deviation from a literal 6h skip; flagging it.
6. **Game leaderboard direct-insert** (from the earlier security audit) is still
   open — unrelated to egress, but it's the one loophole left: `drop policy "public submit" on public.leaderboard;`.

## Not deployed

All work is on branch **`perf/egress`**, committed in logical chunks, **not merged
or deployed**. Review, then merge to `main` to deploy (after restoring service so
you can verify).
