/* Menu-photo egress control.
 *
 * Runtime-uploaded item photos live in Supabase Storage. Serving them straight
 * from the Storage public URL means every menu view streams the bytes out of
 * Supabase (cached egress) — the single largest draw on the Free plan's quota.
 *
 * In production we instead route each photo through Vercel's Image Optimization
 * CDN (/_vercel/image). Vercel fetches the Supabase source ONCE, resizes it to
 * the requested width, re-encodes it, and serves every subsequent request from
 * its own edge cache as Vercel bandwidth. Supabase Storage egress collapses from
 * (views x full-size bytes) to (~one fetch per image per cache period), and
 * phones stop downloading a 1200px source for a ~400px card.
 *
 * Dev (no Vercel edge) and any non-Supabase URL pass through untouched, so local
 * development and the bundled seed keep working exactly as before. The width must
 * be one of the `sizes` configured in vercel.json.
 */

const SUPABASE_STORAGE_HOST = 'jauialeitviuzsxlxxey.supabase.co';

export function menuImage(url, width = 800) {
  if (!url || typeof url !== 'string') return url;
  // Only rewrite in a real Vercel deployment; dev serves the source directly.
  if (!import.meta.env.PROD) return url;
  // Only Supabase Storage objects go through the optimizer (leave data:/others).
  if (!url.includes(SUPABASE_STORAGE_HOST)) return url;
  return `/_vercel/image?url=${encodeURIComponent(url)}&w=${width}&q=75`;
}
