import { test, expect, open, call, today, toast } from './fixtures';

/** Lost answers, a server that never answers, and turning the phone. */
const fill = async (page: import('@playwright/test').Page, name: string) => {
  await open(page, `food/${today()}/new-product/lunch/-`);
  await page.getByLabel('Название').fill(name);
  await page.getByLabel('Белки, г').fill('10');
};

test('a new product whose answer is lost: sent again, saved once, its weight screen opens', async ({ authed: page, user, allowErrors }) => {
  allowErrors(/requestfailed: POST|ERR_FAILED/);
  let n = 0;
  await page.route('**/api/products?rk=*', async (r) => { if (n++ === 0) { await r.fetch(); await r.abort(); } else await r.continue(); });
  await fill(page, 'Потерянный ответ');
  await page.getByRole('button', { name: 'Сохранить и выбрать вес' }).click();
  await expect(page).toHaveURL(/\/item\/product\/\d+\/lunch/);
  await expect(page.getByRole('heading', { name: 'Потерянный ответ' })).toBeVisible();
  expect(n).toBe(2);
  expect((await call(user.token, 'GET', '/products?mine=1')).products).toHaveLength(1);
});

test('the server never answers: the button frees itself, a second press does not double the product', async ({ authed: page, user, allowErrors }) => {
  allowErrors(/requestfailed: POST/);
  test.setTimeout(90_000);
  let dead = true;
  await page.route('**/api/products?rk=*', async (r) => { if (dead) await r.fetch(); /* lands, never answered */ else await r.continue(); });
  await fill(page, 'Без ответа');
  await page.locator('button.btn.big').click();
  await expect(page.locator('button.btn.big')).toHaveAttribute('aria-busy', 'true');
  await expect(toast(page)).toHaveText('Нет связи с сервером', { timeout: 32_000 });
  dead = false;
  await page.getByRole('button', { name: 'Сохранить и выбрать вес' }).click();
  await expect(page).toHaveURL(/\/item\/product\/\d+\/lunch/);
  expect((await call(user.token, 'GET', '/products?mine=1')).products).toHaveLength(1);
});

test('search that fails shows «Повторить», not an endless skeleton', async ({ authed: page, allowErrors }) => {
  allowErrors(/products\?q=|ERR_FAILED/);
  let dead = true;
  await page.route('**/api/products?q=*', (r) => (dead ? r.abort() : r.continue()));
  await open(page, `food/${today()}/add/lunch`);
  await page.getByLabel('Поиск по всем продуктам и блюдам').fill('гречка');
  await expect(page.getByText('Нет связи с сервером')).toBeVisible();
  dead = false;
  await page.getByRole('button', { name: 'Повторить' }).click();
  await expect(page.getByRole('link', { name: /Гречка варёная/ }).first()).toBeVisible();
});

test('own products and dishes come first in the search', async ({ authed: page, user }) => {
  const { product } = await call(user.token, 'POST', '/products', { name: 'Каша гречка моя', protein: 10, fat: 1, carbs: 20 });
  await call(user.token, 'POST', '/dishes', { name: 'Суп гречка', cookedWeight: 100, meals: ['lunch'], ingredients: [{ productId: product.id, grams: 100 }] });
  await open(page, `food/${today()}/add/lunch`);
  await page.getByLabel('Поиск по всем продуктам и блюдам').fill('гречка');
  const rows = page.getByRole('link', { name: /^Выбрать вес: / });
  await expect(rows.nth(0)).toHaveAccessibleName('Выбрать вес: Суп гречка');
  await expect(rows.nth(1)).toHaveAccessibleName('Выбрать вес: Каша гречка моя');
  await expect(rows.nth(2)).toHaveAccessibleName(/Гречка/);
});

test('a big phone turned and back: what is typed stays, the menu is in place and works', async ({ authed: page }) => {
  const turn = async (width: number, height: number) => { await page.setViewportSize({ width, height }); await page.waitForTimeout(1300); };
  await turn(440, 956);
  await fill(page, 'Не потеряться');
  await turn(956, 440);
  await expect(page.locator('.shell-m')).toBeVisible(); // still the phone layout
  await turn(440, 956);
  await expect(page.getByLabel('Название')).toHaveValue('Не потеряться');
  await open(page, 'week');
  for (let i = 0; i < 2; i++) {
    await turn(956, 440); await turn(440, 956);
    const bar = (await page.locator('.tabbar').boundingBox())!;
    expect(Math.round(bar.y + bar.height)).toBe(956);
    for (const [name, url] of [['Еда', /#\/food/], ['Журнал', /#\/log/], ['Неделя', /#\/week/]] as const) {
      await page.getByRole('navigation', { name: 'Разделы' }).getByRole('link', { name }).tap();
      await expect(page).toHaveURL(url);
    }
  }
});
