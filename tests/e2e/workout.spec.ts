import { test, expect, open, sheet, toast, tab, today, addDays, weekdayIdx, createProgram, call, type Page, type User } from './fixtures';

async function setup(user: User, weeks = 2) {
  const wd = weekdayIdx(today());
  return createProgram(user.token, {
    name: 'Тестовая', weeks, days: {
      [wd]: [
        { name: 'Жим штанги лёжа', sets: 2, reps: '10', kg: '50', rest: 60 },
        { name: 'Махи в стороны', sets: 2, reps: '12', kg: '8', rest: 0 },
        { name: 'Подъём ног лёжа', sets: 1, reps: '15', kg: '', rest: 30 },
      ],
      [(wd + 3) % 7]: [{ name: 'Приседания со штангой', sets: 3, reps: '8', kg: '80' }],
    },
  });
}

async function startFromWeek(page: Page) {
  await open(page, 'week');
  await expect(page.getByText(`Сегодня, `)).toBeVisible();
  await expect(page.getByText('День тренировки', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Начать тренировку' }).click();
  await expect(page).toHaveURL(new RegExp(`#/day/${today()}`));
  await expect(page.getByText('3 упражнения', { exact: true })).toBeVisible();
  await expect(page.getByText('5 подходов', { exact: true })).toBeVisible();
  await page.locator('.fixed-bottom').getByRole('button', { name: 'Начать' }).click();
  await expect(page).toHaveURL(/#\/workout\/\d+/);
  await expect(page.getByText('Упражнение 1 из 3 · подход 1 из 2')).toBeVisible();
}
const weight = (page: Page) => page.locator('#fw');
const reps = (page: Page) => page.locator('#fr');

// After a delete, invalidate('/workouts') also refetches the deleted workout's own cache entry -> GET 404 (BUG below).
const after404 = /http 404 GET \/api\/workouts\/\d+$|status of 404 .*\/api\/workouts\/\d+$/;

test.describe('Workout flow', () => {
  test.beforeEach(({ allowErrors }) => allowErrors(after404));
  test('a timed exercise (warmup) counts down: Старт, Пауза, Продолжить; time up writes the planned time and moves on', async ({ authed: page, user }) => {
    const D = today();
    await createProgram(user.token, { name: 'С разминкой', weeks: 1, days: { [weekdayIdx(D)]: [{ name: 'Разминка', sets: 1, reps: '3', rest: 0 }, { name: 'Жим штанги лёжа', sets: 1, reps: '5', kg: '40' }] } });
    await open(page, `day/${D}`);
    await expect(page.getByRole('heading', { name: 'Грудь' })).toBeVisible(); // the warmup does not name the day
    await expect(page.locator('.card', { hasText: 'Разминка' })).toContainText('3 с');
    await page.locator('.fixed-bottom').getByRole('button', { name: 'Начать' }).click();
    await expect(page.getByText('Упражнение 1 из 2', { exact: true })).toBeVisible();
    await expect(page.getByRole('timer')).toContainText('0:03');
    await page.getByRole('button', { name: 'Старт' }).click();
    await page.getByRole('button', { name: 'Пауза' }).click();
    await expect(page.getByRole('timer')).toContainText('пауза');
    await page.getByRole('button', { name: 'Продолжить' }).click();
    // the time runs out: the next exercise opens by itself (no rest after a warmup)
    await expect(page.getByText('Упражнение 2 из 2 · подход 1 из 1')).toBeVisible({ timeout: 8000 });
    const { workouts } = await call(user.token, 'GET', `/workouts?from=${D}&to=${D}`);
    await expect.poll(async () => (await call(user.token, 'GET', `/workouts/${workouts[0].id}`)).workout.exercises[0].sets[0].reps).toBe(3);
  });

  test('sets, steppers, rest, skip, finish via menu, summary, journal, edit, delete', async ({ authed: page, user }) => {
    const p = await setup(user);
    await startFromWeek(page);

    // steppers
    await expect(weight(page)).toHaveValue('50');
    await expect(reps(page)).toHaveValue('10');
    await page.getByRole('button', { name: 'Увеличить вес' }).click();
    await expect(weight(page)).toHaveValue('52,5');
    await page.getByRole('button', { name: 'шаг 5' }).click();
    await page.getByRole('button', { name: 'Увеличить вес' }).click();
    await expect(weight(page)).toHaveValue('57,5');
    await page.getByRole('button', { name: 'Уменьшить вес' }).click();
    await expect(weight(page)).toHaveValue('52,5');
    await page.getByRole('button', { name: 'Больше повторений' }).click();
    await expect(reps(page)).toHaveValue('11');
    await expect(page.getByText('52,5 × 11 · сейчас')).toBeVisible();
    await page.getByRole('button', { name: 'Сделал' }).click();

    // rest screen
    await expect(page.getByText('Отдых', { exact: true })).toBeVisible();
    await expect(page.getByRole('timer')).toHaveAttribute('aria-label', /Осталось 0:5\d|Осталось 1:00/);
    await expect(page.getByText('из 1:00')).toBeVisible();
    await page.getByRole('button', { name: '+15 с' }).click();
    await expect(page.getByText('из 1:1')).toBeVisible();
    await expect(page.getByText('Дальше · подход 2 из 2')).toBeVisible();
    // weight and reps changed in the set carry over to the next one, like the rest timer
    await expect(page.getByText('52,5 кг × 11')).toBeVisible();

    // «Свернуть»: out to the app, the bar counts the rest down and brings the workout back
    await page.getByRole('button', { name: 'Свернуть тренировку' }).click();
    await expect(page).toHaveURL(/#\/week$/);
    const bar = page.getByRole('link', { name: 'Вернуться к тренировке' });
    await expect(bar).toContainText(/Отдых · \d:\d\d/);
    await expect(bar).toContainText('Дальше: Жим штанги лёжа · подход 2 из 2');
    await expect(page.getByRole('link', { name: 'Продолжить тренировку' })).toBeVisible();
    await bar.click();
    await expect(page.getByText('Отдых', { exact: true })).toBeVisible();

    // a reload in the gym resumes in place
    await page.reload();
    await expect(page.getByText('Отдых', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Пропустить отдых' }).click();
    await expect(page.getByText('Упражнение 1 из 3 · подход 2 из 2')).toBeVisible();
    await expect(page.getByText('52,5 × 11 ✓')).toBeVisible();
    await expect(weight(page)).toHaveValue('52,5');
    await expect(reps(page)).toHaveValue('11');

    // the exercise's info from its card
    await page.getByRole('button', { name: 'Об упражнении: Жим штанги лёжа' }).click();
    await expect(sheet(page, 'Жим штанги лёжа').getByText('Старт')).toBeVisible();
    await page.keyboard.press('Escape');

    // back opens the set already done, not the rest: it stays done, only its numbers change
    await page.getByRole('button', { name: '‹ Назад' }).click();
    await expect(page.getByText('Упражнение 1 из 3 · подход 1 из 2')).toBeVisible();
    await expect(page.getByText('✓ сделан')).toBeVisible();
    await expect(weight(page)).toHaveValue('52,5');
    await expect(page.getByRole('button', { name: 'Сделал' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Сохранить' }).click();
    await expect(page.getByText('Упражнение 1 из 3 · подход 2 из 2')).toBeVisible();
    await page.getByRole('button', { name: 'Сделал' }).click();
    // rest after the exercise, then exercise 2
    await expect(page.getByText('Дальше · упражнение 2 из 3')).toBeVisible();
    await page.getByRole('button', { name: 'Пропустить отдых' }).click();
    await expect(page.getByText('Упражнение 2 из 3 · подход 1 из 2')).toBeVisible();
    await expect(weight(page)).toHaveValue('8');
    await page.getByRole('button', { name: 'Сделал' }).click();
    // rest 0 -> straight to the next set
    await expect(page.getByText('Упражнение 2 из 3 · подход 2 из 2')).toBeVisible();
    await page.getByRole('button', { name: 'Пропустить упражнение' }).click();
    await expect(page.getByText('Упражнение 3 из 3 · подход 1 из 1')).toBeVisible();
    await expect(page.getByText(/^Калибровка: подберите вес/)).toBeVisible();

    // the day's plan from the menu (view only), an exercise's info from it
    await page.getByRole('button', { name: 'Меню тренировки' }).click();
    await sheet(page, 'Тренировка').getByRole('button', { name: 'План тренировки' }).click();
    const plan = sheet(page, 'План тренировки');
    await expect(plan.getByRole('button', { name: /Жим штанги лёжа/ })).toContainText('✓ 2 из 2');
    await expect(plan.getByRole('button', { name: /Махи в стороны/ })).toContainText('пропущено');
    await expect(plan.getByRole('button', { name: /Подъём ног лёжа/ })).toContainText('сейчас');
    await plan.getByRole('button', { name: /Махи в стороны/ }).click();
    await expect(sheet(page, 'Махи в стороны').getByText('Конец')).toBeVisible();
    await sheet(page, 'Махи в стороны').getByRole('button', { name: '‹ План' }).click();
    await expect(sheet(page, 'План тренировки')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByText('Упражнение 3 из 3 · подход 1 из 1')).toBeVisible();

    // finish from the menu with an exercise not done
    await page.getByRole('button', { name: 'Меню тренировки' }).click();
    await sheet(page, 'Тренировка').getByRole('button', { name: 'Завершить тренировку' }).click();
    await expect(page.getByRole('heading', { name: 'Не все упражнения сделаны' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Подъём ног лёжа/ })).toContainText('Вернуться ›');
    await page.getByRole('button', { name: 'Завершить', exact: true }).click();

    // summary: 3 of 5 sets, 32 of 59 reps
    await expect(page.getByRole('heading', { name: 'Тренировка завершена' })).toBeVisible();
    await expect(page.getByText('из 5 по плану')).toBeVisible();
    await expect(page.locator('.a-in', { hasText: 'Подходы' })).toContainText('3');
    await expect(page.getByText('32 из 59 повторов')).toBeVisible();
    // nothing sticks out sideways (iOS would shrink the page to fit it)
    await page.waitForTimeout(1200);
    expect(await page.evaluate(() => [...document.querySelectorAll('body *')].filter((el) => !el.closest('.snow') && el.getBoundingClientRect().right > innerWidth + 1).map((el) => el.tagName + '.' + el.className).slice(0, 5))).toEqual([]);
    await expect(page.locator('.a-in', { hasText: 'Выполнено' })).toContainText('54%');
    const benchCard = page.locator('.card', { hasText: 'Жим штанги лёжа' });
    await expect(benchCard).toContainText('52,5 кг');
    await expect(benchCard).toContainText('× 11');
    await expect(page.locator('.card', { hasText: 'Махи в стороны' })).toContainText('не сделан');
    await page.getByRole('button', { name: 'Продолжить' }).click();
    await expect(page).toHaveURL(/#\/week/);
    await expect(page.getByText('✓ выполнено 54%')).toBeVisible();

    // program progress: 1 of 4 training days done
    await tab(page, 'Спорт').click();
    await expect(page.locator('a', { hasText: 'ИДЁТ СЕЙЧАС' })).toContainText('25%');

    // journal -> summary -> edit
    await tab(page, 'Журнал').click();
    const entry = page.locator('a[href^="#/summary/"]');
    await expect(entry).toHaveCount(1);
    await expect(entry).toContainText('3 упражнения');
    await expect(entry).toContainText('54%');
    await entry.click();
    await expect(page.getByRole('link', { name: '‹ Назад' })).toBeVisible();
    await page.getByRole('button', { name: 'Меню' }).click();
    await sheet(page, 'Тренировка').getByRole('link', { name: 'Изменить' }).click();
    await expect(page).toHaveURL(/#\/workout-edit\/\d+/);
    const ex1 = page.locator('.card', { hasText: 'Жим штанги лёжа' });
    await expect(ex1.getByLabel('Вес').first()).toHaveValue('52,5');
    await ex1.getByLabel('Вес').first().fill('55');
    await ex1.getByLabel('Повторы').first().fill('abc');
    await expect(page.getByRole('button', { name: 'Сохранить' })).toBeDisabled();
    await ex1.getByLabel('Повторы').first().fill('10');
    // fill the missed side raise set
    await page.locator('.card', { hasText: 'Махи в стороны' }).getByLabel('Повторы').nth(1).fill('12');
    await page.getByRole('button', { name: 'Сохранить' }).click();
    await expect(toast(page)).toHaveText('Сохранено');
    await expect(page).toHaveURL(/#\/summary\/\d+/);
    await expect(page.locator('.card', { hasText: 'Жим штанги лёжа' })).toContainText('55 кг');
    await expect(page.locator('.a-in', { hasText: 'Подходы' })).toContainText('4');

    // delete -> journal
    await page.getByRole('button', { name: 'Меню' }).click();
    await sheet(page, 'Тренировка').getByRole('button', { name: 'Удалить тренировку' }).click();
    await sheet(page, 'Тренировка').getByRole('button', { name: 'Да, удалить' }).click();
    await expect(toast(page)).toHaveText('Тренировка удалена');
    await expect(page).toHaveURL(/#\/log$/);
    await expect(page.locator('a[href^="#/summary/"]')).toHaveCount(0);
    await tab(page, 'Спорт').click();
    await expect(page.locator('a', { hasText: 'ИДЁТ СЕЙЧАС' })).toContainText('0%');
    const { workouts } = await call(user.token, 'GET', '/workouts');
    expect(workouts).toHaveLength(0);
    void p;
  });

  test('«Отменить тренировку» deletes it and the day can be started again; an unfinished workout does not count', async ({ authed: page, user }) => {
    await setup(user);
    await startFromWeek(page);
    await page.getByRole('button', { name: 'Сделал' }).click();
    // in progress: Спорт shows «Продолжить», progress stays 0 %
    await open(page, 'sport');
    await expect(page.getByText('идёт тренировка')).toBeVisible();
    await expect(page.locator('a', { hasText: 'ИДЁТ СЕЙЧАС' })).toContainText('0%');
    await page.getByRole('link', { name: 'Продолжить' }).click();
    await expect(page.getByText('Отдых', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Меню тренировки' }).click();
    const m = sheet(page, 'Тренировка');
    await m.getByRole('button', { name: 'Отменить тренировку' }).click();
    await expect(m).toContainText('Отменить тренировку?');
    await m.getByRole('button', { name: 'Нет, продолжить' }).click();
    await expect(m).toHaveCount(0);
    await page.getByRole('button', { name: 'Меню тренировки' }).click();
    await m.getByRole('button', { name: 'Отменить тренировку' }).click();
    await m.getByRole('button', { name: 'Да, отменить' }).click();
    await expect(page).toHaveURL(/#\/week/);
    await expect(page.getByRole('link', { name: 'Начать тренировку' })).toBeVisible();
    const { workouts } = await call(user.token, 'GET', '/workouts');
    expect(workouts).toHaveLength(0);
    expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('podhod-flow-')))).toEqual([]);
  });

  test('day screen: an exercise opens its info in place, «Изменить» → «Отмена» returns to the day; rest over opens the next set by itself', async ({ authed: page, user }) => {
    const wd = weekdayIdx(today());
    await createProgram(user.token, { name: 'Отдых', weeks: 1, days: { [wd]: [{ name: 'Жим штанги лёжа', sets: 2, reps: '5', kg: '40', rest: 15 }] } });
    await open(page, `day/${today()}`);
    await page.getByRole('button', { name: 'Об упражнении: Жим штанги лёжа' }).click();
    await expect(sheet(page, 'Жим штанги лёжа').getByText('Старт')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page).toHaveURL(new RegExp(`#/day/${today()}$`));
    await page.getByRole('link', { name: 'Изменить' }).click();
    await expect(page).toHaveURL(/#\/program\/\d+\/edit/);
    await page.getByRole('link', { name: 'Отмена' }).click();
    await expect(page).toHaveURL(new RegExp(`#/day/${today()}$`));

    await page.locator('.fixed-bottom').getByRole('button', { name: 'Начать' }).click();
    await page.getByRole('button', { name: 'Сделал' }).click();
    await expect(page.getByText('Отдых', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'К подходу' })).toHaveCount(0);
    await page.getByRole('button', { name: '−15 с' }).click();
    await expect(page.getByText('Упражнение 1 из 1 · подход 2 из 2')).toBeVisible();
  });

  test('finishing every set goes straight to the summary; the week card then opens it', async ({ authed: page, user }) => {
    const wd = weekdayIdx(today());
    await createProgram(user.token, { name: 'Короткая', weeks: 1, days: { [wd]: [{ name: 'Жим штанги лёжа', sets: 1, reps: '5', kg: '40', rest: 90 }] } });
    await open(page, `day/${today()}`);
    await page.locator('.fixed-bottom').getByRole('button', { name: 'Начать' }).click();
    await page.getByRole('button', { name: 'Меньше повторений' }).click();
    await page.getByRole('button', { name: 'Сделал' }).click();
    await expect(page.getByRole('heading', { name: 'Тренировка завершена' })).toBeVisible();
    await expect(page.getByText('× 4 из 5')).toBeVisible();
    await expect(page.locator('.a-in', { hasText: 'Выполнено' })).toContainText('80%');
    await page.getByRole('button', { name: 'Продолжить' }).click();
    await expect(page.getByText('✓ выполнено 80%')).toBeVisible();
    // «Итог» on the week opens this workout's summary; «‹ Назад» returns to the week
    await page.getByRole('link', { name: 'Итог' }).click();
    await expect(page).toHaveURL(/#\/summary\/\d+\/week$/);
    await expect(page.getByText('× 4 из 5')).toBeVisible();
    await page.getByRole('link', { name: '‹ Назад' }).click();
    await expect(page).toHaveURL(/#\/week$/);
    // «Изменить» → «Отмена» returns to the week too, not to the summary
    await page.getByRole('link', { name: 'Изменить' }).click();
    await expect(page).toHaveURL(/#\/workout-edit\/\d+\/week$/);
    await page.getByRole('button', { name: 'Отмена' }).or(page.getByRole('link', { name: 'Отмена' })).click();
    await expect(page).toHaveURL(/#\/week$/);
    // the day screen now offers the summary instead of a new workout
    await open(page, `day/${today()}`);
    await expect(page.locator('.fixed-bottom').getByRole('button', { name: 'Итог ›' })).toBeVisible();
    await open(page, 'sport');
    await expect(page.locator('a', { hasText: 'ИДЁТ СЕЙЧАС' })).toContainText('100%');
  });

  test('«‹ Назад» returns to a skipped exercise to do it; at the end a partly done exercise is offered too', async ({ authed: page, user }) => {
    const wd = weekdayIdx(today());
    await createProgram(user.token, { name: 'Пропуски', weeks: 1, days: { [wd]: [
      { name: 'Жим штанги лёжа', sets: 2, reps: '5', kg: '40', rest: 0 },
      { name: 'Тяга штанги в наклоне', sets: 2, reps: '8', kg: '30', rest: 0 },
      { name: 'Приседания со штангой', sets: 1, reps: '5', kg: '50', rest: 0 },
    ] } });
    await open(page, `day/${today()}`);
    await page.locator('.fixed-bottom').getByRole('button', { name: 'Начать' }).click();
    const where = page.locator('span.grow.ell');
    // skip the bench press, then come back to it with «‹ Назад»: it opens to be done, not as a done set
    await page.getByRole('button', { name: 'Пропустить упражнение' }).click();
    await expect(where).toHaveText('Упражнение 2 из 3 · подход 1 из 2');
    await page.getByRole('button', { name: '‹ Назад' }).click();
    await expect(where).toHaveText('Упражнение 1 из 3 · подход 1 из 2');
    await expect(page.getByText('✓ сделан')).toHaveCount(0);
    await page.getByRole('button', { name: 'Сделал' }).click();
    await page.getByRole('button', { name: 'Сделал' }).click();
    // the row: one set, then skip the rest
    await expect(where).toHaveText('Упражнение 2 из 3 · подход 1 из 2');
    await page.getByRole('button', { name: 'Сделал' }).click();
    await page.getByRole('button', { name: 'Пропустить упражнение' }).click();
    await expect(where).toHaveText('Упражнение 3 из 3 · подход 1 из 1');
    // back: the row's undone set opens to be done
    await page.getByRole('button', { name: '‹ Назад' }).click();
    await expect(where).toHaveText('Упражнение 2 из 3 · подход 2 из 2');
    await page.getByRole('button', { name: 'Пропустить упражнение' }).click();
    await page.getByRole('button', { name: 'Сделал' }).click();
    // the end: the partly done row is offered
    await expect(page.getByRole('heading', { name: 'Не все упражнения сделаны' })).toBeVisible();
    const row = page.getByRole('button', { name: /Тяга штанги в наклоне/ });
    await expect(row).toContainText('сделано 1 из 2');
    await expect(page.getByRole('button', { name: /Жим штанги лёжа/ })).toHaveCount(0);
    await row.click();
    await expect(where).toHaveText('Упражнение 2 из 3 · подход 2 из 2');
    await page.getByRole('button', { name: 'Сделал' }).click();
    await expect(page.getByRole('heading', { name: 'Тренировка завершена' })).toBeVisible();
  });

  test('deleting from the workout editor lands on the journal', async ({ authed: page, user }) => {
    const wd = weekdayIdx(today());
    const p = await createProgram(user.token, { name: 'Ред', weeks: 1, days: { [wd]: [{ name: 'Жим штанги лёжа', sets: 2, reps: '5', kg: '40' }] } });
    const { workout } = await call(user.token, 'POST', '/workouts', {
      date: today(), title: 'Грудь', programId: p.id, week: 1, weekday: wd, status: 'finished',
      exercises: [{ exerciseId: null, name: 'Жим штанги лёжа', type: 'weight_reps', rest: 60, sets: [{ plannedWeight: 40, plannedReps: 5, weight: 40, reps: 5 }, { plannedWeight: 40, plannedReps: 5, weight: 40, reps: 5 }] }],
    });
    await open(page, `workout-edit/${workout.id}`);
    await page.getByRole('button', { name: 'Удалить подход' }).nth(1).click();
    await expect(page.getByLabel('Вес')).toHaveCount(1);
    await page.getByRole('button', { name: '+ Подход' }).click();
    await expect(page.getByLabel('Вес')).toHaveCount(2);
    await expect(page.getByLabel('Вес').nth(1)).toHaveValue('40');
    // the editor has no delete button: a workout is deleted only from the summary's «⋯» menu
    await expect(page.getByRole('button', { name: 'Удалить тренировку' })).toHaveCount(0);
    await open(page, `summary/${workout.id}`);
    await page.getByRole('button', { name: 'Меню' }).click();
    await sheet(page, 'Тренировка').getByRole('button', { name: 'Удалить тренировку' }).click();
    await sheet(page, 'Тренировка').getByRole('button', { name: 'Да, удалить' }).click();
    await expect(page).toHaveURL(/#\/log$/);
    await expect(page.getByText('Здесь появятся прошедшие тренировки')).toBeVisible();
  });

  // fixed (was a bug): deleting a workout (summary menu, editor, «Отменить тренировку») calls invalidate('/workouts'), which
  // also refetches the cached '/workouts/<id>' of the workout just deleted -> a failed GET 404 and a console error
  // every time. src/lib/query.ts invalidate() + src/screens/Summary.tsx / WorkoutEdit.tsx / WorkoutFlow.tsx.
  test('deleting a workout makes no failing requests', async ({ authed: page, user }) => {
    const wd = weekdayIdx(today());
    await createProgram(user.token, { name: 'Чисто', weeks: 1, days: { [wd]: [{ name: 'Жим штанги лёжа', sets: 1, reps: '5', kg: '40' }] } });
    const failed: string[] = [];
    page.on('response', (r) => { if (r.status() >= 400) failed.push(`${r.status()} ${r.url()}`); });
    await open(page, `day/${today()}`);
    await page.locator('.fixed-bottom').getByRole('button', { name: 'Начать' }).click();
    await page.getByRole('button', { name: 'Сделал' }).click();
    await page.getByRole('button', { name: 'Продолжить' }).click();
    await expect(page.getByText('✓ выполнено 100%')).toBeVisible(); // back on the week first
    await open(page, `day/${today()}`);
    // the day's main button keeps pulsing, so it is never «stable» for a normal click
    await page.locator('.fixed-bottom').getByRole('button', { name: 'Итог ›' }).click({ force: true });
    await expect(page).toHaveURL(/#\/summary\//);
    await expect(page.getByRole('heading', { name: /Грудь/ })).toBeVisible();
    await page.getByRole('button', { name: 'Меню' }).click();
    await sheet(page, 'Тренировка').getByRole('button', { name: 'Удалить тренировку' }).click();
    await sheet(page, 'Тренировка').getByRole('button', { name: 'Да, удалить' }).click();
    await expect(page).toHaveURL(/#\/log$/);
    await page.waitForTimeout(1000);
    expect(failed).toEqual([]);
  });
});

test.describe('Back keeps the list where it was', () => {
  test('journal: «Показать ещё» and the scroll survive opening a workout and «‹ Назад»', async ({ authed: page, user }) => {
    // a finished workout every other day for 10 weeks: more than the first 4 weeks the journal shows
    for (let i = 1; i <= 70; i += 2) {
      await call(user.token, 'POST', '/workouts', {
        date: addDays(today(), -i), title: `Т${i}`, status: 'finished',
        exercises: [{ exerciseId: null, name: 'Жим штанги лёжа', type: 'weight_reps', rest: 60, sets: [{ plannedWeight: 40, plannedReps: 5, weight: 40, reps: 5 }] }],
      });
    }
    await open(page, 'log');
    await page.getByRole('button', { name: 'Показать ещё 2 недели' }).click();
    const far = page.getByRole('link', { name: /Т3[0-9]\b/ }).last();
    await far.scrollIntoViewIfNeeded();
    const scroller = page.locator('.scroller');
    const before = await scroller.evaluate((el) => el.scrollTop);
    expect(before).toBeGreaterThan(300);
    const title = (await far.locator('b').nth(1).textContent())!;
    await far.click();
    await expect(page).toHaveURL(/#\/summary\//);
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    await page.getByRole('link', { name: '‹ Назад' }).click();
    await expect(page).toHaveURL(/#\/log$/);
    await expect(page.getByRole('link', { name: new RegExp(`${title}\\b`) })).toBeInViewport();
    await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(before - 5);
    // a fresh visit from the tab bar starts at the top
    await tab(page, 'Спорт').click();
    await tab(page, 'Неделя').click();
    await tab(page, 'Журнал').click();
    await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBe(0);
  });
});

test('the status bar strip takes the orange of the workout and gives it back on leaving', async ({ authed: page, user }) => {
  await setup(user);
  await startFromWeek(page);
  const strip = page.locator('.status-bg'), meta = page.locator('meta[name="theme-color"]');
  await expect(strip).toHaveCSS('background-color', 'rgb(255, 90, 31)');
  await expect(meta).toHaveAttribute('content', 'rgb(255, 90, 31)');
  expect((await strip.boundingBox())!.height).toBeGreaterThanOrEqual(12);
  await page.getByRole('button', { name: 'Свернуть тренировку' }).click();
  await expect(strip).toHaveCSS('background-color', 'rgb(246, 245, 242)');
  await expect(meta).toHaveAttribute('content', 'rgb(246, 245, 242)');
});
