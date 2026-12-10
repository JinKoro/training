import { createHash, randomBytes } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import { BASE, call, newUser, uniq } from './helpers';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const person = () => ({ sub: uniq('g'), email: `${uniq('G')}@Gmail.example` });

/** The whole trip to Google and back: what the app gets in its address, with the verifier. */
async function trip(who: { sub: string; email: string }, opts: { purpose?: string; claims?: object; query?: object } = {}) {
  const verifier = randomBytes(32).toString('hex');
  const start = await call('POST', '/auth/google/start', { challenge: sha(verifier), purpose: opts.purpose ?? 'login' }, { headers: { Origin: 'http://localhost:5173' } });
  expect(start.status).toBe(200);
  const g = new URL(start.body.url).searchParams;
  const claims = { iss: 'https://accounts.google.com', aud: g.get('client_id'), exp: Date.now() / 1000 + 600, nonce: g.get('nonce'), email_verified: true, given_name: 'Гугл', ...who, ...opts.claims };
  const q = new URLSearchParams({ state: g.get('state')!, code: Buffer.from(JSON.stringify(claims)).toString('base64url'), ...opts.query });
  const callback = `${BASE}/api/auth/google/callback?${q}`;
  const r = await fetch(callback, { redirect: 'manual' });
  expect(r.status).toBe(302);
  const to = r.headers.get('Location')!;
  return { code: to.split('#/google/')[1], verifier, to, callback };
}
const finish = (t: { code: string; verifier: string }, password?: string) => call('POST', '/auth/google', { code: t.code, verifier: t.verifier, password });

describe('sign-in with Google', () => {
  it('a new person gets an account without a password, the second time signs into it', async () => {
    const who = person();
    const t = await trip(who);
    expect(t.to).toMatch(/^http:\/\/localhost:5173\/training\/#\/google\/[0-9a-f]{64}$/);
    const r = await finish(t);
    expect(r.status).toBe(201);
    expect(r.body.isNew).toBe(true);
    const me = await call('GET', '/me', undefined, { token: r.body.token });
    expect(me.body.user).toMatchObject({ email: who.email.toLowerCase(), hasPassword: false });
    expect(me.body.profile.name).toBe('Гугл');
    expect((await finish(t)).body.error).toBe('google_expired'); // the code works once
    const again = await finish(await trip({ ...who, email: 'changed@gmail.example' })); // found by Google id, not by e-mail
    expect(again.body.isNew).toBe(false);
    expect((await call('GET', '/me', undefined, { token: again.body.token })).body.user.id).toBe(me.body.user.id);
    // no password fits
    for (const password of ['', 'password123']) expect((await call('POST', '/auth/login', { email: who.email, password })).status).toBe(401);
  });

  it('an account with this e-mail is linked only after its password', async () => {
    const c = await newUser();
    const who = { sub: uniq('g'), email: c.email };
    const t = await trip(who);
    const ask = await finish(t);
    expect(ask.body).toEqual({ needPassword: true, email: c.email });
    expect((await finish(t, 'wrong-password')).status).toBe(401);
    const r = await finish(t, 'password123');
    expect(r.status).toBe(200);
    const uid = (await c.get('/me')).body.user.id;
    expect((await call('GET', '/me', undefined, { token: r.body.token })).body.user).toMatchObject({ id: uid, hasPassword: true });
    expect((await finish(await trip(who))).body.token).toBeTruthy(); // no password any more
    expect((await finish(await trip({ sub: uniq('g'), email: c.email }))).status).toBe(409); // another Google account
  });

  it('password guesses through Google are limited like ordinary sign-in', async () => {
    const c = await newUser();
    const t = await trip({ sub: uniq('g'), email: c.email });
    for (let i = 0; i < 10; i++) expect((await finish(t, 'wrong-password')).status).toBe(401);
    const r = await finish(t, 'password123');
    expect(r.status).toBe(429);
    expect(r.body.retryAfter).toBeGreaterThan(0);
    // not to lock this address out for the other tests
    const { execSync } = await import('node:child_process');
    execSync(`npx wrangler@4 d1 execute training --local --persist-to ../tests/api/.state --command "DELETE FROM login_attempts"`, { cwd: 'worker', stdio: 'pipe', env: { ...process.env, CI: '1' } });
  });

  it('the code is useless without the verifier, the state works once', async () => {
    const t = await trip(person());
    expect((await finish({ code: t.code, verifier: 'other' })).body.error).toBe('google_expired');
    const replay = await fetch(t.callback, { redirect: 'manual' });
    expect(replay.headers.get('Location')).toMatch(/#\/google\/failed$/);
    expect((await finish(t)).status).toBe(201);
  });

  it.each([
    ['another app’s token', { claims: { aud: 'other' } }], ['a wrong issuer', { claims: { iss: 'https://evil.example' } }],
    ['an expired token', { claims: { exp: 1 } }], ['a wrong nonce', { claims: { nonce: 'x' } }],
    ['an unverified e-mail', { claims: { email_verified: false } }], ['a refused code', { query: { code: 'bad' } }], ['an unknown state', { query: { state: 'x' } }],
  ])('refuses %s', async (_, opts) => {
    expect((await trip(person(), opts)).code).toBe('failed');
  });

  it('a cancel at Google comes back as a cancel; bad start is refused', async () => {
    expect((await trip(person(), { query: { error: 'access_denied' } })).code).toBe('cancelled');
    expect((await call('POST', '/auth/google/start', { challenge: 'x', purpose: 'login' })).status).toBe(400);
    expect((await call('POST', '/auth/google/start', { challenge: sha('x'), purpose: 'other' })).status).toBe(400);
  });
});

describe('account without a password', () => {
  it('sets the first password only after Google confirms the same person', async () => {
    const who = person();
    const { token } = (await finish(await trip(who))).body;
    const set = (google?: unknown) => call('POST', '/me/password', { next: 'newpassword1', google }, { token });
    expect((await set()).status).toBe(400);
    expect((await set(await trip(who))).body.error).toBe('google_expired'); // a sign-in trip is no confirmation
    expect((await set(await trip(person(), { purpose: 'confirm' }))).body.error).toBe('google_other_account');
    expect((await set(await trip(who, { purpose: 'confirm' }))).status).toBe(200);
    expect((await call('POST', '/auth/login', { email: who.email, password: 'newpassword1' })).status).toBe(200);
    expect((await call('GET', '/me', undefined, { token })).body.user.hasPassword).toBe(true);
  });

  it('is deleted only after Google confirms', async () => {
    const who = person();
    const { token } = (await finish(await trip(who))).body;
    expect((await call('DELETE', '/me', { password: '' }, { token })).status).toBe(400);
    expect((await call('DELETE', '/me', { google: await trip(who, { purpose: 'confirm' }) }, { token })).status).toBe(200);
    expect((await finish(await trip(who))).body.isNew).toBe(true);
  });
});
