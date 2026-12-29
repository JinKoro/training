import { corsHeaders, fail } from './http.js';

const KEEP = 86_400_000; // answers are kept for a day
const STALE = 30_000; // a write that has not finished in this long died: a repeat may run it again
const WAIT = 8_000; // how long a repeat waits for the first one to finish

/**
 * Runs a write once per key: a repeat with the same key (the app got no answer and sent it again) gets the first
 * one's answer instead of adding everything twice. A write that failed is forgotten, so it can be tried again.
 */
export async function once(request, env, userId, key, run) {
  const until = Date.now() + WAIT;
  for (;;) {
    const now = Date.now();
    const claimed = await env.DB.prepare(`INSERT INTO request_keys (user_id, key, at) VALUES (?1, ?2, ?3)
      ON CONFLICT (user_id, key) DO UPDATE SET at = ?3 WHERE status IS NULL AND at < ?4 RETURNING key`).bind(userId, key, now, now - STALE).first();
    if (claimed) break;
    const r = await env.DB.prepare('SELECT status, body FROM request_keys WHERE user_id = ? AND key = ?').bind(userId, key).first();
    if (r?.status) return new Response(r.body, { status: r.status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders(request) } });
    if (now > until) fail(503, 'busy');
    await new Promise((f) => setTimeout(f, 300));
  }
  const forget = () => env.DB.prepare('DELETE FROM request_keys WHERE user_id = ? AND key = ?').bind(userId, key).run().catch(() => {});
  let res;
  try { res = await run(); } catch (e) { await forget(); throw e; }
  if (res.status >= 300) { await forget(); return res; }
  try {
    await env.DB.batch([
      env.DB.prepare('UPDATE request_keys SET status = ?, body = ? WHERE user_id = ? AND key = ?').bind(res.status, await res.clone().text(), userId, key),
      env.DB.prepare('DELETE FROM request_keys WHERE at < ?').bind(Date.now() - KEEP),
    ]);
  } catch (e) { console.error('request key', e); } // the write itself is done
  return res;
}
