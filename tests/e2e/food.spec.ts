import { test, expect, open, sheet, toast, today, addDays, weekStart, WD_SHORT, weekdayIdx, addEntry, call, fmt, dayMonth, type Page } from './fixtures';

const D = today();
const meal = (page: Page, name: string) => page.locator('.card.col', { has: page.locator('b', { hasText: new RegExp(`^${name}$`) }) });
const entryRow = (page: Page, name: string) => page.locator('button.row', { hasText: name });
const search = (page: Page) => page.getByLabel('Поиск по всем продуктам');
/** Гречка варёная: 4 / 1 / 21 per 100 g, no label kcal -> 109 kcal per 100 g. */
const BUCK = { p: 4, f: 1, c: 21, k: 109 };

test.describe('Food diary', () => {
  test('add via search, weights screen, edit, delete; search history', async ({ authed: page, user }) => {
    await open(page, `food/${D}`);
    await expect(page.getByRole('heading', { name: `Сегодня, ${dayMonth(D)}` })).toBeVisible();
    const normK = 150 * 4 + 70 * 9 + 250 * 4; // rest-day norm, no program
    await expect(page.getByText(`Осталось ${fmt(normK)} ккал`)).toBeVisible();
    await meal(page, 'Завтрак').getByRole('link', { name: 'Добавить' }).click();
    await expect(page).toHaveURL(new RegExp(`#/food/${D}/add/breakfast`));
    await expect(page.getByRole('tab', { name: 'Недавние' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByText('За последние 3 дня завтраков не было')).toBeVisible();

    await search(page).fill('гречка вар');
    await page.getByRole('link', { name: /Гречка варёная/ }).first().click();
    await expect(page.getByRole('heading', { name: 'Гречка варёная' })).toBeVisible();
    // the weight starts empty: nothing is added until it is typed or picked
    await expect(page.getByLabel('Граммы')).toHaveValue('');
    await expect(page.getByLabel('Граммы')).toBeFocused(); // ready to type at once
    await expect(page.getByLabel('Граммы')).toHaveAttribute('placeholder', '0');
    await expect(page.getByRole('button', { name: 'Добавить в завтрак' })).toBeDisabled();
    await page.getByRole('button', { name: '150 г' }).click();
    await expect(page.getByLabel('Граммы')).toHaveValue('150');
    await expect(page.locator('.num', { hasText: fmt(BUCK.k * 1.5) }).first()).toBeVisible();
    await page.getByLabel('Граммы').fill('0');
    await expect(page.getByRole('button', { name: 'Добавить в завтрак' })).toBeDisabled();
    await page.getByLabel('Граммы').fill('150');
    await page.getByRole('button', { name: 'Добавить в завтрак' }).click();
    await expect(page.getByText(/^Выбрано 150 г · /)).toBeVisible();
    // only picked so far: the green button puts it into the diary
    expect((await call(user.token, 'GET', `/diary?from=${D}&to=${D}`)).entries).toEqual([]);
    // back to the same search, the back button now counts what was picked
    await expect(search(page)).toHaveValue('гречка вар');
    await page.getByRole('button', { name: 'Готово, выбрано: 1' }).click();
    await expect(page).toHaveURL(new RegExp(`#/food/${D}$`));

    const row = entryRow(page, 'Гречка варёная');
    await expect(row).toContainText('150 г');
    await expect(row).toContainText(fmt(BUCK.k * 1.5));
    await expect(meal(page, 'Завтрак')).toContainText(`${fmt(BUCK.k * 1.5)} ккал`);
    await expect(page.getByRole('img', { name: `Съедено ${Math.round(BUCK.k * 1.5)} из ${normK} ккал` })).toBeVisible();
    await expect(page.getByText(`Осталось ${fmt(normK - Math.round(BUCK.k * 1.5))} ккал`)).toBeVisible();

    // edit the amount
    await row.click();
    const es = sheet(page, 'Гречка варёная');
    await expect(es).toContainText('109 ккал на 100 г');
    await es.getByRole('button', { name: 'Больше' }).click();
    await expect(es.getByLabel('Граммы')).toHaveValue('200');
    await es.getByRole('button', { name: 'Сохранить' }).click();
    await expect(row).toContainText('200 г');
    await expect(row).toContainText(fmt(BUCK.k * 2));
    // grams with a comma or a dot, to hundredths (a pack of 62,5 g)
    await row.click();
    await es.getByLabel('Граммы').fill('62.555');
    await expect(es.getByLabel('Граммы')).toHaveValue('62,55');
    await es.getByLabel('Граммы').fill('62,5');
    await es.getByRole('button', { name: 'Сохранить' }).click();
    await expect(row).toContainText('62,5 г');
    await row.click();
    await expect(es.getByLabel('Граммы')).toHaveValue('62,5');
    await es.getByLabel('Граммы').fill('200');
    await es.getByRole('button', { name: 'Сохранить' }).click();
    await expect(row).toContainText('200 г');

    // search history: shown on an empty focused field
    await meal(page, 'Обед').getByRole('link', { name: 'Добавить' }).click();
    await search(page).click();
    await expect(page.getByText('История поиска')).toBeVisible();
    await expect(page.getByRole('button', { name: 'гречка вар', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'гречка вар', exact: true }).click();
    await expect(search(page)).toHaveValue('гречка вар');
    await page.getByRole('button', { name: 'Очистить' }).click();
    await search(page).click();
    await page.getByRole('button', { name: 'Убрать «гречка вар» из истории' }).click();
    await expect(page.getByText('История поиска')).toBeHidden();
    await expect.poll(async () => (await call(user.token, 'GET', '/food/searches')).searches).toEqual([]);
    await page.getByRole('link', { name: '‹ Еда' }).click();

    // delete
    await row.click();
    await sheet(page, 'Гречка варёная').getByRole('button', { name: 'Удалить из дневника' }).click();
    await expect(row).toHaveCount(0);
    await expect(meal(page, 'Завтрак')).toContainText('0 ккал');
  });

  test('new product: form validation, save, add; duplicate barcode; edit and delete own product', async ({ authed: page, user, allowErrors }) => {
    allowErrors(/409/);
    // deleting the product refetches its own '/products/<id>' cache entry -> 404 (same bug as workouts, see workout.spec.ts)
    allowErrors(/404 .*\/api\/products\/\d+$|http 404 GET \/api\/products\/\d+$/);
    const code = `46${Date.now().toString().slice(-11)}`;
    await call(user.token, 'POST', '/products', { name: 'Чужой продукт', protein: 1, fat: 1, carbs: 1, barcode: code });
    await open(page, `food/${D}/add/snack`);
    await page.getByRole('link', { name: 'Продукт' }).click();
    await expect(page.getByText('Новый продукт')).toBeVisible();
    const save = page.getByRole('button', { name: 'Сохранить и выбрать вес' });
    await expect(save).toBeDisabled();
    await page.getByLabel('Название').fill('Т');
    await page.getByLabel('Белки, г').fill('120');
    await expect(page.getByLabel('Белки, г')).toHaveAttribute('aria-invalid', 'true');
    await page.getByLabel('Белки, г').fill('20');
    await expect(page.getByLabel('Белки, г')).toHaveAttribute('aria-invalid', 'false');
    await page.getByLabel('Жиры, г').fill('10,5');
    await page.getByLabel('Углеводы, г').fill('80');
    await expect(page.getByLabel('Углеводы, г')).toHaveAttribute('aria-invalid', 'true'); // 110,5 g in 100 g
    await page.getByLabel('Углеводы, г').fill('50');
    await expect(save).toBeDisabled(); // name too short
    await page.getByLabel('Название').fill('Батончик тестовый');
    await expect(page.getByText('В библиотеке: Батончик тестовый')).toBeVisible();
    // a nutrient left empty is 0 (a label with protein and fat only)
    await page.getByLabel('Углеводы, г').fill('');
    await expect(save).toBeEnabled();
    await expect(page.getByLabel('Калории')).toHaveAttribute('placeholder', String(Math.round(20 * 4 + 10.5 * 9)));
    await page.getByLabel('Углеводы, г').fill('50');
    await page.getByLabel('Бренд').fill('Е2Е');
    await expect(page.getByText('В библиотеке: Е2Е · Батончик тестовый')).toBeVisible();
    await expect(page.getByLabel('Калории')).toHaveAttribute('placeholder', String(Math.round(20 * 4 + 10.5 * 9 + 50 * 4)));
    await page.getByLabel('Калории').fill('1000');
    await expect(page.getByLabel('Калории')).toHaveAttribute('aria-invalid', 'true');
    await expect(save).toBeDisabled();
    await page.getByLabel('Калории').fill('380');
    await page.getByLabel('Штрихкод').fill('123');
    await expect(page.getByLabel('Штрихкод')).toHaveAttribute('aria-invalid', 'true');
    await expect(save).toBeDisabled();
    await page.getByLabel('Штрихкод').fill(code);
    await save.click();
    await expect(page.getByText('Такой штрихкод уже есть')).toBeVisible();
    await expect(page.getByRole('button', { name: /Чужой продукт/ })).toBeVisible();
    await page.getByLabel('Штрихкод').fill('');
    await expect(page.getByText('Без штрихкода продукт будет только вашим: другие его не увидят.')).toBeVisible();
    // «Заполнить по фото»: a sheet with the camera or the gallery; the gallery input has no capture (photos taken earlier)
    await page.getByRole('button', { name: 'Заполнить по фото упаковки, AI' }).click();
    const ps = sheet(page, 'Фото упаковки');
    await expect(ps.getByRole('button', { name: /^Сфотографировать/ })).toBeVisible();
    await expect(ps.getByRole('button', { name: /^Выбрать из галереи/ })).toBeVisible();
    await expect(page.getByTestId('label-gallery')).not.toHaveAttribute('capture');
    await page.keyboard.press('Escape');
    await expect(ps).toBeHidden();
    await save.click();

    await expect(page.getByRole('heading', { name: 'Е2Е · Батончик тестовый' })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`#/food/${D}/item/product/\\d+/snack`));
    await page.getByRole('button', { name: '200 г' }).click();
    await expect(page.locator('.num', { hasText: '760' }).first()).toBeVisible(); // label kcal 380 × 2
    await page.getByRole('button', { name: 'Добавить в перекус' }).click();
    await page.getByRole('button', { name: 'Готово, выбрано: 1' }).click();
    await expect(entryRow(page, 'Батончик тестовый')).toContainText('760');

    // edit own product from its weights screen
    await meal(page, 'Перекус').getByRole('link', { name: 'Добавить' }).click();
    await search(page).fill('Батончик тестовый');
    await page.getByRole('link', { name: /Батончик тестовый/ }).first().click();
    await page.getByRole('button', { name: 'Меню' }).click();
    await sheet(page, 'Продукт').getByRole('link', { name: 'Изменить' }).click();
    await expect(page.getByText('Изменить продукт')).toBeVisible();
    await expect(page.getByLabel('Белки, г')).toHaveValue('20');
    await page.getByLabel('Белки, г').fill('25');
    await page.getByRole('button', { name: 'Сохранить' }).click();
    await expect(page.getByRole('heading', { name: 'Е2Е · Батончик тестовый' })).toBeVisible();
    const { products } = await call(user.token, 'GET', '/products?mine=1');
    expect(products.find((p: { title: string }) => p.title === 'Батончик тестовый').protein).toBe(25);

    // delete it
    await page.getByRole('button', { name: 'Меню' }).click();
    await sheet(page, 'Продукт').getByRole('button', { name: 'Удалить продукт' }).click();
    await sheet(page, 'Продукт').getByRole('button', { name: 'Да, удалить' }).click();
    await expect(toast(page)).toHaveText('Продукт удалён');
    expect((await call(user.token, 'GET', '/products?mine=1')).products.map((p: { title: string }) => p.title)).not.toContain('Батончик тестовый');
    // the diary entry keeps its copy
    await open(page, `food/${D}`);
    await expect(entryRow(page, 'Батончик тестовый')).toBeVisible();
  });

  test('a shared product cannot be changed; own kcal and macros go into this one entry only', async ({ authed: page, user }) => {
    await open(page, `food/${D}/add/lunch`);
    await search(page).fill('гречка вар');
    await page.getByRole('link', { name: /Гречка варёная/ }).first().click();
    await expect(page.getByText('109 ккал на 100 г')).toBeVisible();
    // no «⋯»: only the user's own product can be changed or deleted
    await expect(page.getByRole('button', { name: 'Меню', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Свои ккал и БЖУ' }).click();
    await page.getByLabel('Калории').fill('274,5');
    await page.getByRole('button', { name: '150 г' }).click();
    await expect(page.locator('.num', { hasText: '411,8' }).first()).toBeVisible(); // label kcal with tenths -> one decimal
    await page.getByLabel('Белки, г').fill('120');
    await expect(page.getByRole('button', { name: 'Добавить в обед' })).toBeDisabled();
    await page.getByLabel('Белки, г').fill('4');
    await page.getByRole('button', { name: 'Добавить в обед' }).click();
    await page.getByRole('button', { name: 'Готово, выбрано: 1' }).click();
    await expect.poll(async () => (await call(user.token, 'GET', `/diary?from=${D}&to=${D}`)).entries.length).toBe(1);
    const { entries } = await call(user.token, 'GET', `/diary?from=${D}&to=${D}`);
    expect(entries[0]).toMatchObject({ grams: 150, kcal: 274.5, protein: 4 });
    const { product } = await call(user.token, 'GET', `/products/${entries[0].productId}`);
    expect(product.kcal).not.toBe(274.5); // the library keeps its values
  });

  test('new dish: button first, ingredients via the add search, weight sheet, totals; dish from a meal', async ({ authed: page, user }) => {
    await addEntry(user.token, D, 'dinner', 'Куриная грудка', 120); // a recent dinner food for the quick «+»
    await open(page, `food/${D}/add/dinner`);
    await page.getByRole('tab', { name: 'Блюда' }).click();
    const newDish = page.getByRole('link', { name: '+ Новое блюдо' });
    const empty = page.getByText('Для ужина блюд пока нет');
    await expect(empty).toBeVisible();
    // «+ Новое блюдо» comes first, above the list
    expect((await newDish.boundingBox())!.y).toBeLessThan((await empty.boundingBox())!.y);
    await newDish.click();
    const done = page.getByRole('button', { name: 'Готово' });
    await expect(done).toBeDisabled();
    await expect(page.getByPlaceholder('Например, омлет с сыром')).toBeVisible();
    await page.getByLabel('Название').fill('Гречка с курицей');
    const ings = page.getByRole('region', { name: 'Ингредиенты' });
    const ing = (n: string) => ings.locator('button.row', { hasText: n });

    // «+» → the add search in ingredient mode → weights → «Добавить в блюдо»
    await page.getByRole('button', { name: 'Добавить ингредиент' }).click();
    await expect(page.getByText('Ингредиент', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '‹ Блюдо' })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Недавние' })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Блюда' })).toHaveCount(0);
    await search(page).fill('Гречка вар');
    await page.locator('button.row', { hasText: 'Гречка варёная' }).first().click();
    await expect(page.getByRole('button', { name: 'Свои ккал и БЖУ' })).toHaveCount(0);
    await page.getByLabel('Граммы').fill('200');
    await page.getByRole('button', { name: 'Добавить в блюдо' }).click();
    await expect(page.getByLabel('Название')).toHaveValue('Гречка с курицей'); // the draft is kept
    await expect(ing('Гречка варёная')).toContainText('200 г · Б 8 Ж 2 У 42');
    await expect(ing('Гречка варёная')).toContainText('218');

    // quick «+» on a recent row adds straight into the dish
    await page.getByRole('button', { name: 'Добавить ингредиент' }).click();
    await page.getByRole('button', { name: 'Добавить Куриная грудка' }).click();
    await expect(ing('Куриная грудка')).toContainText('120 г');
    const kOf = (gb: number, gc: number) => gb * 1.09 + gc * (23 * 4 + 1.5 * 9) / 100;
    await expect(ings).toContainText(`${fmt(kOf(200, 120))} ккал`);
    const total = page.locator('div', { hasText: /^Всё блюдо · / });
    await expect(total).toContainText('Всё блюдо · 320 г');
    await expect(total).toContainText(fmt(kOf(200, 120)));
    await expect(total).toContainText(String(Math.round(200 * 0.04 + 1.2 * 23)));

    // a tap on an ingredient: the same sheet as a diary entry (kcal per 100 g, tiles, own values; step 10), «Убрать из блюда»
    await ing('Гречка варёная').click();
    const s = sheet(page, 'Гречка варёная');
    await expect(s.getByText('109 ккал на 100 г', { exact: true })).toBeVisible();
    await expect(s.getByText('218', { exact: true })).toBeVisible(); // the kcal tile for 200 g
    await expect(s.getByRole('button', { name: 'Свои ккал и БЖУ' })).toBeVisible();
    await s.getByRole('button', { name: 'Меньше' }).click();
    await s.getByRole('button', { name: 'Сохранить' }).click();
    await expect(ing('Гречка варёная')).toContainText('190 г');
    await ing('Куриная грудка').click();
    await sheet(page, 'Куриная грудка').getByRole('button', { name: 'Убрать из блюда' }).click();
    await expect(ing('Куриная грудка')).toHaveCount(0);
    await expect(total).toContainText('Всё блюдо · 190 г');
    await page.getByRole('button', { name: 'Добавить ингредиент' }).click();
    await page.getByRole('button', { name: 'Добавить Куриная грудка' }).click();
    await expect(total).toContainText('Всё блюдо · 310 г');

    // a swipe to the left takes an ingredient out too, like a diary entry
    const box = (await ing('Куриная грудка').boundingBox())!;
    const cdp = await page.context().newCDPSession(page);
    const y = box.y + box.height / 2, x0 = box.x + box.width - 10;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y }] });
    for (let k = 1; k <= 10; k++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 - k * box.width * 0.08, y }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(ing('Куриная грудка')).toHaveCount(0);
    await expect(total).toContainText('Всё блюдо · 190 г');
    await page.getByRole('button', { name: 'Добавить ингредиент' }).click();
    await page.getByRole('button', { name: 'Добавить Куриная грудка' }).click();
    await expect(total).toContainText('Всё блюдо · 310 г');

    await done.click();
    await expect(page.getByRole('heading', { name: 'Гречка с курицей' })).toBeVisible();
    const { dishes } = await call(user.token, 'GET', '/dishes');
    expect(dishes[0]).toMatchObject({ name: 'Гречка с курицей', cookedWeight: 310, part: null });
    // cooked: 310 g raw came out as 248 g, half of it eaten; it goes into the meal as its products
    await page.getByRole('button', { name: 'Съем часть' }).click();
    const cooked = page.getByLabel('Вес готового, г');
    await expect(cooked).toHaveAttribute('placeholder', '310');
    await cooked.fill('248');
    const addDish = page.getByRole('button', { name: 'Добавить в ужин' });
    await expect(addDish).toBeDisabled();
    await page.getByLabel('Моя порция, г').fill('300');
    await expect(page.getByText('Порция больше веса готового')).toBeVisible();
    await expect(addDish).toBeDisabled();
    await page.getByLabel('Моя порция, г').fill('124');
    await addDish.click();
    await page.getByRole('button', { name: /Готово, выбрано/ }).click();
    await expect(entryRow(page, 'Гречка с курицей')).toHaveCount(0);
    await expect(meal(page, 'Ужин').locator('button.row', { hasText: 'Гречка варёная' })).toContainText('95 г');
    await expect(meal(page, 'Ужин').locator('button.row', { hasText: '60 г' })).toContainText('Куриная грудка');
    expect((await call(user.token, 'GET', '/dishes')).dishes[0]).toMatchObject({ cookedWeight: 248, part: true });

    // a dish from what was eaten at breakfast
    await addEntry(user.token, D, 'breakfast', 'Гречка варёная', 150);
    await addEntry(user.token, D, 'breakfast', 'Куриная грудка', 120);
    await page.reload();
    await meal(page, 'Завтрак').getByRole('link', { name: '+ Создать блюдо' }).click();
    await expect(page.getByText('Блюдо из завтрака')).toBeVisible();
    await expect(ing('Гречка варёная')).toContainText('150 г');
    await expect(ing('Куриная грудка')).toContainText('120 г');
    await expect(total).toContainText('Всё блюдо · 270 г');
    await expect(page.getByRole('button', { name: 'Завтрак' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: 'Ужин' })).toHaveAttribute('aria-pressed', 'false');
    await page.getByLabel('Название').fill('Мой завтрак');
    await page.getByRole('button', { name: 'Готово' }).click();
    await expect(toast(page)).toHaveText('Блюдо «Мой завтрак» сохранено');
    await expect(page).toHaveURL(new RegExp(`#/food/${D}$`));
    const after = (await call(user.token, 'GET', '/dishes')).dishes;
    expect(after.map((d: { name: string }) => d.name).sort()).toEqual(['Гречка с курицей', 'Мой завтрак']);
    expect(after.find((d: { name: string }) => d.name === 'Мой завтрак')).toMatchObject({ meals: ['breakfast'], cookedWeight: 270 });
  });

  test('dishes of other meals are listed below; «⋯» on a dish changes it (form filled in) or deletes it', async ({ authed: page, user }) => {
    const prods = (await call(user.token, 'GET', `/products?q=${encodeURIComponent('Гречка варёная')}`)).products;
    const buck = prods.find((p: { name: string }) => p.name === 'Гречка варёная');
    await call(user.token, 'POST', '/dishes', { name: 'Обеденная каша', cookedWeight: 200, meals: ['lunch', 'dinner'], ingredients: [{ productId: buck.id, grams: 200 }] });
    await open(page, `food/${D}/add/breakfast`);
    await page.getByRole('tab', { name: 'Блюда' }).click();
    await expect(page.getByText('Для завтрака блюд пока нет')).toBeVisible();
    await expect(page.getByText('Для других приёмов пищи')).toBeVisible();
    const row = page.locator('a', { hasText: 'Обеденная каша' });
    await expect(row).toContainText('обед, ужин · 109 ккал на 100 г');
    // the search finds it too, its placeholder says so
    await page.getByPlaceholder('Поиск по всем продуктам и блюдам').fill('обеденн');
    await expect(page.locator('a', { hasText: 'Обеденная каша' })).toContainText('своё блюдо');
    await page.locator('a', { hasText: 'Обеденная каша' }).click();

    await expect(page.getByRole('heading', { name: 'Обеденная каша' })).toBeVisible();
    await page.getByRole('button', { name: 'Меню' }).click();
    await sheet(page, 'Блюдо').getByRole('link', { name: 'Изменить' }).click();
    await expect(page.getByText('Изменить блюдо')).toBeVisible();
    // «Отмена» steps back, so «‹ Назад» then leaves the dish instead of opening the form again
    await page.getByRole('link', { name: 'Отмена' }).click();
    await expect(page.getByRole('heading', { name: 'Обеденная каша' })).toBeVisible();
    await page.getByRole('button', { name: '‹ Назад' }).click();
    await expect(page.getByPlaceholder('Поиск по всем продуктам и блюдам')).toBeVisible();
    await expect(page.getByText('Изменить блюдо')).toHaveCount(0);
    await page.locator('a', { hasText: 'Обеденная каша' }).click();
    await page.getByRole('button', { name: 'Меню' }).click();
    await sheet(page, 'Блюдо').getByRole('link', { name: 'Изменить' }).click();
    await expect(page.getByLabel('Название')).toHaveValue('Обеденная каша');
    const ings = page.getByRole('region', { name: 'Ингредиенты' });
    await expect(ings.locator('button.row', { hasText: 'Гречка варёная' })).toContainText('200 г');
    await expect(page.getByRole('button', { name: 'Обед' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: 'Завтрак' })).toHaveAttribute('aria-pressed', 'false');
    await page.getByLabel('Название').fill('Каша на весь день');
    await page.getByRole('button', { name: 'Завтрак' }).click();
    await page.getByRole('button', { name: 'Готово' }).click();
    await expect(toast(page)).toHaveText('Блюдо «Каша на весь день» сохранено');
    await expect(page.getByRole('heading', { name: 'Каша на весь день' })).toBeVisible();
    const after = (await call(user.token, 'GET', '/dishes')).dishes;
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ name: 'Каша на весь день', meals: ['breakfast', 'lunch', 'dinner'], cookedWeight: 200 });

    await page.getByRole('button', { name: 'Меню' }).click();
    await sheet(page, 'Блюдо').getByRole('button', { name: 'Удалить блюдо' }).click();
    await sheet(page, 'Блюдо').getByRole('button', { name: 'Да, удалить' }).click();
    await expect(toast(page)).toHaveText('Блюдо удалено');
    expect((await call(user.token, 'GET', '/dishes')).dishes).toEqual([]);
  });

  test('own kcal and macros for a dish ingredient: the dish totals and the saved dish change, the product does not', async ({ authed: page, user }) => {
    await open(page, `food/${D}/add/lunch`);
    await page.getByRole('tab', { name: 'Блюда' }).click();
    await page.getByRole('link', { name: '+ Новое блюдо' }).click();
    await page.getByLabel('Название').fill('Своя гречка');
    await page.getByRole('button', { name: 'Добавить ингредиент' }).click();
    await search(page).fill('Гречка вар');
    await page.locator('button.row', { hasText: 'Гречка варёная' }).first().click();
    await page.getByLabel('Граммы').fill('200');
    await page.getByRole('button', { name: 'Добавить в блюдо' }).click();
    const ings = page.getByRole('region', { name: 'Ингредиенты' });
    const row = ings.locator('button.row', { hasText: 'Гречка варёная' });
    const total = page.locator('div', { hasText: /^Всё блюдо · / });
    await expect(total).toContainText('218');

    await row.click();
    let s = sheet(page, 'Гречка варёная');
    await s.getByRole('button', { name: 'Свои ккал и БЖУ' }).click();
    await expect(s.getByLabel('Калории')).toHaveValue('109');
    await s.getByLabel('Калории').fill('150');
    await s.getByLabel('Белки, г').fill('120');
    await expect(s.getByRole('button', { name: 'Сохранить' })).toBeDisabled();
    await s.getByLabel('Белки, г').fill('10');
    await expect(s.getByText('150 ккал на 100 г · свои', { exact: true })).toBeVisible();
    await expect(s.getByText('300', { exact: true })).toBeVisible(); // tiles follow the own values
    await s.getByRole('button', { name: 'Сохранить' }).click();
    await expect(row).toContainText('200 г · Б 20 Ж 2 У 42');
    await expect(row).toContainText('300');
    await expect(ings).toContainText('300 ккал');
    await expect(total).toContainText('300');

    // reopened: the block is filled with the own values
    await row.click();
    s = sheet(page, 'Гречка варёная');
    await expect(s.getByLabel('Калории')).toHaveValue('150');
    await expect(s.getByLabel('Белки, г')).toHaveValue('10');
    await s.getByRole('button', { name: 'Сохранить' }).click();

    await page.getByRole('button', { name: 'Готово' }).click();
    await expect(page.getByRole('heading', { name: 'Своя гречка' })).toBeVisible();
    const { dishes } = await call(user.token, 'GET', '/dishes');
    expect(dishes[0]).toMatchObject({ name: 'Своя гречка', cookedWeight: 200 });
    for (const [k, v] of [['kcal', 150], ['protein', 10], ['fat', 1], ['carbs', 21]] as const) expect(dishes[0][k]).toBeCloseTo(v, 6);
    const found = (await call(user.token, 'GET', `/products?q=${encodeURIComponent('Гречка варёная')}`)).products.find((p: { name: string }) => p.name === 'Гречка варёная');
    expect(found).toMatchObject({ protein: 4, fat: 1, carbs: 21, kcal: null });
  });

  test('own kcal and macros for a logged entry: the day changes, the product does not', async ({ authed: page, user }) => {
    const { entry } = await addEntry(user.token, D, 'lunch', 'Гречка варёная', 200);
    await open(page, `food/${D}`);
    const ring = page.getByRole('img', { name: /^Съедено/ });
    await expect(ring).toHaveAccessibleName(/Съедено 218 /);
    await entryRow(page, 'Гречка варёная').click();
    let s = sheet(page, 'Гречка варёная');
    await s.getByRole('button', { name: 'Свои ккал и БЖУ' }).click();
    await expect(s.getByLabel('Калории')).toHaveValue('109');
    await expect(s.getByText('На 100 г, только для этой записи')).toBeVisible();
    await s.getByLabel('Калории').fill('150');
    await s.getByLabel('Белки, г').fill('120');
    await expect(s.getByRole('button', { name: 'Сохранить' })).toBeDisabled();
    await s.getByLabel('Белки, г').fill('5');
    await expect(s).toContainText('300'); // tiles follow the own values
    await s.getByRole('button', { name: 'Сохранить' }).click();
    await expect(entryRow(page, 'Гречка варёная')).toContainText('300');
    await expect(ring).toHaveAccessibleName(/Съедено 300 /);
    const got = (await call(user.token, 'GET', `/diary?from=${D}&to=${D}`)).entries[0];
    expect(got).toMatchObject({ id: entry.id, kcal: 150, protein: 5, custom: true });
    const { product } = await call(user.token, 'GET', `/products/${got.productId}`);
    expect(product).toMatchObject({ protein: 4, kcal: null });

    // reopened: the block is filled with the own values; «Как было» goes back to the product
    await entryRow(page, 'Гречка варёная').click();
    s = sheet(page, 'Гречка варёная');
    await expect(s.getByLabel('Калории')).toHaveValue('150');
    await expect(s.getByLabel('Белки, г')).toHaveValue('5');
    await s.getByRole('button', { name: 'Как было' }).click();
    await expect(s.getByRole('button', { name: 'Свои ккал и БЖУ' })).toBeVisible();
    await s.getByRole('button', { name: 'Сохранить' }).click();
    await expect(ring).toHaveAccessibleName(/Съедено 218 /);
    expect((await call(user.token, 'GET', `/diary?from=${D}&to=${D}`)).entries[0]).toMatchObject({ kcal: null, protein: 4, custom: false });
  });

  test('copy a meal to another day; yesterday tab quick add; food calendar', async ({ authed: page, user }) => {
    const y = addDays(D, -1), tm = addDays(D, 1);
    await addEntry(user.token, y, 'lunch', 'Куриная грудка', 180);
    await addEntry(user.token, D, 'lunch', 'Гречка варёная', 200);
    await open(page, `food/${D}`);
    await meal(page, 'Обед').getByRole('button', { name: 'Скопировать приём пищи' }).click();
    const cs = sheet(page, 'Копирование');
    await expect(cs).toContainText('Скопировать обед');
    await expect(cs).toContainText(`${fmt(BUCK.k * 2)} ккал`);
    await expect(cs).toContainText('Гречка варёная');
    await expect(cs).toContainText('200 г');
    // a cell of the days × meals grid
    const cell = (m: string, d: string) => cs.getByRole('button', { name: `${m}, ${WD_SHORT[weekdayIdx(d)]} ${Number(d.slice(8))}`, exact: true });
    await expect(cs.getByRole('img', { name: `Обед, ${WD_SHORT[weekdayIdx(D)]} ${Number(D.slice(8))}: копируем отсюда` })).toBeVisible();
    await expect(cs.getByRole('button', { name: 'Выберите, куда скопировать' })).toBeDisabled();
    // check yesterday while its week is shown (on a Sunday tomorrow is in the next week)
    if (weekStart(y) === weekStart(D)) await expect(cell('Ужин', y)).toBeDisabled();
    // today's dinner: another meal of the same day
    await cell('Ужин', D).click();
    await expect(cell('Ужин', D)).toHaveAttribute('aria-pressed', 'true');
    if (weekStart(tm) !== weekStart(D)) await cs.getByRole('button', { name: 'Следующая неделя' }).click();
    await cell('Обед', tm).click();
    await cs.getByRole('button', { name: 'Скопировать в 2 приёма' }).click();
    await expect(toast(page)).toHaveText('Скопировано');
    await expect(meal(page, 'Ужин')).toContainText('Гречка варёная');
    await open(page, `food/${tm}`);
    await expect(page.getByRole('heading', { name: `Завтра, ${dayMonth(tm)}` })).toBeVisible();
    await expect(meal(page, 'Обед')).toContainText('Гречка варёная');

    // yesterday's food, one tap
    await open(page, `food/${D}`);
    await meal(page, 'Ужин').getByRole('link', { name: 'Добавить' }).click();
    await page.getByRole('tab', { name: 'Вчера' }).click();
    await expect(page.getByText('Куриная грудка')).toBeVisible();
    await expect(page.getByText(`180 г · ${fmt((23 * 4 + 1.5 * 9) * 1.8)} ккал`)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Добавить Куриная грудка' })).toHaveText('+'); // the same bold «+» as the library
    await page.getByRole('button', { name: 'Добавить Куриная грудка' }).click();
    await expect(page.getByRole('button', { name: 'Убрать: Куриная грудка' })).toBeVisible();
    await page.getByRole('button', { name: 'Готово, выбрано: 1' }).click();
    await expect(meal(page, 'Ужин')).toContainText('Куриная грудка');
    await expect(meal(page, 'Ужин')).toContainText('180 г');

    // calendar from the food screen
    await page.getByRole('button', { name: 'Календарь' }).click();
    await expect(page).toHaveURL(new RegExp(`#/food-calendar/${D}`));
    await expect(page.getByText(`Сегодня, ${dayMonth(D)}`)).toBeVisible();
    const eaten = Math.round(BUCK.k * 2 + (23 * 4 + 1.5 * 9) * 1.8);
    await expect(page.locator('.card', { hasText: 'Еда' })).toContainText(fmt(eaten));
    if (y.slice(0, 7) === D.slice(0, 7)) {
      await page.locator(`button[title="${dayMonth(y)}"]`).click();
      await expect(page.getByText(new RegExp(`, ${dayMonth(y)}$`))).toBeVisible();
      await page.getByRole('link', { name: 'Открыть день' }).click();
      await expect(page).toHaveURL(new RegExp(`#/food/${y}$`));
      await expect(meal(page, 'Обед')).toContainText('Куриная грудка');
    }
  });

  test('copy: only the checked products go; all are checked at first, none checked → «Выберите продукты»', async ({ authed: page, user }) => {
    await addEntry(user.token, D, 'breakfast', 'Гречка варёная', 200);
    await addEntry(user.token, D, 'breakfast', 'Куриная грудка', 100);
    await open(page, `food/${D}`);
    await meal(page, 'Завтрак').getByRole('button', { name: 'Скопировать приём пищи' }).click();
    const cs = sheet(page, 'Копирование');
    const buck = cs.getByRole('checkbox', { name: 'Гречка варёная' });
    const chicken = cs.getByRole('checkbox', { name: 'Куриная грудка' });
    await expect(buck).toHaveAttribute('aria-checked', 'true');
    await expect(chicken).toHaveAttribute('aria-checked', 'true');
    await expect(cs).toContainText(`${fmt(BUCK.k * 2 + 23 * 4 + 1.5 * 9)} ккал`);
    await chicken.click();
    await expect(chicken).toHaveAttribute('aria-checked', 'false');
    await expect(cs).toContainText(`${fmt(BUCK.k * 2)} ккал`);
    await buck.click();
    await expect(cs.getByRole('button', { name: 'Выберите продукты' })).toBeDisabled();
    await buck.click();
    await cs.getByRole('button', { name: `Ужин, ${WD_SHORT[weekdayIdx(D)]} ${Number(D.slice(8))}`, exact: true }).click();
    await cs.getByRole('button', { name: 'Скопировать в 1 приём' }).click();
    await expect(toast(page)).toHaveText('Скопировано');
    await expect(meal(page, 'Ужин')).toContainText('Гречка варёная');
    await expect(meal(page, 'Ужин')).not.toContainText('Куриная грудка');
  });

  test('«Библиотека»: only own products, newest first; none → only the way to search', async ({ authed: page, user }) => {
    await open(page, `food/${D}/add/lunch`);
    await page.getByRole('tab', { name: 'Библиотека' }).click();
    await expect(page.getByText('Здесь будут продукты, которые вы добавите сами. Остальные ищите через поиск.')).toBeVisible();
    await expect(page.getByRole('link', { name: /^Выбрать вес: / })).toHaveCount(0);
    for (const name of ['Тестовый первый', 'Тестовый второй']) await call(user.token, 'POST', '/products', { name, protein: 10, fat: 5, carbs: 20 });
    await page.reload();
    await page.getByRole('tab', { name: 'Библиотека' }).click();
    const picks = page.getByRole('link', { name: /^Выбрать вес: / });
    await expect(picks).toHaveCount(2);
    await expect(picks.first()).toHaveAccessibleName('Выбрать вес: Тестовый второй');
    await expect(picks.first()).toHaveText('+');
    await expect(page.getByText('Остальные продукты, в том числе добавленные другими, ищите через поиск.')).toBeVisible();
    await page.getByRole('button', { name: 'Найти в поиске' }).click();
    await expect(search(page)).toBeFocused();
  });

  test('scanner: «Выбрать из галереи» reads a barcode from a photo; none found → a toast', async ({ authed: page }) => {
    await open(page, `food/${D}/scan/breakfast`);
    await expect(page.getByRole('button', { name: 'Выбрать из галереи' })).toBeVisible();
    await expect(page.getByTestId('scan-gallery')).not.toHaveAttribute('capture');
    // a photo without a barcode
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    await page.getByTestId('scan-gallery').setInputFiles({ name: 'empty.png', mimeType: 'image/png', buffer: png });
    await expect(toast(page)).toHaveText('Штрихкод на фото не нашёлся');
  });

  // fixed (was a bug): «Сканировать» in the new-product form went to the scanner page and back to an empty form.
  test('new product: the scanner opens over the form and keeps what was typed; a photo fills only empty fields', async ({ authed: page }) => {
    await open(page, `food/${D}/new-product/snack/-`);
    await page.getByLabel('Название').fill('Вяленая говядина');
    await page.getByLabel('Белки, г').fill('50');
    await page.getByRole('button', { name: 'Сканировать' }).click();
    await expect(page.getByText(/Наведите на штрихкод|Нет доступа к камере/).first()).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`#/food/${D}/new-product/snack/-$`));
    await page.getByRole('button', { name: 'Закрыть' }).click();
    await expect(page.getByLabel('Название')).toHaveValue('Вяленая говядина');
    await expect(page.getByLabel('Белки, г')).toHaveValue('50');
    // the label read gives other numbers: what the user typed stays, the empty fields are filled
    await page.route('**/api/products/label', (r) => r.fulfill({ json: { label: { name: 'Говядина вяленая', brand: 'Ферма', barcode: null, category: 'beef', kcal: 316, protein: 51.1, fat: 8.8, carbs: 8.1 } } }));
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    await page.getByTestId('label-gallery').setInputFiles({ name: 'label.png', mimeType: 'image/png', buffer: png });
    await expect(page.getByText('Заполнено по фото — проверьте')).toBeVisible();
    await expect(page.getByLabel('Название')).toHaveValue('Вяленая говядина');
    await expect(page.getByLabel('Белки, г')).toHaveValue('50');
    await expect(page.getByLabel('Бренд')).toHaveValue('Ферма');
    await expect(page.getByLabel('Жиры, г')).toHaveValue('8,8');
    await expect(page.getByLabel('Углеводы, г')).toHaveValue('8,1');
    await expect(page.getByLabel('Калории')).toHaveValue('316');
  });

  // fixed (was a bug): the search text stayed after leaving the add list, so the next visit opened with an old search.
  test('the add search stays while adding, and is empty on the next visit from the day', async ({ authed: page }) => {
    await open(page, `food/${D}/add/lunch`);
    await search(page).fill('Гречка вар');
    await page.getByRole('link', { name: /Гречка варёная/ }).first().click();
    await page.getByRole('button', { name: '100 г' }).click();
    await page.getByRole('button', { name: 'Добавить в обед' }).click();
    await expect(search(page)).toHaveValue('Гречка вар');
    await page.getByRole('button', { name: /Готово, выбрано/ }).click();
    await expect(page).toHaveURL(new RegExp(`#/food/${D}$`));
    await meal(page, 'Обед').getByRole('link', { name: 'Добавить' }).click();
    await expect(search(page)).toHaveValue('');
  });

  // fixed (was a bug): `cameFromAdd` (module flag in FoodAdd.tsx) is set when a food row is opened from the add panel and only
  // cleared by «Добавить». Open a food, go back without adding, then create a new product: its «Добавить» does
  // history.back() and lands on the empty «Новый продукт» form instead of the add list. src/screens/FoodAdd.tsx.
  test('after creating a product, «Добавить» returns to the add list', async ({ authed: page }) => {
    await open(page, `food/${D}/add/snack`);
    await search(page).fill('Гречка варёная');
    await page.getByRole('link', { name: /Гречка варёная/ }).first().click();
    await expect(page.getByRole('heading', { name: 'Гречка варёная' })).toBeVisible();
    await page.getByRole('button', { name: '‹ Назад' }).click();
    await page.getByLabel('Очистить').click();
    await page.getByRole('link', { name: 'Продукт' }).click();
    await page.getByLabel('Название').fill('Сырок тестовый');
    await page.getByLabel('Белки, г').fill('8');
    await page.getByLabel('Жиры, г').fill('20');
    await page.getByLabel('Углеводы, г').fill('30');
    await page.getByRole('button', { name: 'Сохранить и выбрать вес' }).click();
    await expect(page.getByRole('heading', { name: 'Сырок тестовый' })).toBeVisible();
    await page.getByRole('button', { name: '100 г' }).click();
    await page.getByRole('button', { name: 'Добавить в перекус' }).click();
    await expect(page).toHaveURL(new RegExp(`#/food/${D}/add/snack$`), { timeout: 3000 });
  });

  test('picked foods: nothing in the diary until the green button; tap takes one out, «Вернуть» puts it back, the row opens its weight', async ({ authed: page, user }) => {
    await addEntry(user.token, addDays(D, -1), 'lunch', 'Куриная грудка', 180);
    await addEntry(user.token, addDays(D, -1), 'lunch', 'Гречка варёная', 100);
    const list = async () => (await call(user.token, 'GET', `/diary?from=${D}&to=${D}`)).entries.map((e: { grams: number }) => e.grams);
    await open(page, `food/${D}`);
    await meal(page, 'Обед').getByRole('link', { name: 'Добавить' }).click();
    await page.getByRole('button', { name: 'Добавить Куриная грудка' }).click();
    const check = page.getByRole('button', { name: 'Убрать: Куриная грудка' });
    await expect(page.getByText(/^Выбрано 180 г · /)).toBeVisible();
    await check.click();
    await expect(toast(page)).toContainText('Убрано: Куриная грудка');
    // at the bottom, off the back button
    await page.waitForTimeout(400);
    const tb = (await toast(page).boundingBox())!;
    expect(tb.y).toBeGreaterThan(700);
    expect(tb.y + tb.height).toBeLessThanOrEqual(844);
    await expect(page.getByRole('link', { name: '‹ Еда' })).toBeVisible();
    await toast(page).getByRole('button', { name: 'Вернуть' }).click();
    await expect(check).toBeVisible();
    // the row changes the same pick, not a second one
    await page.getByRole('link', { name: /Куриная грудка/ }).click();
    await expect(page.getByLabel('Граммы')).toHaveValue('180');
    await page.getByLabel('Граммы').fill('62,25');
    await page.getByRole('button', { name: 'Сохранить' }).click();
    await expect(page.getByText(/^Выбрано 62,25 г · /)).toBeVisible();
    await page.getByRole('button', { name: 'Добавить Гречка варёная' }).click();
    // left without the button: still nothing written, the picks wait
    await open(page, `food/${D}`);
    await expect(page).toHaveURL(new RegExp(`#/food/${D}$`));
    expect(await list()).toEqual([]);
    await meal(page, 'Обед').getByRole('link', { name: 'Добавить' }).click();
    await page.getByRole('button', { name: 'Готово, выбрано: 2' }).click();
    await expect(page).toHaveURL(new RegExp(`#/food/${D}$`));
    await expect(entryRow(page, 'Куриная грудка')).toContainText('62,25 г');
    expect(await list()).toEqual([62.25, 100]);
    // the next visit starts with nothing picked
    await meal(page, 'Обед').getByRole('link', { name: 'Добавить' }).click();
    await expect(page.getByRole('link', { name: '‹ Еда' })).toBeVisible();
    await expect(check).toHaveCount(0);
    // «Вернуть» belongs to this list: leaving it takes the toast away
    await page.getByRole('button', { name: 'Добавить Куриная грудка' }).click();
    await check.click();
    await expect(toast(page)).toContainText('Убрано');
    await page.getByRole('link', { name: '‹ Еда' }).click();
    await expect(toast(page)).toHaveCount(0, { timeout: 1000 });
    expect(await list()).toEqual([62.25, 100]);
  });

  test('the green button without a connection: stays here with everything picked, a second press saves it once', async ({ authed: page, user, allowErrors }) => {
    allowErrors(/requestfailed: POST|ERR_FAILED/);
    await addEntry(user.token, addDays(D, -1), 'lunch', 'Куриная грудка', 180);
    let dead = true;
    await page.route('**/api/diary/batch?rk=*', async (r) => { if (dead) { await r.fetch(); await r.abort(); } else await r.continue(); }); // lands, the answer is lost
    await open(page, `food/${D}/add/lunch`);
    await page.getByRole('button', { name: 'Добавить Куриная грудка' }).click();
    const done = page.getByRole('button', { name: 'Готово, выбрано: 1' });
    await done.click();
    await expect(toast(page)).toHaveText('Нет связи с сервером');
    await expect(page.getByText(/^Выбрано 180 г · /)).toBeVisible();
    dead = false;
    await done.click();
    await expect(page).toHaveURL(new RegExp(`#/food/${D}$`));
    expect((await call(user.token, 'GET', `/diary?from=${D}&to=${D}`)).entries).toHaveLength(1);
  });

  test('a dish cooked with other amounts: picked, changed, then its products in the meal; the amounts are remembered', async ({ authed: page, user }) => {
    const of = async (q: string) => (await call(user.token, 'GET', `/products?q=${encodeURIComponent(q)}`)).products.find((p: { name: string }) => p.name === q).id;
    const { dish } = await call(user.token, 'POST', '/dishes', { name: 'Плов с курицей', cookedWeight: 500, ingredients: [{ productId: await of('Гречка варёная'), grams: 300 }, { productId: await of('Куриная грудка'), grams: 100 }] });
    const list = async () => (await call(user.token, 'GET', `/diary?from=${D}&to=${D}`)).entries.map((e: { name: string; grams: number; dishId: number | null }) => [e.name, e.grams, e.dishId]);
    const row = page.getByRole('link', { name: /Плов с курицей/ }).first();
    await open(page, `food/${D}/add/lunch`);
    await page.getByRole('tab', { name: 'Блюда' }).click();
    await row.click();
    // «Съем всё» at first, also for a pot that was weighed; its weight is remembered under «Съем часть»
    await expect(page.getByRole('button', { name: 'Съем всё' })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Съем часть' }).click();
    await expect(page.getByLabel('Вес готового, г')).toHaveValue('500');
    const buck = page.getByLabel('Гречка варёная, граммы');
    await buck.fill('200,5');
    await expect(page.getByRole('region', { name: 'Состав' })).toContainText(`${fmt(BUCK.k * 2.005)} ккал`);
    await expect(page.getByLabel('Вес готового, г')).toHaveValue(''); // another pot
    await page.getByRole('button', { name: 'Съем всё' }).click();
    await page.getByRole('button', { name: 'Добавить в обед' }).click();
    await expect(page.getByRole('button', { name: 'Убрать: Плов с курицей' })).toBeVisible();
    await row.click();
    await expect(buck).toHaveValue('200,5');
    await page.getByLabel('Куриная грудка, граммы').fill('1,25');
    await page.getByRole('button', { name: 'Сохранить' }).click();
    expect(await list()).toEqual([]);
    await page.getByRole('button', { name: 'Готово, выбрано: 1' }).click();
    await expect(entryRow(page, 'Гречка варёная')).toContainText('201 г');
    expect(await list()).toEqual([['Гречка варёная', 201, null], ['Куриная грудка', 1.25, null]]);
    expect((await call(user.token, 'GET', `/dishes/${dish.id}/ingredients`)).ingredients.map((x: { grams: number }) => x.grams)).toEqual([200.5, 1.25]);
  });

  test('the add button stays right above the keyboard (a short screen) on the weight screen', async ({ authed: page, user }) => {
    const { products } = await call(user.token, 'GET', `/products?q=${encodeURIComponent('Гречка варёная')}`);
    await page.setViewportSize({ width: 390, height: 460 });
    await open(page, `food/${D}/item/product/${products[0].id}/lunch`);
    await page.getByLabel('Граммы').fill('150');
    const b = (await page.getByRole('button', { name: 'Добавить в обед' }).boundingBox())!;
    expect(b.y + b.height).toBeLessThanOrEqual(460);
    expect(b.y + b.height).toBeGreaterThan(420);
    const f = (await page.locator('.weigh-field').boundingBox())!;
    expect(f.y + f.height).toBeLessThan(b.y);
    await page.getByLabel('Граммы').press('Enter');
    await expect(page).toHaveURL(new RegExp(`#/food/${D}/add/lunch`));
  });

  test('«Недавние» keep their order while foods are added; the next visit has the newest first', async ({ authed: page, user }) => {
    const y = addDays(D, -1);
    for (const n of ['Куриная грудка', 'Гречка варёная', 'Банан']) await addEntry(user.token, y, 'lunch', n, 100);
    await open(page, `food/${D}`);
    await meal(page, 'Обед').getByRole('link', { name: 'Добавить' }).click();
    const names = () => page.locator('.row.a-in b').filter({ hasText: /^(Куриная грудка|Гречка варёная|Банан)$/ }).allTextContents();
    await expect.poll(names).toEqual(['Банан', 'Гречка варёная', 'Куриная грудка']);
    await page.getByRole('button', { name: 'Добавить Куриная грудка' }).click();
    await page.waitForTimeout(300);
    expect(await names()).toEqual(['Банан', 'Гречка варёная', 'Куриная грудка']);
    // also after the weight screen
    await page.getByRole('link', { name: /Гречка варёная/ }).first().click();
    await page.getByLabel('Граммы').fill('150');
    await page.getByRole('button', { name: 'Добавить в обед' }).click();
    await expect(page.getByRole('button', { name: 'Убрать: Гречка варёная' })).toBeVisible();
    await page.waitForTimeout(500);
    expect(await names()).toEqual(['Банан', 'Гречка варёная', 'Куриная грудка']);
    await page.getByRole('button', { name: 'Готово, выбрано: 2' }).click();
    await meal(page, 'Обед').getByRole('link', { name: 'Добавить' }).click();
    await expect.poll(names).toEqual(['Гречка варёная', 'Куриная грудка', 'Банан']); // picked last = newest
  });

  test('Android: one tap on the add button with the keyboard up is enough; the unit stands next to the number', async ({ authed: page, user }) => {
    // the keyboard: while a field has focus only the top 440 px are visible
    await page.addInitScript(() => {
      const real = Object.getOwnPropertyDescriptor(VisualViewport.prototype, 'height')!;
      Object.defineProperty(VisualViewport.prototype, 'height', { configurable: true, get() { return document.activeElement?.tagName === 'INPUT' ? 440 : real.get!.call(this); } });
    });
    const { products } = await call(user.token, 'GET', `/products?q=${encodeURIComponent('Гречка варёная')}`);
    await open(page, `food/${D}/item/product/${products[0].id}/lunch`);
    await page.getByLabel('Граммы').fill('30');
    const add = page.getByRole('button', { name: 'Добавить в обед' });
    await expect.poll(async () => { const b = (await add.boundingBox())!; return b.y + b.height; }).toBeLessThanOrEqual(440);
    const top = (await add.boundingBox())!.y;
    const tiles = (await page.getByText('углев.').boundingBox())!;
    expect(tiles.y + tiles.height).toBeLessThanOrEqual(top); // nothing is cut by the button
    const input = (await page.getByLabel('Граммы').boundingBox())!, unit = (await page.locator('.weigh-field b').boundingBox())!;
    expect(input.width).toBeLessThan(70);
    expect(unit.x - (input.x + input.width)).toBeLessThan(14);
    // a chip keeps the keyboard, so the button stays where it is
    await page.getByRole('button', { name: '150 г' }).tap();
    await expect(page.getByLabel('Граммы')).toBeFocused();
    const b = (await add.boundingBox())!;
    await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
    await expect(page).toHaveURL(new RegExp(`#/food/${D}/add/lunch`), { timeout: 2000 });
    await expect(page.getByRole('button', { name: 'Готово, выбрано: 1' })).toBeVisible();
  });

  test('Android: a button of any form works from the first tap with the keyboard up', async ({ authed: page }) => {
    await page.addInitScript(() => {
      const real = Object.getOwnPropertyDescriptor(VisualViewport.prototype, 'height')!;
      Object.defineProperty(VisualViewport.prototype, 'height', { configurable: true, get() { return document.activeElement?.tagName === 'INPUT' ? 440 : real.get!.call(this); } });
    });
    await open(page, `food/${D}/new-product/lunch/-`);
    await page.getByLabel('Название').fill('Тестовый кекс');
    await page.getByLabel('Белки, г').fill('5');
    const save = page.getByRole('button', { name: 'Сохранить и выбрать вес' });
    await save.scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    const b = (await save.boundingBox())!;
    await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
    await expect(page.getByRole('heading', { name: 'Тестовый кекс' })).toBeVisible({ timeout: 4000 });
  });
});
