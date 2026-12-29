import { useEffect, useState } from 'react';
import { api } from './api';
import { invalidate, whenCleared } from './query';
import type { FoodItem } from './types';

/**
 * What is picked in the add panel, per day + meal and food. Nothing is in the diary until the green button at the top is
 * pressed: then everything goes there at once. In memory only; left without the button, the picks wait for the next visit.
 */
export type Own = { protein: number; fat: number; carbs: number; kcal: number };
export interface Pick1 {
  grams: number; kcal: number;
  /** One item of POST /diary/batch. */
  item: ProductPick | DishPick;
}
interface ProductPick { type: 'product'; itemId: number; grams: number; portions: number | null; custom?: Own }
interface DishPick { type: 'dish'; dishId: number; portion: number | null; ingredients?: { productId: number; grams: number }[]; cookedWeight?: number | null }

const picks = new Map<string, Map<string, Pick1>>();
const subs = new Set<() => void>();
const notify = () => subs.forEach((f) => f());
whenCleared(() => { picks.clear(); notify(); });

export const mealKey = (date: string, meal: string) => `${date}/${meal}`;
export const foodKey = (it: Pick<FoodItem, 'type' | 'id'>) => `${it.type}${it.id}`;
export const pickOf = (panel: string, food: string) => picks.get(panel)?.get(food);
export const pickCount = (panel: string) => picks.get(panel)?.size ?? 0;
export function usePicks() {
  const [, tick] = useState(0);
  useEffect(() => { const f = () => tick((x) => x + 1); subs.add(f); return () => { subs.delete(f); }; }, []);
}
export function setPick(panel: string, food: string, p: Pick1 | undefined) {
  const of = picks.get(panel) ?? new Map<string, Pick1>();
  if (p) of.set(food, p); else of.delete(food);
  picks.set(panel, of);
  notify();
}

/** Puts everything picked for the meal into the diary: all of it or, when it fails, nothing (the picks stay). */
export async function savePicks(date: string, meal: string) {
  const panel = mealKey(date, meal);
  const sent = [...(picks.get(panel) ?? [])];
  if (!sent.length) return;
  await api('POST', '/diary/batch', { date, meal, items: sent.map(([, p]) => p.item) });
  for (const [food, p] of sent) if (pickOf(panel, food) === p) setPick(panel, food, undefined);
  void invalidate('/diary', '/food/recent', ...(sent.some(([, p]) => p.item.type === 'dish') ? ['/dishes'] : []));
}
