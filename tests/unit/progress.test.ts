import { describe, it, expect } from 'vitest';
import { allRecords, deltaText, e1rm, pctOf, periodRange, sessions, setsPerGroup, tonsText, trends, weeklyVolume, workoutRecords } from '../../src/lib/progress';
import type { Exercise, Workout } from '../../src/lib/types';

let nextId = 1;
type S = [number | null, number | null] | [number | null, number | null, false];
function wo(date: string, ex: { id: number | null; name: string; type?: string; sets: S[] }[], status: Workout['status'] = 'finished'): Workout {
  return {
    id: nextId++, programId: null, week: null, weekday: null, title: 'T', date, status, startedAt: Date.parse(`${date}T10:00:00Z`), finishedAt: null,
    exercises: ex.map((e, i) => ({
      position: i, exerciseId: e.id, name: e.name, kind: null, muscles: null, type: e.type ?? 'weight_reps', rest: 60, skippedAt: null,
      sets: e.sets.map(([weight, reps, done], k) => ({ index: k, plannedWeight: weight, plannedReps: reps ?? 0, weight, reps, completedAt: done === false ? null : 1 })),
    })),
  };
}
const bench = (sets: S[]) => ({ id: 1, name: 'Жим штанги лёжа', sets });

describe('e1rm', () => {
  it('Epley to 0,5 kg; a single is the weight itself; no weight or over 10 reps tells nothing', () => {
    expect(e1rm(80, 5)).toBe(93.5); // 93,33 -> 93,5
    expect(e1rm(100, 1)).toBe(100);
    expect(e1rm(60, 10)).toBe(80);
    expect(e1rm(60, 11)).toBeNull();
    expect(e1rm(null, 5)).toBeNull();
    expect(e1rm(0, 5)).toBeNull();
  });
  it('working weights from a max are rounded to 2,5 kg', () => {
    expect(pctOf(93.5, 85)).toBe(80);
    expect(pctOf(93.5, 70)).toBe(65);
  });
});

describe('sessions', () => {
  it('only done sets of finished workouts; best set, heaviest, most reps and volume per exercise', () => {
    const list = sessions([
      wo('2026-12-01', [bench([[80, 5], [80, 4], [60, 12], [90, 3, false]])]),
      wo('2026-12-02', [bench([[100, 5]])], 'in_progress'),
    ]);
    expect(list).toHaveLength(1);
    const s = list[0];
    expect(s.metric).toBe('kg');
    expect(s.sets).toHaveLength(3); // the undone 90 × 3 is not a set
    expect(s.e1rm).toBe(93.5);
    expect(s.top).toEqual({ weight: 80, reps: 5 });
    expect(s.most).toEqual({ weight: 60, reps: 12 });
    expect(s.volume).toBe(80 * 5 + 80 * 4 + 60 * 12);
  });
  it('no weight is a reps exercise, a timed one is time; neither has a max or volume', () => {
    const [pull, plank] = sessions([wo('2026-12-01', [{ id: 2, name: 'Подтягивания', sets: [[null, 8], [null, 10]] }, { id: 3, name: 'Планка', type: 'time', sets: [[null, 60]] }])]);
    expect(pull.metric).toBe('reps');
    expect(pull.e1rm).toBeNull();
    expect(pull.most?.reps).toBe(10);
    expect(plank.metric).toBe('time');
    expect(plank.volume).toBe(0);
  });
});

describe('records', () => {
  it('the first time is no record; heavier is «лучший вес», a better set at the same weight is a new max, the same is nothing', () => {
    const ws = [
      wo('2026-11-01', [bench([[75, 5]])]),
      wo('2026-11-05', [bench([[80, 3]])]), // heavier: weight record
      wo('2026-11-09', [bench([[80, 5]])]), // same top weight, more reps: e1rm record
      wo('2026-11-12', [bench([[70, 5]])]), // nothing
    ];
    const r = allRecords(sessions(ws));
    expect(r.map((x) => [x.date, x.kind])).toEqual([['2026-11-05', 'weight'], ['2026-11-09', 'e1rm']]);
    expect(r[1].value).toBe(93.5);
    expect(r[1].before).toBe(88); // the best before: 80 × 3
  });
  it('a workout is checked only against earlier ones, not against later ones or itself', () => {
    const a = wo('2026-11-01', [bench([[70, 5]])]);
    const b = wo('2026-11-05', [bench([[75, 5]])]);
    const c = wo('2026-11-09', [bench([[90, 5]])]);
    expect(workoutRecords(b, [a, b, c]).map((x) => x.kind)).toEqual(['weight']);
    expect(workoutRecords(a, [a, b, c])).toEqual([]);
  });
  it('reps and time: more than ever before', () => {
    const r = allRecords(sessions([
      wo('2026-11-01', [{ id: 2, name: 'Подтягивания', sets: [[null, 8]] }, { id: 3, name: 'Планка', type: 'time', sets: [[null, 60]] }]),
      wo('2026-11-03', [{ id: 2, name: 'Подтягивания', sets: [[null, 10]] }, { id: 3, name: 'Планка', type: 'time', sets: [[null, 45]] }]),
    ]));
    expect(r.map((x) => [x.name, x.kind, x.value, x.before])).toEqual([['Подтягивания', 'reps', 10, 8]]);
  });
});

describe('periods and totals', () => {
  it('a period is whole weeks from Monday ending today, the one before it has the same length', () => {
    const p = periodRange(28, '2026-12-09'); // Wednesday
    expect(p.from).toBe('2026-11-16');
    expect(p.weeks).toEqual(['2026-11-16', '2026-11-23', '2026-11-30', '2026-12-07']);
    expect(p.prevFrom).toBe('2026-10-19');
    expect(p.prevTo).toBe('2026-11-15');
  });
  it('volume by week, sets per body part per week, trends most trained first', () => {
    const list = sessions([
      wo('2026-11-30', [bench([[50, 10], [50, 10]]), { id: 4, name: 'Присед', sets: [[100, 5]] }]),
      wo('2026-12-08', [bench([[60, 10]])]),
    ]);
    expect(weeklyVolume(list, ['2026-11-30', '2026-12-07'])).toEqual([1500, 600]);
    const ex = (id: number, group: string) => [id, { id, group } as Exercise] as const;
    expect(setsPerGroup(list, new Map([ex(1, 'chest'), ex(4, 'legs')]), 2)).toEqual([{ group: 'chest', name: 'Грудь', perWeek: 1.5 }, { group: 'legs', name: 'Ноги', perWeek: 0.5 }]);
    const t = trends(list);
    expect(t[0]).toMatchObject({ name: 'Жим штанги лёжа', values: [66.5, 80], count: 2 });
  });
  it('texts', () => {
    expect(tonsText(38240)).toBe('38,2 т');
    expect(tonsText(850)).toBe('850 кг');
    expect(deltaText('kg', 8.5)).toBe('+8,5 кг');
    expect(deltaText('reps', -2)).toBe('−2 повт.');
    expect(deltaText('kg', 0)).toBe('без изменений');
  });
});
