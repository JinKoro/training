import { test, expect, open, toast, sheet, dayMonth, today, addDays, weekStart, weekdayIdx, call, createProgram, expectNoLayoutProblems } from './fixtures';

test.describe('A workout outside the program («Записать тренировку»)', () => {
  test('a plain rest day: two taps record it, nothing filled in; its summary has no percents and deletes it', async ({ authed: page, user }) => {
    const t = today();
    await call(user.token, 'POST', '/workouts', { free: true, title: 'Плавание', date: addDays(t, -1), exercises: [] }); // not an empty app
    await open(page, 'week');
    await page.getByRole('link', { name: '+ Записать тренировку', exact: true }).click();
    await expectNoLayoutProblems(page, 'free/new');
    await page.getByRole('button', { name: 'Записать', exact: true }).click();
    await expect(toast(page)).toHaveText('Тренировка записана');
    await expect(page).toHaveURL(/#\/week/);
    const card = page.getByRole('link', { name: /Тренировка.*60 мин/ });
    await expect(card).toBeVisible();
    await expect(page.getByText('День отдыха')).toHaveCount(0);

    await card.click();
    await expect(page.getByRole('heading', { name: 'Тренировка' })).toBeVisible();
    await expect(page.getByText(/%/)).toHaveCount(0);
    await expect(page.getByRole('link', { name: '+ Упражнения' })).toBeVisible();
    await page.getByRole('button', { name: 'Ещё' }).or(page.getByRole('button', { name: /действия|меню/i })).first().click();
    await page.getByRole('button', { name: 'Удалить тренировку' }).click();
    await page.getByRole('button', { name: 'Да, удалить' }).click();
    await expect(toast(page)).toHaveText('Тренировка удалена');
    await expect(page).toHaveURL(/#\/week/);
    await expect(card).toHaveCount(0);
  });

  test('a program day keeps its session; details and exercises are added later; a blank set is not a missed one', async ({ authed: page, user }) => {
    const t = today();
    await createProgram(user.token, { name: 'Прога', weeks: 2, startDate: weekStart(t), days: { [weekdayIdx(t)]: [{ name: 'Приседания со штангой', sets: 2, reps: '5', kg: '60' }] } });
    await open(page, 'log');
    await expect(page.getByRole('link', { name: '+ Записать тренировку' })).toBeVisible();
    await open(page, 'week');
    await expect(page.getByRole('link', { name: '+ Записать тренировку' })).toBeVisible();
    await open(page, 'sport');
    await expect(page.getByRole('heading', { name: 'Спорт' })).toBeVisible();
    await expect(page.getByText('Прога').first()).toBeVisible();
    await expect(page.getByRole('link', { name: /Записать/ })).toHaveCount(0); // recorded from the week and the journal
    await open(page, 'week');
    await page.getByRole('link', { name: '+ Записать тренировку' }).click();
    await expect(page.getByRole('button', { name: 'Следующий день' })).toBeDisabled(); // not in the future
    await page.getByRole('button', { name: 'Бег' }).click();
    const min = page.getByLabel('Длительность, мин');
    await expect(min).toHaveValue('60');
    // the ruler: dragged 20 minutes on; a typed number stays exact
    const ruler = page.locator('.ruler > div');
    await ruler.scrollIntoViewIfNeeded();
    const rb = (await ruler.boundingBox())!;
    await page.mouse.move(rb.x + 200, rb.y + 20);
    await page.mouse.down();
    await page.mouse.move(rb.x + 200 - 4 * 14, rb.y + 20, { steps: 8 });
    await page.waitForTimeout(100); // held still: no throw
    await page.mouse.up();
    await expect(min).toHaveValue('80');
    await min.fill('37');
    await page.waitForTimeout(400);
    await expect(min).toHaveValue('37');
    await page.getByRole('button', { name: 'Больше на 5 минут' }).click();
    await expect(min).toHaveValue('40');
    await page.getByLabel('Заметка').fill('с Пашей в парке');
    await page.getByRole('button', { name: 'Записать', exact: true }).click();
    await expect(page).toHaveURL(/#\/week$/);
    await open(page, 'sport');
    await expect(page.getByRole('link', { name: /Бег.*40 мин/ })).toBeVisible();
    await open(page, 'log');
    await expect(page.getByRole('link', { name: /Бег.*40 мин/ })).toBeVisible();

    await open(page, 'week');
    await expect(page.getByRole('link', { name: 'Начать тренировку' })).toBeVisible();
    await page.getByRole('link', { name: /Бег.*40 мин/ }).click();
    await expect(page.getByText('с Пашей в парке')).toBeVisible();
    await page.getByRole('link', { name: '+ Упражнения' }).click();
    await page.getByRole('button', { name: 'Другое' }).click();
    await page.getByLabel('Название').fill('Тренировка с другом');
    await page.getByRole('button', { name: '+ Упражнение' }).click();
    await page.getByLabel('Поиск').fill('Жим штанги лёжа');
    await page.locator('button.item', { hasText: 'Жим штанги лёжа' }).first().click();
    await page.getByRole('button', { name: '+ Подход' }).click(); // left blank
    await page.getByLabel('Вес').first().fill('50');
    const save = page.getByRole('button', { name: 'Сохранить' });
    await page.getByLabel('Повторы').last().fill('');
    await save.click();
    await expect(toast(page)).toHaveText('Укажите повторы');
    await page.getByLabel('Повторы').first().fill('8');
    await save.click();
    await expect(page.getByRole('heading', { name: 'Тренировка с другом' })).toBeVisible();
    await expect(page.getByText('не сделан')).toHaveCount(0);
    await expect(page.getByText('8 повторов')).toBeVisible();
    await expectNoLayoutProblems(page, 'summary of a free workout');
    await page.getByRole('link', { name: '‹ Назад' }).click();
    await expect(page.getByRole('link', { name: /Тренировка с другом.*40 мин · 1 упражнение/ })).toBeVisible();
    const { workouts } = await call(user.token, 'GET', `/workouts?from=${t}&to=${t}`);
    expect(workouts).toHaveLength(1);
    expect(workouts[0].exercises[0].sets).toHaveLength(1);
  });

  test('calendar: recorded for the picked day, and back on that very day', async ({ authed: page }) => {
    const t = today();
    const d = addDays(t, t.endsWith('-01') ? 0 : -1);
    await open(page, 'calendar');
    await page.getByRole('button', { name: String(Number(d.slice(8))), exact: true }).click();
    await page.getByRole('link', { name: '+ Записать тренировку', exact: true }).click();
    // the date opens a month: another day and back to the picked one
    const date = page.getByRole('button', { name: /Выбрать в календаре/ });
    await date.click();
    await expectNoLayoutProblems(page, 'free/new day sheet');
    await sheet(page).getByRole('button', { name: 'Предыдущий месяц' }).click();
    await sheet(page).getByRole('button', { name: /^5 / }).click();
    await expect(sheet(page)).toHaveCount(0);
    await expect(date).toContainText(/, 5 /);
    await date.click();
    await sheet(page).getByRole('button', { name: 'Следующий месяц' }).click();
    if (d === t) await expect(sheet(page).getByRole('button', { name: 'Следующий месяц' })).toBeDisabled();
    await sheet(page).getByRole('button', { name: dayMonth(d), exact: true }).click();
    await expect(date).toContainText(dayMonth(d));
    await page.getByRole('button', { name: 'Йога' }).click();
    await page.getByRole('button', { name: 'Записать', exact: true }).click();
    await expect(page.getByRole('link', { name: /Йога.*60 мин/ })).toBeVisible();
  });
});
