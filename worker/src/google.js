import { randomToken, sha256 } from './auth.js';
import { fail, returnUrl } from './http.js';

/**
 * Sign-in with Google by redirects (a popup is unreliable in the app installed on an iPhone):
 * app → POST /auth/google/start → Google → GET /auth/google/callback → app at #/google/<code> → POST /auth/google.
 * The one-time code works only together with the verifier kept in the browser that started, so a link with
 * somebody else's code signs nobody in.
 */
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
const FLOW_MS = 10 * 60_000;

const redirectUri = (request) => `${new URL(request.url).origin}/api/auth/google/callback`;

/** The Google page to send the person to. purpose: 'login', or 'confirm' — a check before a dangerous change. */
export async function startGoogle(env, request, { challenge, purpose }) {
  if (!/^[0-9a-f]{64}$/.test(String(challenge ?? ''))) fail(400, 'invalid_challenge', 'challenge');
  const now = Date.now();
  const state = randomToken();
  const stateHash = await sha256(state);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM google_flows WHERE expires_at < ?').bind(now),
    env.DB.prepare('INSERT INTO google_flows (state_hash, challenge, purpose, app_url, expires_at) VALUES (?, ?, ?, ?, ?)')
      .bind(stateHash, challenge, purpose, returnUrl(request), now + FLOW_MS),
  ]);
  const query = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID, redirect_uri: redirectUri(request), response_type: 'code',
    scope: 'openid email profile', state, nonce: stateHash, prompt: 'select_account', hl: 'ru',
  });
  return { url: `${AUTH_URL}?${query}` };
}

/** Google sends the browser here; the answer is always a redirect into the app. */
export async function googleCallback(env, request) {
  const q = new URL(request.url).searchParams;
  const stateHash = await sha256(q.get('state') ?? '');
  const flow = await env.DB.prepare('SELECT * FROM google_flows WHERE state_hash = ? AND code_hash IS NULL AND expires_at > ?')
    .bind(stateHash, Date.now()).first();
  const toApp = (what) => new Response(null, {
    status: 302,
    headers: { Location: `${flow?.app_url ?? returnUrl(request)}#/google/${what}`, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' },
  });
  if (!flow) return toApp('failed');
  if (q.get('error') === 'access_denied') return toApp('cancelled');
  if (!q.get('code')) return toApp('failed');
  let claims;
  try {
    claims = await exchange(env, request, q.get('code'));
  } catch (error) {
    console.error('google sign-in', error);
    return toApp('failed');
  }
  if (claims.nonce !== stateHash || claims.email_verified !== true || !claims.sub || !claims.email) return toApp('failed');
  const code = randomToken();
  const name = String(claims.given_name || claims.name || claims.email.split('@')[0]).trim().slice(0, 100);
  const done = await env.DB.prepare(
    'UPDATE google_flows SET code_hash = ?, sub = ?, email = ?, name = ?, expires_at = ? WHERE state_hash = ? AND code_hash IS NULL',
  ).bind(await sha256(code), String(claims.sub), String(claims.email).toLowerCase(), name, Date.now() + FLOW_MS, stateHash).run();
  return toApp(done.meta.changes === 1 ? code : 'failed');
}

/** Google's code → who it is. The id_token comes straight from Google over TLS, so its signature needs no check. */
async function exchange(env, request, code) {
  const res = await fetch(env.GOOGLE_TOKEN_URL ?? TOKEN_URL, {
    method: 'POST',
    body: new URLSearchParams({
      code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: redirectUri(request), grant_type: 'authorization_code',
    }),
  });
  if (!res.ok) throw new Error(`token endpoint ${res.status}: ${await res.text()}`);
  const { id_token: idToken } = await res.json();
  const part = idToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
  const claims = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(part), (c) => c.charCodeAt(0))));
  if (claims.aud !== env.GOOGLE_CLIENT_ID || !ISSUERS.includes(claims.iss) || claims.exp * 1000 < Date.now()) throw new Error('bad id_token');
  return claims;
}

/** The finished trip for the app's code and verifier; spent only by spendFlow. */
export async function findFlow(env, body, purpose) {
  const flow = await env.DB.prepare('SELECT * FROM google_flows WHERE code_hash = ? AND challenge = ? AND purpose = ? AND expires_at > ?')
    .bind(await sha256(String(body.code ?? '')), await sha256(String(body.verifier ?? '')), purpose, Date.now()).first();
  if (!flow) fail(400, 'google_expired');
  return flow;
}

export async function spendFlow(env, flow) {
  const r = await env.DB.prepare('DELETE FROM google_flows WHERE state_hash = ?').bind(flow.state_hash).run();
  if (r.meta.changes !== 1) fail(400, 'google_expired');
}

/** A dangerous change on an account without a password: the same Google account must have just been confirmed. */
export async function confirmByGoogle(env, user, body) {
  const flow = await findFlow(env, body.google ?? {}, 'confirm');
  if (flow.sub !== user.google_sub) fail(400, 'google_other_account');
  await spendFlow(env, flow);
}
