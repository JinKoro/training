import { useEffect, useState } from 'react';
import { api } from './api';
import { invalidate, whenCleared } from './query';
import type { Entry, FoodItem } from './types';

/**
 * What was added from the add panel, per day + meal and food: the row keeps a green check, a tap on it takes the food out
 * again. In memory only, for one visit to the panel: from the day screen it starts with nothing checked. A product is one diary entry, a dish one per product in it.
 */
export type Own = { protein: number; fat: number; carbs: number; kcal: number };
export interface Mark {
  /** Entry ids, once the server has answered. */
  ids: Promise<number[]>;
  grams: number; kcal: number;
  /** Own kcal and macros this entry was added with. */
  own?: Own;
  path: string; body: Record<string, unknown>;
}
const marks = new Map<string, Map<string, Mark>>();
const subs = new Set<() => void>();
const notify = () => subs.forEach((f) => f());
/** Grows with every reset: what answers later must not put a check back into a new visit. */
let visit = 0;
export function resetMarks() { visit++; marks.clear(); notify(); }
whenCleared(resetMarks);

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
export function addFood(panel: string, food: string, a: Added, onError: (e: unknown) => void, show = true): Mark {
  const before = markOf(panel, food);
  const ids = (async () => {
    // a dish added again takes the place of its earlier products
    const replaceIds = before && a.path === '/diary/dish' ? await before.ids : undefined;
    const r = await api<{ entry?: Entry; entries?: Entry[] }>('POST', a.path, replaceIds?.length ? { ...a.body, replaceIds } : a.body);
    return (r.entries ?? [r.entry!]).map((e) => e.id);
  })();
  const m: Mark = { ...a, ids };
  if (show) put(panel, food, m);
  ids.then(() => { void refresh(food.startsWith('dish')); }).catch((e) => { if (markOf(panel, food) === m) put(panel, food, before); onError(e); });
  return m;
}

/** Another weight (or own values) for a product that is already added. */
export function changeFood(panel: string, food: string, a: Added, patch: Record<string, unknown>, onError: (e: unknown) => void) {
  const before = markOf(panel, food)!;
  const m: Mark = { ...a, ids: before.ids };
  put(panel, food, m);
  before.ids.then(async (ids) => { await api('PATCH', `/diary/${ids[0]}`, patch); void refresh(false); })
    .catch((e) => { if (markOf(panel, food) === m) put(panel, food, before); onError(e); });
}

/** Takes the food out (also after the visit it was added in: a toast outlives it); returns a function that puts it back. */
export function removeFood(panel: string, food: string, onError: (e: unknown) => void, m = markOf(panel, food)): () => void {
  if (!m) return () => {};
  const v = visit;
  if (markOf(panel, food)) put(panel, food, undefined);
  const gone = m.ids.then((ids) => api('DELETE', `/diary?ids=${ids.join(',')}`)).then(() => { void refresh(false); });
  gone.catch((e) => { if (visit === v && !markOf(panel, food)) put(panel, food, m); onError(e); });
  return () => { gone.then(() => { if (!markOf(panel, food)) addFood(panel, food, { grams: m.grams, kcal: m.kcal, own: m.own, path: m.path, body: m.body }, onError, visit === v); }).catch(() => {}); };
}
