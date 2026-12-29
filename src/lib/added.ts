import { useEffect, useState } from 'react';
import { api } from './api';
import { entryKcal } from './calc';
import { invalidate, whenCleared } from './query';
import type { Entry, FoodItem } from './types';

/**
 * What was added from the add panel, per day + meal and food: the row keeps a green check, a tap on it takes the food out
 * again. In memory only, for as long as the app is open. A product is one diary entry, a dish one per product in it.
 */
export type Own = { protein: number; fat: number; carbs: number; kcal: number };
export interface Mark {
  /** Entry ids, once the server has answered. */
  ids: Promise<number[]>;
  got?: number[];
  grams: number; kcal: number;
  /** Own kcal and macros this entry was added with. */
  own?: Own;
  path: string; body: Record<string, unknown>;
}
const marks = new Map<string, Map<string, Mark>>();
const subs = new Set<() => void>();
const notify = () => subs.forEach((f) => f());
whenCleared(() => { marks.clear(); notify(); });

export const mealKey = (date: string, meal: string) => `${date}/${meal}`;
export const foodKey = (it: Pick<FoodItem, 'type' | 'id'>) => `${it.type}${it.id}`;
export const markOf = (panel: string, food: string) => marks.get(panel)?.get(food);
export const markCount = (panel: string) => marks.get(panel)?.size ?? 0;
export function useMarks() {
  const [, tick] = useState(0);
  useEffect(() => { const f = () => tick((x) => x + 1); subs.add(f); return () => { subs.delete(f); }; }, []);
}

function put(panel: string, food: string, m: Mark | undefined) {
  const of = marks.get(panel) ?? new Map<string, Mark>();
  if (m) of.set(food, m); else of.delete(food);
  marks.set(panel, of);
  notify();
}
const refresh = (dish: boolean) => invalidate('/diary', '/food/recent', ...(dish ? ['/dishes'] : []));

type Added = Pick<Mark, 'grams' | 'kcal' | 'own' | 'path' | 'body'>;
/** Shows the check at once and sends the food in the background; if that fails the check goes back to what it was. */
export function addFood(panel: string, food: string, a: Added, onError: (e: unknown) => void) {
  const before = markOf(panel, food);
  const ids = (async () => {
    // a dish added again takes the place of its earlier products
    const replaceIds = before && a.path === '/diary/dish' ? await before.ids : undefined;
    const r = await api<{ entry?: Entry; entries?: Entry[] }>('POST', a.path, replaceIds?.length ? { ...a.body, replaceIds } : a.body);
    return (r.entries ?? [r.entry!]).map((e) => e.id);
  })();
  const m: Mark = { ...a, ids };
  put(panel, food, m);
  ids.then((v) => { m.got = v; void refresh(food.startsWith('dish')); }).catch((e) => { if (markOf(panel, food) === m) put(panel, food, before); onError(e); });
}

/** Another weight (or own values) for a product that is already added. */
export function changeFood(panel: string, food: string, a: Added, patch: Record<string, unknown>, onError: (e: unknown) => void) {
  const before = markOf(panel, food)!;
  const m: Mark = { ...a, ids: before.ids, got: before.got };
  put(panel, food, m);
  before.ids.then(async (ids) => { m.got = ids; await api('PATCH', `/diary/${ids[0]}`, patch); void refresh(false); })
    .catch((e) => { if (markOf(panel, food) === m) put(panel, food, before); onError(e); });
}

/** Takes the food out; returns a function that puts it back. */
export function removeFood(panel: string, food: string, onError: (e: unknown) => void): () => void {
  const m = markOf(panel, food);
  if (!m) return () => {};
  put(panel, food, undefined);
  const gone = m.ids.then((ids) => api('DELETE', `/diary?ids=${ids.join(',')}`)).then(() => { void refresh(false); });
  gone.catch((e) => { if (!markOf(panel, food)) put(panel, food, m); onError(e); });
  return () => { gone.then(() => { if (!markOf(panel, food)) addFood(panel, food, { grams: m.grams, kcal: m.kcal, own: m.own, path: m.path, body: m.body }, onError); }).catch(() => {}); };
}

/** An entry was deleted or changed on the day screen: its check follows. */
export function entryGone(id: number) {
  for (const [panel, of] of marks) {
    for (const [food, m] of of) {
      if (!m.got?.includes(id)) continue;
      const left = m.got.filter((x) => x !== id);
      put(panel, food, left.length ? { ...m, got: left, ids: Promise.resolve(left) } : undefined);
    }
  }
}
export function entryChanged(e: Entry) {
  for (const [panel, of] of marks) {
    for (const [food, m] of of) {
      if (!m.got?.includes(e.id) || food.startsWith('dish')) continue;
      const own = e.custom ? { protein: e.protein, fat: e.fat, carbs: e.carbs, kcal: e.kcal ?? e.protein * 4 + e.fat * 9 + e.carbs * 4 } : undefined;
      const { custom: _old, ...body } = m.body;
      put(panel, food, { ...m, grams: e.grams, kcal: entryKcal(e), own, body: { ...body, grams: e.grams, portions: e.portions, ...(own ? { custom: own } : {}) } });
    }
  }
}
/** The whole meal was replaced by a copy of another one. */
export function mealGone(date: string, meal: string) { if (marks.delete(mealKey(date, meal))) notify(); }
