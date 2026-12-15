// Who signs in and who uses the app: a log of every sign-in and one row per user per day of use.
// Stored only in the database; nothing in the app shows it. Sign-ins (with the IP) are kept KEEP_DAYS;
// days of use (no IP) are kept for the life of the account.

const KEEP_DAYS = 90;

/** Device kind and OS from the User-Agent: phone | tablet | desktop | other, ios | android | windows | macos | linux | other.
 *  An iPad in its default «desktop» mode sends a Mac User-Agent and counts as a macOS computer. */
export function deviceOf(ua) {
  const s = String(ua ?? '');
  const os = /iPhone|iPad|iPod/.test(s) ? 'ios'
    : /Android/.test(s) ? 'android'
    : /Windows/.test(s) ? 'windows'
    : /Macintosh|Mac OS X/.test(s) ? 'macos'
    : /Linux|X11|CrOS/.test(s) ? 'linux'
    : 'other';
  const device = /iPad|Tablet/.test(s) || (os === 'android' && !/Mobile/.test(s)) ? 'tablet'
    : /iPhone|iPod|Mobile/.test(s) ? 'phone'
    : os === 'windows' || os === 'macos' || os === 'linux' ? 'desktop'
    : 'other';
  return { device, os };
}

/** Address and place of a request: Cloudflare fills request.cf; null where unknown (e.g. in local runs). */
export function clientOf(request) {
  const cf = request.cf ?? {};
  const str = (v) => (typeof v === 'string' && v ? v.slice(0, 120) : null);
  return {
    ip: str(request.headers.get('CF-Connecting-IP')),
    country: str(cf.country), region: str(cf.region), city: str(cf.city), isp: str(cf.asOrganization),
    ...deviceOf(request.headers.get('User-Agent')),
  };
}

/** One sign-in attempt. method: password | google | demo | register | register_google. Never fails the sign-in itself. */
export async function logLogin(env, request, { userId = null, method, ok }) {
  try {
    const c = clientOf(request);
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO login_events (at, user_id, method, ok, ip, country, region, city, isp, device, os)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(now, userId, method, ok ? 1 : 0, c.ip, c.country, c.region, c.city, c.isp, c.device, c.os),
      env.DB.prepare('DELETE FROM login_events WHERE at < ?').bind(now - KEEP_DAYS * 86_400_000),
    ]);
  } catch (e) {
    console.error('login log', e);
  }
}

// Users already marked for a day in this worker instance: saves a database call on every request.
const seen = new Set();

/** Marks the user as active on their local date: the first request of the day writes one row, the rest change nothing. */
export async function markDay(env, request, userId, date) {
  const key = `${userId}:${date}`;
  if (seen.has(key)) return;
  try {
    const c = clientOf(request);
    await env.DB.prepare(`INSERT OR IGNORE INTO user_days (user_id, date, at, device, os, country, city)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).bind(userId, date, Date.now(), c.device, c.os, c.country, c.city).run();
    if (seen.size > 10_000) seen.clear();
    seen.add(key);
  } catch (e) {
    console.error('day mark', e);
  }
}
