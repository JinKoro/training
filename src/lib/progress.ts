import { addDays, diffDays, weekStart, type Day } from './dates';
import type { Exercise, Workout } from './types';

/**
 * Progress from the sets already logged: estimated one-rep max (Epley), records, lifted volume, sets per muscle.
 * Only finished workouts and done sets count; nothing is stored, everything is worked out from the workouts.
 */

/** How an exercise is measured: kg (weight × reps), reps (no weight: pull-ups, push-ups), time (seconds). */
export type Metric = 'kg' | 'reps' | 'time';

/** Epley gets unreliable past 10 reps: such sets don't move the estimate. */
export const E1RM_MAX_REPS = 10;
const half = (n: number) => Math.round(n * 2) / 2;
/** Estimated one-rep max of a set, to 0,5 kg; null for a set it can't be told from (no weight, over 10 reps). */
export function e1rm(weight: number | null, reps: number | null): number | null {
  if (!weight || weight <= 0 || !reps || reps <= 0 || reps > E1RM_MAX_REPS) return null;
  return half(reps === 1 ? weight : weight * (1 + reps / 30));
}

/** The weight for `pct` of a max, rounded to a 2,5 kg plate step. */
export const pctOf = (max: number, pct: number) => Math.round((max * pct) / 100 / 2.5) * 2.5;
/** «% от максимума» table: share, reps that usually fit it. */
export const PCT_TABLE: [number, string][] = [[95, '2'], [90, '3–4'], [85, '5–6'], [80, '8'], [75, '10'], [70, '12']];

export interface DoneSet { weight: number | null; reps: number }
/** One exercise in one finished workout. */
export interface Session {
  workoutId: number; date: Day; startedAt: number; key: string; exerciseId: number | null; name: string; metric: Metric;
  sets: DoneSet[];
  /** best estimated max (kg), and the set it came from */
  e1rm: number | null; e1rmSet: DoneSet | null;
  /** heaviest set (most reps at that weight) */
  top: DoneSet | null;
  /** most reps (seconds for time) in one set; at the heaviest weight among equals */
  most: DoneSet | null;
  /** kg lifted: Σ weight × reps */
  volume: number;
}

export const exKey = (e: { exerciseId: number | null; name: string }) => (e.exerciseId != null ? `id:${e.exerciseId}` : `n:${e.name.trim().toLowerCase()}`);
const isDone = (s: { completedAt: number | null; reps: number | null }) => s.completedAt !== null && s.reps !== null && s.reps > 0;
const earlier = (a: { date: Day; startedAt: number }, b: { date: Day; startedAt: number }) => a.date < b.date || (a.date === b.date && a.startedAt < b.startedAt);

/** Every exercise of every finished workout that has a done set, oldest first. */
export function sessions(workouts: Workout[]): Session[] {
  const out: Session[] = [];
  for (const w of workouts) {
    if (w.status !== 'finished') continue;
    for (const e of w.exercises) {
      const sets = e.sets.filter(isDone).map((s) => ({ weight: s.weight != null && s.weight > 0 ? s.weight : null, reps: s.reps! }));
      if (!sets.length) continue;
      const metric: Metric = e.type === 'time' ? 'time' : sets.some((s) => s.weight) ? 'kg' : 'reps';
      let best: number | null = null, bestSet: DoneSet | null = null, top: DoneSet | null = null, most: DoneSet | null = null, volume = 0;
      for (const s of sets) {
        const m = metric === 'kg' ? e1rm(s.weight, s.reps) : null;
        if (m !== null && (best === null || m > best)) { best = m; bestSet = s; }
        if (s.weight && (!top || s.weight > top.weight! || (s.weight === top.weight && s.reps > top.reps))) top = s;
        if (!most || s.reps > most.reps || (s.reps === most.reps && (s.weight ?? 0) > (most.weight ?? 0))) most = s;
        if (metric !== 'time' && s.weight) volume += s.weight * s.reps;
      }
      out.push({ workoutId: w.id, date: w.date, startedAt: w.startedAt, key: exKey(e), exerciseId: e.exerciseId, name: e.name, metric, sets, e1rm: best, e1rmSet: bestSet, top, most, volume });
    }
  }
  return out.sort((a, b) => (earlier(a, b) ? -1 : earlier(b, a) ? 1 : 0));
}

/** The main number of a session for its metric: estimated max (kg), most reps, longest time. */
export const mainValue = (s: Session): number | null => (s.metric === 'kg' ? s.e1rm ?? s.top?.weight ?? null : s.most?.reps ?? null);

export type RecordKind = 'weight' | 'e1rm' | 'reps' | 'time';
export interface Record_ {
  key: string; exerciseId: number | null; name: string; metric: Metric; date: Day; workoutId: number;
  kind: RecordKind;
  /** the set that set it */
  set: DoneSet;
  /** main value now and before (estimated max, reps or seconds) */
  value: number | null; before: number | null;
}

/**
 * Records a session sets over the same exercise's earlier sessions (the first time is no record): heavier than ever,
 * a higher estimated max, more reps (no weight) or a longer time.
 */
export function sessionRecord(s: Session, prev: Session[]): Record_ | null {
  if (!prev.length) return null;
  const base = { key: s.key, exerciseId: s.exerciseId, name: s.name, metric: s.metric, date: s.date, workoutId: s.workoutId };
  if (s.metric === 'kg') {
    const prevTop = Math.max(0, ...prev.map((p) => p.top?.weight ?? 0));
    const prevMax = Math.max(0, ...prev.map((p) => p.e1rm ?? 0));
    const before = prevMax || null;
    if (s.top && s.top.weight! > prevTop) return { ...base, kind: 'weight', set: s.top, value: s.e1rm, before };
    if (s.e1rm !== null && s.e1rm > prevMax && s.e1rmSet) return { ...base, kind: 'e1rm', set: s.e1rmSet, value: s.e1rm, before };
    return null;
  }
  const prevMost = Math.max(0, ...prev.map((p) => p.most?.reps ?? 0));
  if (s.most && s.most.reps > prevMost) return { ...base, kind: s.metric === 'time' ? 'time' : 'reps', set: s.most, value: s.most.reps, before: prevMost || null };
  return null;
}

/** Every record ever set, oldest first. */
export function allRecords(list: Session[]): Record_[] {
  const seen = new Map<string, Session[]>();
  const out: Record_[] = [];
  for (const s of list) {
    const prev = seen.get(s.key) ?? [];
    const r = sessionRecord(s, prev);
    if (r) out.push(r);
    seen.set(s.key, [...prev, s]);
  }
  return out;
}

/** Records set in one workout, against everything done before it. */
export function workoutRecords(w: Workout, all: Workout[]): Record_[] {
  const before = sessions(all.filter((x) => x.id !== w.id && earlier(x, w)));
  return sessions([{ ...w, status: 'finished' }]).map((s) => sessionRecord(s, before.filter((p) => p.key === s.key))).filter((r): r is Record_ => !!r);
}

// ---------- periods ----------

export const PERIODS: { label: string; days: number; text: string }[] = [
  { label: '4 нед', days: 28, text: 'за 4 недели' },
  { label: '3 мес', days: 91, text: 'за 3 месяца' },
  { label: '6 мес', days: 182, text: 'за полгода' },
  { label: 'Год', days: 364, text: 'за год' },
];

/** The period ending today (`days` long, whole weeks from Monday), and the one of the same length before it. */
export function periodRange(days: number, on: Day): { from: Day; to: Day; prevFrom: Day; prevTo: Day; weeks: Day[] } {
  const n = Math.max(1, Math.round(days / 7));
  const from = addDays(weekStart(on), -(n - 1) * 7);
  return { from, to: on, prevFrom: addDays(from, -n * 7), prevTo: addDays(from, -1), weeks: Array.from({ length: n }, (_, i) => addDays(from, i * 7)) };
}

export const inRange = (d: Day, from: Day, to: Day) => d >= from && d <= to;

/** Kg lifted in each week starting at `weeks` (Mondays). */
export function weeklyVolume(list: Session[], weeks: Day[]): number[] {
  return weeks.map((start) => list.filter((s) => s.date >= start && diffDays(s.date, start) < 7).reduce((a, s) => a + s.volume, 0));
}

export const GROUP_RU: Record<string, string> = { legs: 'Ноги', back: 'Спина', chest: 'Грудь', shoulders: 'Плечи', arms: 'Руки', abs: 'Пресс' };
/** Done sets per week for each body part (by the exercise's group; cardio and warm-up left out), most first. */
export function setsPerGroup(list: Session[], exById: Map<number, Exercise>, weeks: number): { group: string; name: string; perWeek: number }[] {
  const n = new Map<string, number>();
  for (const s of list) {
    const g = s.exerciseId != null ? exById.get(s.exerciseId)?.group : null;
    if (!g || !GROUP_RU[g]) continue;
    n.set(g, (n.get(g) ?? 0) + s.sets.length);
  }
  return [...n].map(([group, v]) => ({ group, name: GROUP_RU[group], perWeek: Math.round((v / Math.max(1, weeks)) * 10) / 10 })).sort((a, b) => b.perWeek - a.perWeek);
}

/** Per exercise in a set of sessions: its main values in order (for a trend), most trained first. */
export function trends(list: Session[]): { key: string; exerciseId: number | null; name: string; metric: Metric; values: number[]; count: number }[] {
  const by = new Map<string, Session[]>();
  for (const s of list) by.set(s.key, [...(by.get(s.key) ?? []), s]);
  return [...by.values()].map((ss) => {
    const last = ss[ss.length - 1];
    return { key: last.key, exerciseId: last.exerciseId, name: last.name, metric: last.metric, values: ss.map(mainValue).filter((v): v is number => v !== null), count: ss.length };
  }).filter((t) => t.values.length).sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : 1));
}

// ---------- formatting ----------

export const kgText = (n: number) => `${String(Math.round(n * 10) / 10).replace('.', ',')} кг`;
export const secText = (n: number) => (n < 60 ? `${n} с` : `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`);
/** A main value with its unit: «93 кг», «12 повт.», «1:30». */
export const valueText = (m: Metric, v: number) => (m === 'kg' ? kgText(v) : m === 'time' ? secText(v) : `${v} повт.`);
/** A set: «80 кг × 5», «× 12», «1:30». */
export const setText = (m: Metric, s: DoneSet) => (m === 'time' ? secText(s.reps) : s.weight ? `${kgText(s.weight)} × ${s.reps}` : `× ${s.reps}`);
/** «38,2 т» or «850 кг». */
export const tonsText = (kg: number) => (kg >= 1000 ? `${String(Math.round(kg / 100) / 10).replace('.', ',')} т` : `${Math.round(kg)} кг`);
/** «+8,5 кг» / «−2 повт.» / «без изменений». */
export function deltaText(m: Metric, d: number): string {
  if (Math.abs(d) < 0.01) return 'без изменений';
  const v = valueText(m, Math.abs(Math.round(d * 10) / 10));
  return `${d > 0 ? '+' : '−'}${v}`;
}
export const RECORD_RU: Record<RecordKind, string> = { weight: 'лучший вес', e1rm: 'новый максимум', reps: 'больше повторов', time: 'дольше всего' };
