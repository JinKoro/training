import { test, expect, open, today } from './fixtures';

const D = today();

test('raw ⇄ cooked: from the food day, both ways, kept for the next meal', async ({ authed: page }) => {
  await open(page, `food/${D}`);
  await page.getByRole('link', { name: 'Пересчёт сырого и готового веса' }).click();
  await page.getByLabel('Сырое, г').fill('350');
  await page.getByLabel('Готовое, г').fill('250');
  await expect(page.getByText('Ужарилось на 28,6%')).toBeVisible();
  await page.getByLabel('В сыром виде, г').fill('110');
  await expect(page.getByLabel('В готовом виде, г')).toHaveValue('78,6');
  await page.getByLabel('В готовом виде, г').fill('125');
  await expect(page.getByLabel('В сыром виде, г')).toHaveValue('175');
  await page.reload();
  await expect(page.getByLabel('Сырое, г')).toHaveValue('350');
  await expect(page.getByLabel('В сыром виде, г')).toHaveValue('175');
  await page.getByRole('button', { name: 'Сбросить' }).click();
  await expect(page.getByLabel('Сырое, г')).toHaveValue('');
});

test('a product takes protein, fat and carbs to hundredths, new and edited', async ({ authed: page }) => {
  await open(page, `food/${D}/new-product/snack/-`);
  await page.getByLabel('Название').fill('Творожный сыр сотые');
  await expect(page.getByText('Творожный сыр', { exact: true })).toBeVisible();
  await page.getByLabel('Белки, г').fill('5,25');
  await page.getByLabel('Жиры, г').fill('22.15');
  await page.getByLabel('Углеводы, г').fill('3,75');
  await page.getByRole('button', { name: 'Сохранить и выбрать вес' }).click();
  await expect(page.getByRole('heading', { name: 'Творожный сыр сотые' })).toBeVisible();
  await page.getByRole('button', { name: 'Меню' }).click();
  await page.getByRole('link', { name: 'Изменить' }).click();
  await expect(page.getByLabel('Белки, г')).toHaveValue('5,25');
  await expect(page.getByLabel('Жиры, г')).toHaveValue('22,15');
  await page.getByLabel('Белки, г').fill('5,37');
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await page.getByRole('button', { name: 'Меню' }).click();
  await page.getByRole('link', { name: 'Изменить' }).click();
  await expect(page.getByLabel('Белки, г')).toHaveValue('5,37');
});
