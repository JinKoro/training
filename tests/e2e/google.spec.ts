import type { Page } from '@playwright/test';
import { test, expect, registerUser, open } from './fixtures';

/** Stands in for Google's page: sends the browser straight back as `who` (or as a cancel). */
async function fakeGoogle(page: Page, who: { sub: string; email: string } | null) {
  await page.unroute('https://accounts.google.com/**');
  await page.route('https://accounts.google.com/**', async (route) => {
    const q = new URL(route.request().url()).searchParams;
    const claims = { iss: 'https://accounts.google.com', aud: q.get('client_id'), exp: Date.now() / 1000 + 600, nonce: q.get('nonce'), email_verified: true, given_name: 'Гоша', ...who };
    const back = new URLSearchParams({ state: q.get('state')!, ...(who ? { code: Buffer.from(JSON.stringify(claims)).toString('base64url') } : { error: 'access_denied' }) });
    await route.fulfill({ contentType: 'text/html', body: `<script>location.replace(${JSON.stringify(`${q.get('redirect_uri')}?${back}`)})</script>` });
  });
}
const id = () => Math.random().toString(36).slice(2);

test('Google: cancel, sign up, set a password, sign out, sign in, delete', async ({ page }) => {
  const who = { sub: id(), email: `g-${id()}@test.dev` };
  await fakeGoogle(page, null);
  await open(page, 'login');
  const back = page.waitForResponse(/google\/callback/);
  await page.getByRole('button', { name: 'Войти через Google' }).click();
  await back;
  await expect(page).toHaveURL(/#\/login/);
  await expect(page.getByRole('heading', { name: 'Вход' })).toBeVisible();

  await fakeGoogle(page, who);
  await open(page, 'register');
  await page.getByRole('button', { name: 'Продолжить с Google' }).click();
  await expect(page.getByText('Шаг 2 из 4')).toBeVisible();
  await page.getByRole('button', { name: /Пропустить/ }).click();
  await expect(page).toHaveURL(/#\/week/);

  await open(page, 'profile');
  await expect(page.getByText('Гоша')).toBeVisible();
  await page.getByRole('link', { name: /Удалить аккаунт/ }).click();
  const del = page.getByRole('button', { name: 'Удалить аккаунт навсегда' });
  await expect(del).toBeDisabled();

  await open(page, 'profile');
  await page.getByRole('button', { name: 'Выйти' }).click();
  await page.getByRole('button', { name: 'Войти через Google' }).click();
  await expect(page).toHaveURL(/#\/week/);

  await open(page, 'profile/delete');
  await page.getByRole('button', { name: 'Подтвердить через Google' }).click();
  await expect(page.getByText('Google подтвердил, что это вы.')).toBeVisible();
  await del.click();
  await expect(page.getByRole('heading', { name: 'Вход' })).toBeVisible();
});

test('Google: the first password of an account', async ({ page }) => {
  await fakeGoogle(page, { sub: id(), email: `g-${id()}@test.dev` });
  await open(page, 'login');
  await page.getByRole('button', { name: 'Войти через Google' }).click();
  await page.getByRole('button', { name: /Пропустить/ }).click();
  await expect(page).toHaveURL(/#\/week/);
  await open(page, 'profile/password');
  await page.getByRole('button', { name: 'Подтвердить через Google' }).click();
  await page.getByLabel('Новый пароль', { exact: true }).fill('password123');
  await page.getByLabel('Новый пароль ещё раз').fill('password123');
  await page.getByRole('button', { name: 'Сохранить' }).click();
  await expect(page.getByText('Пароль задан')).toBeVisible();
  await expect(page.getByText('Сменить ›')).toBeVisible();
});

test('Google: an e-mail that already has an account asks for its password once', async ({ page, allowErrors }) => {
  allowErrors(/http 401 POST \/api\/auth\/google|status of 401/);
  const u = await registerUser();
  await fakeGoogle(page, { sub: id(), email: u.email });
  await open(page, 'login');
  await page.getByRole('button', { name: 'Войти через Google' }).click();
  await expect(page.getByRole('heading', { name: 'Аккаунт уже есть' })).toBeVisible();
  await page.getByLabel('Пароль', { exact: true }).fill('wrong-password');
  await page.getByRole('button', { name: 'Войти и связать с Google' }).click();
  await expect(page.getByText('Неверный пароль')).toBeVisible();
  await page.getByLabel('Пароль', { exact: true }).fill(u.password);
  await page.getByRole('button', { name: 'Войти и связать с Google' }).click();
  await expect(page).toHaveURL(/#\/week/);
});
