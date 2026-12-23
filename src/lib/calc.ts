import { addDays, diffDays, fromDay, plural, toDay, today, weekdayIdx, weekStart, type Day } from './dates';
import type { Entry, Exercise, Goal, Macros, Me, Meal, PlanRow, Program, Sex, TrainingMode, Workout } from './types';

/** Rest between sets when neither the program row nor the exercise sets one (base exercises default to 3 min). */
export const DEFAULT_REST = 180;
export const kcal = (m: Macros) => Math.round(m[0] * 4 + m[1] * 9 + m[2] * 4);
export const fmt = (n: number) => Math.round(n).toLocaleString('ru-RU');

// ---------- norms ----------
/** Latest norm of that day type in effect on the date; null when the training-day norm is not set. */
export function setNormFor(me: Me, date: Day, type: 'training' | 'rest'): Macros | null {
  // The latest norm in effect on `date` (by its date, not by list order); before any, the earliest one.
  let found: { from: Day; macros: Macros | null } | undefined;
  let first: { from: Day; macros: Macros | null } | undefined;
  for (const n of me.norms) {
    if (n.type !== type) continue;
    if (!first || n.from < first.from) first = n;
    if (n.from <= date && (!found || n.from >= found.from)) found = n;
  }
  return (found ?? first)?.macros ?? null;
}

/** False when no calories were ever set (skipped at sign-up): screens then show only what was eaten. */
export const hasNorm = (me: Me) => me.norms.some((n) => n.type === 'rest' && !!n.macros);

/** Norm used for a day: a training day without its own norm falls back to the rest-day norm. */
export function normFor(me: Me, date: Day, type: 'training' | 'rest'): Macros {
  const rest = setNormFor(me, date, 'rest') ?? [0, 0, 0];
  return type === 'training' ? setNormFor(me, date, 'training') ?? rest : rest;
}

// ---------- energy formula ----------
export interface EnergyInput {
  sex: Sex; weight: number; bodyFat: number; steps: number;
  trainingMode: TrainingMode; trainingMin: number; trainingKcal: number;
}
export const GOAL_FACTOR: Record<Goal, number> = { lose: 0.9, keep: 1, gain: 1.1 };

/** Protein and fat grams for a body: protein 1.8 g/kg, fat 0.9 g/kg (men) or 1 g/kg (women). */
const pfFor = (weight: number, sex: Sex) => [Math.round(1.8 * weight), Math.round((sex === 'f' ? 1 : 0.9) * weight)] as const;

/**
 * Daily expenditure: Katch-McArdle BMR + 17 % digestion + steps (20-40 kcal per 1000 by body size) + training.
 * With `goal` the steps (rest day) and the training (training day) move by a few kcal so that the day's plan
 * (spend × goal) minus protein and fat leaves a whole number of grams of carbs: the plan then equals the spend with
 * the goal to the calorie and fat stays exactly by its formula (carbs alone could only step by 4 kcal).
 */
export function energy(e: EnergyInput, goal?: Goal) {
  const lean = e.weight * (1 - e.bodyFat / 100);
  const bmr = Math.round(370 + 21.6 * lean);
  const tef = Math.round(bmr * 0.17);
  const per1000 = Math.max(20, Math.min(40, e.weight * 0.4));
  let steps = Math.round((e.steps / 1000) * per1000);
  let training = Math.round(e.trainingMode === 'time' ? 0.07 * e.weight * e.trainingMin : e.trainingMode === 'kcal' ? e.trainingKcal : 0);
  if (goal) {
    const k = GOAL_FACTOR[goal], [p, f] = pfFor(e.weight, e.sex);
    const fits = (spend: number) => (((Math.round(spend * k) - 4 * p - 9 * f) % 4) + 4) % 4 === 0;
    const nudge = (base: number, part: number) => {
      for (const d of [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6, 7, 8]) if (part + d >= 0 && fits(base + d)) return part + d;
      return part;
    };
    steps = nudge(bmr + tef + steps, steps);
    if (e.trainingMode !== 'none') training = nudge(bmr + tef + steps + training, training);
  }
  const rest = bmr + tef + steps;
  return { lean, bmr, tef, per1000, steps, training, rest, train: rest + training };
}

/** Macros for a calorie target: protein 1.8 g/kg, fat 0.9 g/kg (men) or 1 g/kg (women), the rest carbs (whole grams). */
export function macrosFor(kcalTarget: number, weight: number, sex: Sex): Macros {
  const [p, f] = pfFor(weight, sex);
  return [p, f, Math.max(0, Math.round((Math.round(kcalTarget) - 4 * p - 9 * f) / 4))];
}

/** Suggested norms; no training means no training-day norm. Their calories equal energy(e, goal) × the goal exactly. */
export function suggestNorms(e: EnergyInput, goal: Goal): { training: Macros | null; rest: Macros } {
  const en = energy(e, goal), k = GOAL_FACTOR[goal];
  return {
    rest: macrosFor(en.rest * k, e.weight, e.sex),
    training: e.trainingMode === 'none' ? null : macrosFor(en.train * k, e.weight, e.sex),
  };
}

// ---------- programs ----------
export function activeProgram(programs: Program[] | undefined): Program | undefined {
  // Only the active one: after the current program is deleted, an older replaced one must not plan workouts.
  return programs?.find((p) => p.active);
}
export const programEnd = (p: Program): Day => addDays(p.startDate, p.weeks * 7);

/** Program week number (1-based) for a date, or null when the date is outside the program. */
export function programWeek(p: Program, date: Day): number | null {
  const d = diffDays(date, p.startDate);
  if (d < 0 || d >= p.weeks * 7) return null;
  return Math.floor(d / 7) + 1;
}

export function planRows(p: Program, week: number, weekday: number): PlanRow[] {
  return p.plan[String(week)]?.[String(weekday)] ?? [];
}

/** Weekdays of a program week that have exercises (the week's training days). */
export const weekTrainingDays = (p: Program, week: number) => p.weekdays.filter((wd) => planRows(p, week, wd).length > 0);

/**
 * The program day each day (Mon..Sun) of a program week hosts, null = rest: as planned, or as reordered with «Перенести».
 * A stored order is checked against the current plan: days of sessions that no longer exist rest, and a session missing
 * from it returns to its own day when that day is free.
 */
export function weekSchedule(p: Program, week: number): (number | null)[] {
  const days = weekTrainingDays(p, week);
  const own = [0, 1, 2, 3, 4, 5, 6].map((d) => (days.includes(d) ? d : null));
  const stored = p.moves?.[String(week)];
  if (!Array.isArray(stored) || stored.length !== 7) return own;
  const out = stored.map((s) => (s !== null && days.includes(s) ? s : null));
  for (const d of days) if (!out.includes(d) && out[d] === null) out[d] = d;
  return out;
}

/** Training day if a program covers the date and the week's schedule puts a session with exercises on it (an empty day is a rest day). */
export function plannedFor(p: Program | undefined, date: Day): { week: number; weekday: number; rows: PlanRow[] } | null {
  if (!p) return null;
  if (date < toDay(new Date(p.createdAt))) return null; // days before the program existed are not training days
  const week = programWeek(p, date);
  if (week === null) return null;
  const wd = weekSchedule(p, week)[weekdayIdx(date)];
  if (wd === null) return null;
  const rows = planRows(p, week, wd);
  return rows.length ? { week, weekday: wd, rows } : null;
}

/** Program training days: each selected weekday of each week that has exercises; empty ones are rest days. */
export function programSlots(p: Program): { week: number; weekday: number; date: Day }[] {
  const out: { week: number; weekday: number; date: Day }[] = [];
  for (let week = 1; week <= p.weeks; week++) {
    weekSchedule(p, week).forEach((wd, d) => {
      if (wd !== null) out.push({ week, weekday: wd, date: addDays(p.startDate, (week - 1) * 7 + d) });
    });
  }
  return out;
}

/** Progress counts training days only: training days already behind `on` out of all program training days (rest days don't move it). */
export function programProgress(p: Program, on: Day = today()) {
  const total = p.weeks * 7;
  const slots = programSlots(p);
  const passed = slots.filter((s) => s.date < on).length;
  const pct = diffDays(on, p.startDate) >= total ? 100 : slots.length ? Math.round((passed / slots.length) * 100) : 0;
  const current = Math.min(p.weeks, Math.max(1, Math.floor(diffDays(on, p.startDate) / 7) + 1));
  return { pct, currentWeek: current, finished: diffDays(on, p.startDate) >= total, started: diffDays(on, p.startDate) >= 0 };
}

/** Program progress by workouts actually done: program days with a finished workout out of all program training days. */
export function programDonePct(p: Program, workouts: Workout[]): number {
  const slots = programSlots(p);
  if (!slots.length) return 0;
  const done = slots.filter((s) => workouts.some((w) => w.programId === p.id && w.week === s.week && w.weekday === s.weekday && w.status === 'finished')).length;
  return Math.round((done / slots.length) * 100);
}

export const timesPerWeek = (n: number) => `${n} ${plural(n, ['раз', 'раза', 'раз'])} в неделю`;
export const weeksText = (n: number) => `${n} ${plural(n, ['неделя', 'недели', 'недель'])}`;

// ---------- plan rows ----------
export function parseReps(s: string): { min: number; max: number } {
  const m = String(s).match(/^(\d+)\s*(?:[–-]\s*(\d+))?$/);
  if (!m) return { min: 0, max: 0 };
  const a = Number(m[1]), b = m[2] ? Number(m[2]) : a;
  return { min: Math.min(a, b), max: Math.max(a, b) };
}

/** "60" | "60/65/65" | "" -> per-set weights (null = no weight). */
export function setWeights(kg: string, sets: number): (number | null)[] {
  const parts = String(kg ?? '').split('/').map((x) => x.trim().replace(',', '.')).filter((x) => x !== '');
  const nums = parts.map(Number).filter((n) => Number.isFinite(n));
  return Array.from({ length: sets }, (_, i) => (nums.length ? nums[Math.min(i, nums.length - 1)] : null));
}

/** Done share in %, rounded; 100 only when everything is done (99.6 % shows as 99). */
export function donePct(done: number, plan: number): number {
  if (plan <= 0 || done <= 0) return 0;
  if (done >= plan) return 100;
  return Math.min(99, Math.round((done / plan) * 100));
}

export const showKg = (n: number | null | undefined) => (n == null ? '—' : String(Math.round(n * 100) / 100).replace('.', ','));
export const mmss = (t: number) => { const s = Math.max(0, Math.round(t)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

const GROUP_RU: Record<string, string> = { legs: 'Ноги', back: 'Спина', chest: 'Грудь', shoulders: 'Плечи', arms: 'Руки', abs: 'Пресс', cardio: 'Кардио', warmup: 'Разминка' };

/** A past day against its calorie plan: under 90 % «меньше плана», up to 105 % «по плану», above «больше плана». */
export const dayState = (eaten: number, plan: number): 'under' | 'ok' | 'over' => (plan <= 0 ? 'ok' : eaten > plan * 1.05 ? 'over' : eaten < plan * 0.9 ? 'under' : 'ok');

/** A time in seconds as people say it: «45 с», «10 мин», «1:30». */
export const durText = (sec: number) => { const s = Math.max(0, Math.round(sec)); return s < 60 ? `${s} с` : s % 60 === 0 ? `${s / 60} мин` : mmss(s); };
/** «3×10» for reps; for a timed exercise the reps are seconds: «10 мин», «3 × 45 с». */
export function schemeText(r: { sets: number | string; reps: string }, type?: string | null): string {
  const reps = String(r.reps).replace('-', '–');
  if (type !== 'time') return `${r.sets}×${reps}`;
  const t = reps.split('–').map((x) => durText(Number(x))).join('–');
  return Number(r.sets) === 1 ? t : `${r.sets} × ${t}`;
}
export const MUSCLE_RU: Record<string, string> = {
  chest: 'грудь', shoulders: 'плечи', biceps: 'бицепс', forearms: 'предплечья', abs: 'пресс', quads: 'квадрицепс', calves: 'икры',
  traps: 'трапеции', reardelts: 'задние дельты', lats: 'широчайшие', triceps: 'трицепс', lowerback: 'поясница', glutes: 'ягодицы', hamstrings: 'бицепс бедра',
};
export const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

export function exerciseSubtitle(e: Exercise): string {
  if (e.subtitle) return e.subtitle;
  return cap([...e.primary, ...e.secondary].slice(0, 3).map((m) => MUSCLE_RU[m] ?? m).join(' · '));
}

/** Title for a training day: two most frequent groups, e.g. «Грудь и плечи». */
export function dayTitle(rows: PlanRow[], byId: Map<number, Exercise>, fallback: string): string {
  const count = new Map<string, number>();
  for (const r of rows) {
    const g = byId.get(r.exerciseId)?.group;
    if (g && g !== 'warmup') count.set(g, (count.get(g) ?? 0) + 1); // a warmup does not name the day
  }
  const top = [...count.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([g]) => GROUP_RU[g] ?? g);
  if (!top.length) return fallback;
  return top.length === 1 ? top[0] : `${top[0]} и ${top[1].toLowerCase()}`;
}

/** Body for POST /workouts from the program plan. */
export function workoutFromPlan(p: Program, week: number, weekday: number, date: Day, byId: Map<number, Exercise>, title: string) {
  const rows = planRows(p, week, weekday);
  return {
    date, title, programId: p.id, week, weekday,
    exercises: rows.map((r) => {
      const ex = byId.get(r.exerciseId);
      const reps = parseReps(r.reps).max;
      return {
        exerciseId: r.exerciseId, name: ex?.name ?? 'Упражнение', kind: ex?.kind ?? null,
        muscles: ex ? exerciseSubtitle(ex) : '', type: ex?.type ?? 'weight_reps',
        rest: r.rest ?? ex?.rest ?? DEFAULT_REST,
        sets: setWeights(r.kg, r.sets).map((w) => ({ plannedWeight: w, plannedReps: reps })),
      };
    }),
  };
}

// ---------- workout stats ----------
export function workoutStats(w: Workout) {
  let done = 0, total = 0, D = 0, P = 0;
  for (const e of w.exercises) {
    for (const s of e.sets) {
      total += 1;
      P += s.plannedReps;
      if (s.completedAt !== null && s.reps !== null) {
        done += 1;
        D += Math.min(s.reps, s.plannedReps);
      }
    }
  }
  return { done, total, D, P, pct: donePct(D, P) };
}
/** Planned length of a session in minutes: each set ≈ 45 s of work plus its rest. */
/** A set takes ~45 s, a timed one its own time (the reps are seconds); plus the rest after it. */
export const planMinutes = (rows: PlanRow[], byId: Map<number, Exercise>) =>
  Math.round(rows.reduce((a, r) => {
    const ex = byId.get(r.exerciseId), work = ex?.type === 'time' ? Number(String(r.reps).split(/[–-]/).pop()) || 45 : 45;
    return a + r.sets * (work + (r.rest ?? ex?.rest ?? DEFAULT_REST));
  }, 0) / 60);

export const durationMin = (w: Workout) => (w.free ? w.durationMin ?? null : w.finishedAt ? Math.max(1, Math.round((w.finishedAt - w.startedAt) / 60000)) : null);

// ---------- food ----------
export const MEALS: Meal[] = ['breakfast', 'lunch', 'dinner', 'snack'];
export const MEAL_RU: Record<Meal, string> = { breakfast: 'Завтрак', lunch: 'Обед', snack: 'Перекус', dinner: 'Ужин' };
export const MEAL_IN: Record<Meal, string> = { breakfast: 'в завтрак', lunch: 'в обед', snack: 'в перекус', dinner: 'в ужин' };

export const entryMacros = (e: { protein: number; fat: number; carbs: number; grams: number }): Macros =>
  [(e.protein * e.grams) / 100, (e.fat * e.grams) / 100, (e.carbs * e.grams) / 100];

/** Effective kcal per 100 g: the label value when stored, else computed from macros. */
export const kcal100 = (x: { protein: number; fat: number; carbs: number; kcal?: number | null }) => x.kcal ?? kcal([x.protein, x.fat, x.carbs]);
/** Kcal of an amount in grams (not rounded). */
export const kcalAt = (x: { protein: number; fat: number; carbs: number; kcal?: number | null }, grams: number) =>
  ((x.kcal ?? x.protein * 4 + x.fat * 9 + x.carbs * 4) * grams) / 100;
/** True when the label kcal per 100 g is stored with tenths (274,5): then kcal is shown to one decimal too. */
export const kcalTenths = (x: { kcal?: number | null }) => x.kcal != null && Math.round(x.kcal * 10) % 10 !== 0;
/** Kcal as a whole number, or to one decimal for a product whose label kcal has tenths. */
export const fmtKcal = (n: number, tenths = false) =>
  tenths ? (Math.round(n * 10) / 10).toLocaleString('ru-RU', { maximumFractionDigits: 1 }) : fmt(n);
export const entryKcal = (e: { protein: number; fat: number; carbs: number; kcal?: number | null; grams: number }) => kcalAt(e, e.grams);
export const sumKcal = (list: { protein: number; fat: number; carbs: number; kcal?: number | null; grams: number }[]) =>
  list.reduce((a, e) => a + entryKcal(e), 0);

export function sumMacros(list: Macros[]): Macros {
  return list.reduce<Macros>((a, m) => [a[0] + m[0], a[1] + m[1], a[2] + m[2]], [0, 0, 0]);
}

export function dayTotals(entries: Entry[]) {
  const byDate = new Map<Day, { macros: Macros; kcal: number; meals: Record<Meal, Macros>; mealKcal: Record<Meal, number>; count: number }>();
  for (const e of entries) {
    let d = byDate.get(e.date);
    if (!d) {
      d = {
        macros: [0, 0, 0], kcal: 0, meals: { breakfast: [0, 0, 0], lunch: [0, 0, 0], snack: [0, 0, 0], dinner: [0, 0, 0] },
        mealKcal: { breakfast: 0, lunch: 0, snack: 0, dinner: 0 }, count: 0,
      };
      byDate.set(e.date, d);
    }
    const m = entryMacros(e);
    d.macros = sumMacros([d.macros, m]);
    d.meals[e.meal] = sumMacros([d.meals[e.meal], m]);
    const k = entryKcal(e);
    d.kcal += k;
    d.mealKcal[e.meal] += k;
    d.count += 1;
  }
  return byDate;
}

/** Macros to one decimal, as on the package (17,2 / 5 / 0,3); a zero is left out. */
export const fmt1 = (n: number) => String(Math.round(n * 10) / 10).replace('.', ',');
export const macroLine = (m: Macros) =>
  ['Б', 'Ж', 'У'].map((l, i) => (Math.round(m[i] * 10) ? `${l} ${fmt1(m[i])}` : '')).filter(Boolean).join(' ');
/** Grams (or pieces) to hundredths, as typed: 62,5 / 150 / 0,33. */
export const fmtG = (n: number) => String(Math.round(n * 100) / 100).replace('.', ',');
/** Typed text of a value per 100 g: up to 3 digits and hundredths («12», «3,25», «3.25»). */
export const isPer100 = (s: string, max: number) => /^\d{1,3}([.,]\d{1,2})?$/.test(s.trim()) && gramsIn(s) <= max;
/** Protein + fat + carbs fit in 100 g (33,33 + 33,33 + 33,34 is a hair over 100 in binary; the server allows the same). */
export const macrosFit = (p: number, f: number, c: number) => p + f + c <= 100.0001;
/** Typed grams («62,5», «62.5», «62,») → a number; blank or junk → 0. */
export const gramsIn = (s: string) => Number(String(s).trim().replace(',', '.').replace(/\.$/, '')) || 0;

// ---------- raw ⇄ cooked ----------
/** A portion weighed raw → its weight cooked, or back, given the weight of the whole batch raw and cooked; null until all are typed. */
export const cookedOf = (raw: number, cooked: number, portion: number, from: 'raw' | 'cooked') =>
  (raw > 0 && cooked > 0 && portion > 0 ? (from === 'raw' ? (portion * cooked) / raw : (portion * raw) / cooked) : null);
/** What cooking did to the weight: «Ужарилось на 29%», «Стало тяжелее в 2,5 раза» (rice); null while a weight is missing. */
export const cookedNote = (raw: number, cooked: number) => {
  if (!(raw > 0 && cooked > 0)) return null;
  const k = cooked / raw;
  if (Math.abs(k - 1) < 0.005) return 'Вес не изменился';
  return k < 1 ? `Ужарилось на ${fmt1((1 - k) * 100)}%` : k < 1.5 ? `Стало тяжелее на ${fmt1((k - 1) * 100)}%` : `Стало тяжелее в ${fmtG(k)} раза`;
};

// ---------- week ----------
export interface DayInfo {
  date: Day; isTraining: boolean; isPlan: boolean; isToday: boolean;
  norm: Macros; noNorm: boolean; eaten: Macros | null; kcal: number | null; meals: Record<Meal, Macros> | null; mealKcal: Record<Meal, number> | null;
  /** The day's program workout (or one started from the plan); `free` = the day's workouts outside the program. */
  workout: Workout | null; planned: { week: number; weekday: number; rows: PlanRow[] } | null; free: Workout[];
}

/** A program day (week + weekday) already trained, possibly on another date (e.g. Friday's session done on Saturday). */
export const slotDone = (program: Program | undefined, week: number, weekday: number, workouts: Workout[]) =>
  !!program && workouts.some((w) => !w.free && w.programId === program.id && w.week === week && w.weekday === weekday);

/**
 * Which program day each day (Mon..Sun) of a program week hosts, as shown: the week's training days stay training days
 * whatever order the sessions are done in. A day keeps its scheduled session; a day whose session was already done
 * elsewhere gets the next session still open (Wednesday's done on Monday → Wednesday hosts Monday's). A day with a
 * workout of the program hosts that workout's day. null = rest / nothing left.
 */
export function weekAssignment(p: Program, week: number, all: Workout[]): (number | null)[] {
  const workouts = all.filter((w) => !w.free); // a workout outside the program never takes a program day
  const sched = weekSchedule(p, week);
  const ws = workouts.filter((w) => w.programId === p.id && w.week === week);
  const done = new Set(ws.map((w) => w.weekday));
  const dateOf = (d: number) => addDays(p.startDate, (week - 1) * 7 + d);
  const out: (number | null)[] = [null, null, null, null, null, null, null];
  const free: number[] = [];
  sched.forEach((wd, d) => {
    const here = workouts.find((w) => w.date === dateOf(d));
    if (here) out[d] = here.programId === p.id && here.week === week ? here.weekday : null;
    else if (wd === null) return;
    else if (!done.has(wd)) out[d] = wd;
    else free.push(d);
  });
  const open = sched.filter((wd): wd is number => wd !== null && !done.has(wd) && !out.includes(wd)).sort((a, b) => a - b);
  for (const d of free) out[d] = open.shift() ?? null;
  return out;
}

/** Session planned for a date: see weekAssignment (a date with a workout of the program shows that workout's day). */
export function plannedOpen(program: Program | undefined, date: Day, workouts: Workout[]) {
  const pl = plannedFor(program, date);
  if (!pl) return null;
  const wd = weekAssignment(program!, pl.week, workouts)[weekdayIdx(date)];
  if (wd === null) return null;
  const rows = planRows(program!, pl.week, wd);
  return rows.length ? { week: pl.week, weekday: wd, rows } : null;
}

/**
 * «Перенести»: the week's order after the session shown on day `a` goes to day `b` (b's session, if any, goes to a).
 * Built from what the week shows now, so done sessions stay on their days and moved ones keep their places.
 */
export function moveSession(p: Program, week: number, workouts: Workout[], a: number, b: number): (number | null)[] {
  const dateOf = (d: number) => addDays(p.startDate, (week - 1) * 7 + d);
  const shown = weekAssignment(p, week, workouts).map((wd, d) => {
    const w = workouts.find((x) => !x.free && x.date === dateOf(d));
    return w && w.programId === p.id && w.week === week ? w.weekday : wd;
  });
  [shown[a], shown[b]] = [shown[b], shown[a]];
  return shown;
}

export function buildDays(days: Day[], me: Me, program: Program | undefined, workouts: Workout[], entries: Entry[]): DayInfo[] {
  const t = today();
  const totals = dayTotals(entries);
  const noNorm = !hasNorm(me);
  return days.map((date) => {
    const workout = workouts.find((w) => !w.free && w.date === date) ?? null;
    const free = workouts.filter((w) => w.free && w.date === date).sort((a, b) => a.startedAt - b.startedAt);
    const planned = plannedOpen(program, date, workouts);
    // A day with any workout (program or not) is a training day for the food norm and the week's marks.
    const isTraining = !!workout || !!planned || free.length > 0;
    const tot = totals.get(date);
    const isPlan = date > t;
    return {
      date, isTraining, isPlan, isToday: date === t,
      norm: normFor(me, date, isTraining ? 'training' : 'rest'), noNorm,
      eaten: isPlan ? null : tot?.macros ?? [0, 0, 0],
      kcal: isPlan ? null : Math.round(tot?.kcal ?? 0),
      meals: tot?.meals ?? null, mealKcal: tot?.mealKcal ?? null,
      workout, planned, free,
    };
  });
}

export const weekRange = (start: Day) => {
  const a = fromDay(start), b = fromDay(addDays(start, 6));
  const G = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  if (a.getMonth() === b.getMonth()) return `${a.getDate()}–${b.getDate()} ${G[a.getMonth()]}`;
  return `${a.getDate()} ${G[a.getMonth()].slice(0, 3)} – ${b.getDate()} ${G[b.getMonth()].slice(0, 3)}`;
};
export { weekStart };
