import { test, expect, open, today, addDays, weekStart, weekdayIdx, call, exId, createProgram, expectNoLayoutProblems, type User } from './fixtures';

type Set_ = [number | null, number];
async function logWorkout(user: User, date: string, ex: { name: string; sets: Set_[]; type?: string }[], extra: Record<string, unknown> = {}) {
  const exercises = [];
  for (const e of ex) {
    exercises.push({
      exerciseId: await exId(user.token, e.name), name: e.name, type: e.type ?? 'weight_reps', rest: 60,
      sets: e.sets.map(([weight, reps]) => ({ plannedWeight: weight, plannedReps: reps, weight, reps })),
    });
  }
  const { workout } = await call(user.token, 'POST', '/workouts', { date, title: 'Тренировка', status: 'finished', exercises, ...extra });
  return workout as { id: number };
}

test.describe('Progress', () => {
  test('journal › «Прогресс»: totals, strength, volume, sets per muscle, records; an exercise opens its progress, «Назад» returns', async ({ authed: page, user }) => {
    const t = today();
    await logWorkout(user, addDays(t, -20), [{ name: 'Жим штанги лёжа', sets: [[70, 5], [70, 5]] }, { name: 'Подтягивания', sets: [[null, 8]] }]);
    await logWorkout(user, addDays(t, -13), [{ name: 'Жим штанги лёжа', sets: [[75, 5], [75, 5]] }]);
    await logWorkout(user, addDays(t, -6), [{ name: 'Жим штанги лёжа', sets: [[80, 5], [77.5, 6]] }, { name: 'Подтягивания', sets: [[null, 10]] }]);
    const bench = await exId(user.token, 'Жим штанги лёжа');

    await open(page, 'log');
    await page.getByRole('tab', { name: 'Прогресс' }).click();
    await expect(page).toHaveURL(/#\/log\/progress$/);
    await page.getByRole('button', { name: '4 нед' }).click();
    const tile = (label: string) => page.locator('.card', { has: page.getByText(label, { exact: true }) });
    await expect(tile('Тренировок')).toContainText('3');
    // 70×5×2 + 75×5×2 + 80×5 + 77,5×6 = 2315 kg
    await expect(tile('Поднято всего')).toContainText('2,3 т');
    // 75 (heavier) and 80 (heavier) for the bench, 10 pull-ups: 3 records in 2 exercises
    await expect(tile('Новых рекордов')).toContainText('3');
    await expect(tile('Новых рекордов')).toContainText('в 2 упражнениях');
    const strength = page.locator('section', { has: page.getByText('Топ-5 по силе', { exact: true }) });
    // max 80 × 5 = 93,5 (77,5 × 6 = 93); up from 70 × 5 = 81,5
    await expect(strength.getByRole('link', { name: /Жим штанги лёжа/ })).toContainText('93,5 кг');
    await expect(strength.getByRole('link', { name: /Жим штанги лёжа/ })).toContainText('+12 кг');
    // the weekly volume names its numbers: this week first, another week on tap
    const volume = page.locator('section', { has: page.getByText('Объём по неделям', { exact: true }) });
    await expect(volume).toContainText('эта неделя');
    await expect(volume).toContainText('865 кг'); // 80×5 + 77,5×6, done 6 days ago
    await volume.getByRole('button', { name: /^неделя с .*: 750 кг$/ }).click(); // 75×5×2
    await expect(volume.getByRole('button', { name: /750 кг$/ })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText('Подходы на мышцы')).toBeVisible();
    await expect(page.getByText('Последние рекорды')).toBeVisible();
    await expect(page.getByRole('link', { name: /Подтягивания.*× 10 · больше повторов/ })).toBeVisible();
    await expectNoLayoutProblems(page, 'log/progress');

    await strength.getByRole('link', { name: /Жим штанги лёжа/ }).click();
    await expect(page).toHaveURL(new RegExp(`#/progress/${bench}$`));
    await expect(page.getByRole('heading', { name: 'Жим штанги лёжа' })).toBeVisible();
    await expect(page.getByText('Расчётный максимум')).toBeVisible();
    await expect(page.getByText('93,5 кг').first()).toBeVisible();
    await expect(tile('Лучший вес')).toContainText('80 кг');
    await expect(tile('Больше всего повторов')).toContainText('77,5 кг × 6');
    // 85 % of 93,5 = 79,5 -> 80 on the 2,5 kg step
    await expect(page.locator('section', { hasText: 'Рабочие веса от максимума' }).locator('div', { hasText: /^85%/ })).toContainText('80 кг');
    // two charts, each with its numbers: the heaviest set and the kg lifted per workout
    const weight = page.locator('section', { has: page.getByText('Вес', { exact: true }) });
    await expect(weight.getByRole('button')).toHaveCount(3);
    await expect(weight).toContainText('80 кг'); // the latest
    await weight.getByRole('button').first().click();
    await expect(weight.getByRole('button').first()).toHaveAccessibleName(/: 70 кг$/);
    const vol = page.locator('section', { has: page.getByText('Объём', { exact: true }) });
    await expect(vol.getByRole('button').last()).toHaveAccessibleName(/: 865 кг$/);
    await expectNoLayoutProblems(page, 'progress/<bench>');
    await page.getByRole('link', { name: '‹ Назад' }).click();
    await expect(page).toHaveURL(/#\/log\/progress$/);
    // the period picked stays
    await expect(page.getByRole('button', { name: '4 нед' })).toHaveAttribute('aria-pressed', 'true');
    // «Тренировки» switches back without a step in history
    await page.getByRole('tab', { name: 'Тренировки' }).click();
    await expect(page).toHaveURL(/#\/log$/);
  });

  test('no workouts yet: «Прогресс» says so', async ({ authed: page }) => {
    await open(page, 'log/progress');
    await expect(page.getByText('Здесь появится прогресс — после первой тренировки')).toBeVisible();
  });

  test('summary: «Новый рекорд» against earlier workouts only; the first time is none', async ({ authed: page, user }) => {
    const t = today();
    const first = await logWorkout(user, addDays(t, -3), [{ name: 'Жим штанги лёжа', sets: [[70, 5]] }]);
    const second = await logWorkout(user, addDays(t, -1), [{ name: 'Жим штанги лёжа', sets: [[72.5, 5]] }, { name: 'Подтягивания', sets: [[null, 6]] }]);
    await open(page, `summary/${second.id}`);
    const card = page.locator('section', { hasText: 'Новый рекорд' });
    await expect(card).toContainText('Жим штанги лёжа');
    await expect(card).toContainText('72,5 кг × 5 — лучший вес');
    await expect(card).toContainText('максимум +3 кг'); // 81,5 -> 84,5
    await expect(card).not.toContainText('Подтягивания'); // first time: no record
    await open(page, `summary/${first.id}`);
    await expect(page.getByRole('heading', { name: 'Тренировка' })).toBeVisible();
    await expect(page.getByText(/Новы[йе] рекорд/)).toHaveCount(0);
  });

  test('program «Итоги»: week, workouts done, the max of each lift since the start', async ({ authed: page, user }) => {
    const t = today();
    const wd = weekdayIdx(t);
    const p = await createProgram(user.token, { name: 'Итоговая', weeks: 4, startDate: addDays(weekStart(t), -7), days: { [wd]: [{ name: 'Жим штанги лёжа', sets: 2, reps: '5', kg: '70' }] } });
    await logWorkout(user, addDays(t, -7), [{ name: 'Жим штанги лёжа', sets: [[70, 5], [70, 5]] }, { name: 'Приседания со штангой', sets: [[100, 5]] }], { programId: p.id, week: 1, weekday: wd });
    await logWorkout(user, t, [{ name: 'Жим штанги лёжа', sets: [[75, 5], [75, 4]] }, { name: 'Приседания со штангой', sets: [[110, 5]] }], { programId: p.id, week: 2, weekday: wd });
    await open(page, `program/${p.id}`);
    await page.getByRole('tab', { name: 'Итоги' }).click();
    await expect(page.getByText('Неделя 2 из 4')).toBeVisible();
    // of the whole program: 2 of its 4 days
    await expect(page.getByText('2 из 4 тренировок')).toBeVisible();
    await expect(page.getByRole('img', { name: 'Сделано 2 из 4 тренировок программы, 50%' })).toBeVisible();
    await expect(page.getByText('Подходы выполнены на 100%')).toBeVisible();
    // ordered by growth: squat 116,5 -> 128,5 (+10 %) before bench 81,5 -> 87,5 (+7 %)
    const top = page.locator('section', { has: page.getByText('Топ-5 по прибавке', { exact: true }) }).getByRole('link');
    await expect(top).toHaveCount(2);
    await expect(top.first()).toContainText('Приседания со штангой');
    await expect(top.first()).toContainText('+10%');
    const row = page.getByRole('link', { name: /Жим штанги лёжа/ });
    await expect(row).toContainText('максимум 81,5 → 87,5 кг');
    await expect(row).toContainText('+7%');
    await expectNoLayoutProblems(page, 'program results');
    await row.click();
    await expect(page.getByText('Расчётный максимум')).toBeVisible();
    await page.getByRole('link', { name: '‹ Назад' }).click();
    // back on the same part of the program
    await expect(page.getByRole('tab', { name: 'Итоги' })).toHaveAttribute('aria-selected', 'true');
  });

  test('the exercise card links to its progress once it was done', async ({ authed: page, user }) => {
    const bench = await exId(user.token, 'Жим штанги лёжа');
    await open(page, `exercises/all/${bench}`);
    await expect(page.getByRole('heading', { name: 'Жим штанги лёжа' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Мой прогресс ›' })).toHaveCount(0);
    await logWorkout(user, today(), [{ name: 'Жим штанги лёжа', sets: [[60, 8]] }]);
    await page.reload(); // the workouts list is cached for a moment
    await page.getByRole('link', { name: 'Мой прогресс ›' }).click();
    await expect(page).toHaveURL(new RegExp(`#/progress/${bench}$`));
    await expect(page.getByText('Графики появятся после второй тренировки')).toBeVisible();
  });
});
