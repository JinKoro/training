import { describe, it, expect } from 'vitest';
import { call, newUser, registerBody } from './helpers';

describe('demo account', () => {
  it('opens with its password only; its password and the account itself cannot be touched', async () => {
    await call('POST', '/auth/register', registerBody({ email: 'test@podhod.test' }));
    expect((await call('POST', '/auth/demo')).status).not.toBe(200); // no way in without the password
    const { status, body: { token } } = await call('POST', '/auth/login', { email: 'test@podhod.test', password: 'password123' });
    expect(status).toBe(200);
    const me = () => call('GET', '/me', undefined, { token });
    expect((await me()).body.user).toMatchObject({ email: 'test@podhod.test', demo: true });
    // even with the right password
    expect((await call('DELETE', '/me', { password: 'password123' }, { token })).status).toBe(403);
    expect((await call('POST', '/me/password', { current: 'password123', next: 'password456' }, { token })).status).toBe(403);
    expect((await me()).status).toBe(200);
  });
  it('an ordinary account is not the demo one', async () => {
    expect((await (await newUser()).get('/me')).body.user.demo).toBe(false);
  });
});
