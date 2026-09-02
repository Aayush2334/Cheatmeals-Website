/* localStorage-backed cache for slow-changing public content.
 *
 * Two uses in this app:
 *  - A whole-site snapshot (main.jsx) for instant paint on repeat visits and
 *    resilience when Supabase is unreachable (e.g. an egress-quota lockout) —
 *    the last good menu/site data shows instead of the older bundled seed.
 *  - True stale-while-revalidate for the /jokes read (the one public read that
 *    isn't already CDN-cached behind /api).
 *
 * Everything is best-effort: private mode, a full quota, or SSR simply skip the
 * cache and fall back to the network. Bump VERSION if a cached shape changes. */

const PREFIX = 'cm-cache:';
const VERSION = 1;

/* Returns { data, fresh } or null. `fresh` = within its TTL; callers may still
   use stale data (that's the whole point of SWR / offline resilience). */
export function readCache(key) {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (!raw) return null;
    const rec = JSON.parse(raw);
    if (rec.v !== VERSION || typeof rec.at !== 'number') return null;
    return { data: rec.data, fresh: Date.now() - rec.at < rec.ttl };
  } catch {
    return null;
  }
}

export function writeCache(key, data, ttlMs) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify({ v: VERSION, at: Date.now(), ttl: ttlMs, data }));
  } catch {
    /* quota / private mode — caching is optional */
  }
}

/* Drop a key so the next read refetches. Call from admin saves so the owner's
   own browser sees an edit before the TTL would otherwise expire. */
export function invalidate(key) {
  try {
    localStorage.removeItem(PREFIX + key);
  } catch {
    /* ignore */
  }
}

/* Stale-while-revalidate: returns cached data instantly (even if stale) and
   refreshes in the background; awaits the fetcher only on a cold cache so its
   errors still propagate to the caller. A fetcher result of null/undefined is
   treated as a miss and not written. */
export async function swr(key, ttlMs, fetcher) {
  const rec = readCache(key);
  const revalidate = () =>
    Promise.resolve()
      .then(fetcher)
      .then((data) => {
        if (data != null) writeCache(key, data, ttlMs);
        return data;
      });
  if (rec && rec.fresh) return rec.data;
  if (rec) {
    revalidate().catch(() => {}); // refresh for next time; ignore failure
    return rec.data;
  }
  return revalidate();
}
