import { describe, expect, it } from 'vitest';
import { call, localSql, registerBody } from './helpers';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

describe('tracking: sign-ins and days of use go to the database', () => {
  it('logs sign-up, a wrong password, a sign-in and an unknown e-mail with method, result and device', async () => {
    const body = registerBody();
    const email = body.email as string;
    const reg = await call('POST', '/auth/register', body, { headers: { 'User-Agent': IPHONE } });
    expect(reg.status).toBe(201);
    expect((await call('POST', '/auth/login', { email, password: 'wrong-pass' }, { headers: { 'User-Agent': WINDOWS } })).status).toBe(401);
    expect((await call('POST', '/auth/login', { email, password: 'password123' }, { headers: { 'User-Agent': WINDOWS } })).status).toBe(200);
    const id = localSql(`SELECT id FROM users WHERE email = '${email}'`)[0].id;
    const rows = localSql(`SELECT method, ok, device, os FROM login_events WHERE user_id = ${id} ORDER BY id`);
    expect(rows).toEqual([
      { method: 'register', ok: 1, device: 'phone', os: 'ios' },
      { method: 'password', ok: 0, device: 'desktop', os: 'windows' },
      { method: 'password', ok: 1, device: 'desktop', os: 'windows' },
    ]);

    const before = localSql('SELECT count(*) n FROM login_events WHERE user_id IS NULL AND ok = 0')[0].n;
    expect((await call('POST', '/auth/login', { email: 'nobody-tracked@test.example', password: 'password123' })).status).toBe(401);
    expect(localSql('SELECT count(*) n FROM login_events WHERE user_id IS NULL AND ok = 0')[0].n).toBe(before + 1);
  });

  it('marks a day of use once per user and local date, from the first request', async () => {
    const body = registerBody();
    const reg = await call('POST', '/auth/register', body);
    const token = reg.body.token;
    const date = '2031-03-04';
    for (const ua of [IPHONE, WINDOWS]) {
      expect((await call('GET', '/me', undefined, { token, date, headers: { 'User-Agent': ua } })).status).toBe(200);
    }
    expect((await call('GET', '/me', undefined, { token, date: '2031-03-05', headers: { 'User-Agent': WINDOWS } })).status).toBe(200);
    const id = localSql(`SELECT id FROM users WHERE email = '${body.email}'`)[0].id;
    expect(localSql(`SELECT date, device, os FROM user_days WHERE user_id = ${id} ORDER BY date`)).toEqual([
      { date: '2031-03-04', device: 'phone', os: 'ios' },
      { date: '2031-03-05', device: 'desktop', os: 'windows' },
    ]);
  });

  it('a deleted account takes its sign-ins and days with it', async () => {
    const body = registerBody();
    const reg = await call('POST', '/auth/register', body);
    await call('GET', '/me', undefined, { token: reg.body.token });
    const id = localSql(`SELECT id FROM users WHERE email = '${body.email}'`)[0].id;
    expect((await call('DELETE', '/me', { password: 'password123' }, { token: reg.body.token })).status).toBe(200);
    expect(localSql(`SELECT count(*) n FROM login_events WHERE user_id = ${id}`)[0].n).toBe(0);
    expect(localSql(`SELECT count(*) n FROM user_days WHERE user_id = ${id}`)[0].n).toBe(0);
  });
});
