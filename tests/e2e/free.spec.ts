import { test, expect, open, sheet, toast, today, addDays, weekStart, weekdayIdx, call, createProgram, expectNoLayoutProblems } from './fixtures';

test.describe('A workout outside the program («Записать тренировку»)', () => {
  test('recorded from the journal with only a name; shown on the day beside the program session, which stays open; edited with exercises; deleted', async ({ authed: page, user }) => {
    const t = today();
    // today is a program training day
    await createProgram(user.token, { name: 'Прога', weeks: 2, startDate: weekStart(t), days: { [weekdayIdx(t)]: [{ name: 'Приседания со штангой', sets: 2, reps: '5', kg: '60' }] } });

    await open(page, 'log');
    await page.getByRole('link', { name: '+ Записать тренировку' }).click();
    await expect(page.getByText('Записать тренировку', { exact: true })).toBeVisible();
    const save = page.getByRole('button', { name: 'Сохранить' });
    await expect(save).toBeDisabled(); // a name is needed
    await page.getByRole('button', { name: 'Бег', exact: true }).click();
    await expect(page.getByLabel('Что делали')).toHaveValue('Бег');
    await expect(page.getByLabel('Дата')).toHaveValue(t);
    await page.getByLabel('Длительность, мин').fill('0');
    await expect(save).toBeDisabled();
    await page.getByLabel('Длительность, мин').fill('40');
    await page.getByLabel(/Заметка/).fill('с Пашей в парке');
    await expectNoLayoutProblems(page, 'free/new');
    await save.click();
    await expect(toast(page)).toHaveText('Тренировка записана');

    // back in the journal: the run, not counted against the plan
    await expect(page).toHaveURL(/#\/log$/);
    const run = page.getByRole('link', { name: /Бег.*без программы · 40 мин/ });
    await expect(run).toBeVisible();

    // the week: today keeps its program session to start, the run has its own card
    await open(page, 'week');
    await expect(page.getByRole('link', { name: 'Начать тренировку' })).toBeVisible();
    const card = page.getByRole('link', { name: /Бег.*без программы · 40 мин.*с Пашей в парке/ });
    await expect(card).toBeVisible();
    await expect(page.getByRole('link', { name: '+ Записать тренировку' })).toBeVisible();

    // edit: another name, exercises with a set
    await card.click();
    await expect(page.getByLabel('Что делали')).toHaveValue('Бег');
    await page.getByLabel('Что делали').fill('Тренировка с другом');
    await page.getByRole('button', { name: '+ Упражнение' }).click();
    await page.getByLabel('Поиск').fill('Жим штанги лёжа');
    await page.locator('button.item', { hasText: 'Жим штанги лёжа' }).first().click();
    await page.getByLabel('Вес').fill('50');
    await page.getByLabel('Повторы').fill('8');
    await page.getByRole('button', { name: 'Сохранить' }).click();
    await expect(toast(page)).toHaveText('Сохранено');
    await expect(page).toHaveURL(/#\/week/);
    await expect(page.getByRole('link', { name: /Тренировка с другом.*без программы · 40 мин · 1 упр\./ })).toBeVisible();

    const { workouts } = await call<{ workouts: { free: boolean; title: string; exercises: { sets: { weight: number; reps: number; plannedReps: number }[] }[] }[] }>(user.token, 'GET', `/workouts?from=${t}&to=${t}`);
    expect(workouts).toHaveLength(1);
    expect(workouts[0]).toMatchObject({ free: true, title: 'Тренировка с другом' });
    expect(workouts[0].exercises[0].sets[0]).toMatchObject({ weight: 50, reps: 8, plannedReps: 8 }); // no plan: done in full

    // delete
    await page.getByRole('link', { name: /Тренировка с другом/ }).click();
    await page.getByRole('button', { name: 'Удалить тренировку' }).click();
    await sheet(page, 'Удалить тренировку').getByRole('button', { name: 'Да, удалить' }).click();
    await expect(toast(page)).toHaveText('Тренировка удалена');
    await expect(page.getByRole('link', { name: /Тренировка с другом/ })).toHaveCount(0);
  });

  test('a rest day of the past: recorded for that date from the calendar; the journal lists both', async ({ authed: page, user }) => {
    const t = today();
    const d = addDays(t, -3);
    await call(user.token, 'POST', '/workouts', { free: true, title: 'Плавание', date: d, durationMin: 45, exercises: [] });
    await open(page, `calendar/${d}`);
    await expect(page.getByRole('link', { name: /Плавание.*без программы · 45 мин/ })).toBeVisible();
    await expect(page.getByText('День отдыха')).toHaveCount(0);
    await page.getByRole('link', { name: '+ Записать тренировку' }).click();
    await expect(page.getByLabel('Дата')).toHaveValue(d);
    await page.getByLabel('Что делали').fill('Йога');
    await page.getByRole('button', { name: 'Сохранить' }).click();
    await expect(toast(page)).toHaveText('Тренировка записана');
    await expect(page.getByRole('link', { name: /Йога.*без программы/ })).toBeVisible();

    await open(page, 'log');
    await expect(page.getByRole('link', { name: /Плавание/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /Йога/ })).toBeVisible();
    await expectNoLayoutProblems(page, 'log');
  });
});
