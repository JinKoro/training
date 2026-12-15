import { test, expect, open, today, addEntry, type Page } from './fixtures';

const D = today();
const meal = (page: Page, name: string) => page.locator('.card.col', { has: page.locator('b', { hasText: new RegExp(`^${name}$`) }) });

test('meal cards start open, fold to their macros and open again', async ({ authed: page, user }) => {
  // Гречка варёная 4 / 1 / 21 per 100 g -> 200 g is Б 8 · Ж 2 · У 42.
  await addEntry(user.token, D, 'lunch', 'Гречка варёная', 200);
  await open(page, `food/${D}`);
  const lunch = meal(page, 'Обед');
  const toggle = lunch.getByRole('button', { name: /^Обед:/ });
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(lunch.getByText('Гречка варёная')).toBeVisible();
  await expect(lunch.getByText('Б 8 · Ж 2 · У 42')).toHaveCount(0);

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(lunch.getByText('Гречка варёная')).toHaveCount(0);
  await expect(lunch.getByRole('link', { name: '+ Создать блюдо' })).toHaveCount(0);
  await expect(lunch.getByText('Б 8 · Ж 2 · У 42')).toBeVisible();
  await expect(lunch.getByRole('link', { name: 'Добавить' })).toBeVisible();
  // the other meals stay open; an empty one shows zeros when folded
  await expect(meal(page, 'Завтрак').getByRole('button', { name: /^Завтрак:/ })).toHaveAttribute('aria-expanded', 'true');
  await meal(page, 'Ужин').getByRole('button', { name: /^Ужин:/ }).click();
  await expect(meal(page, 'Ужин').getByText('Б 0 · Ж 0 · У 0')).toBeVisible();

  await toggle.click();
  await expect(lunch.getByText('Гречка варёная')).toBeVisible();
  await expect(lunch.getByText('Б 8 · Ж 2 · У 42')).toHaveCount(0);
});
