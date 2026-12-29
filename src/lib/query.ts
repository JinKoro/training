import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { api } from './api';

/** Minimal cached GET hook: stale-while-revalidate, global invalidation by path prefix. */
type Entry = { data?: unknown; error?: unknown; promise?: Promise<void>; at: number; gen: number };
const cache = new Map<string, Entry>();
/** How many hooks on the screen show each path. */
const mounted = new Map<string, number>();
const listeners = new Set<() => void>();
let version = 0;
const emit = () => { version += 1; listeners.forEach((l) => l()); };
const subscribe = (l: () => void) => { listeners.add(l); return () => listeners.delete(l); };

/**
 * `force`: start a new request even if one is in flight. After a write the in-flight GET may have been sent
 * before the write landed, so reusing it would keep the old data; its late answer is dropped instead.
 * A superseded request's promise resolves when the newest one does.
 */
function load(path: string, force = false): Promise<void> {
  const prev = cache.get(path);
  if (prev?.promise && !force) return prev.promise;
  const entry: Entry = prev ?? { at: 0, gen: 0 };
  const gen = ++entry.gen;
  const current = () => cache.get(path) === entry && entry.gen === gen;
  const p: Promise<void> = api('GET', path)
    .then((d) => { if (current()) { entry.data = d; entry.error = undefined; entry.at = Date.now(); } })
    .catch((e) => { if (current()) entry.error = e; })
    .then(() => {
      if (!current()) return cache.get(path) === entry ? entry.promise : undefined;
      entry.promise = undefined;
      emit();
    });
  entry.promise = p;
  cache.set(path, entry);
  return p;
}

/** `keep`: while a new path loads, return the last data this hook had (search as you type: no blank list per letter). */
export function useQuery<T>(path: string | null, opts?: { keep?: boolean }): { data: T | undefined; error: unknown; loading: boolean; reload: () => Promise<void> } {
  useSyncExternalStore(subscribe, () => version);
  const entry = path ? cache.get(path) : undefined;
  const last = useRef<unknown>(undefined);
  if (entry?.data !== undefined) last.current = entry.data;
  const data = entry?.data ?? (opts?.keep && path && !entry?.error ? last.current : undefined);
  useEffect(() => {
    if (!path) return;
    mounted.set(path, (mounted.get(path) ?? 0) + 1);
    const e = cache.get(path);
    if (!e || (!e.promise && Date.now() - e.at > 15_000)) void load(path);
    return () => { const n = (mounted.get(path) ?? 1) - 1; if (n > 0) mounted.set(path, n); else mounted.delete(path); };
  }, [path]);
  // «Повторить»: the error gives way to the loading look at once, so the tap is seen to work.
  const reload = useCallback(() => {
    if (!path) return Promise.resolve();
    const e = cache.get(path);
    const p = load(path);
    if (e?.error) { e.error = undefined; emit(); }
    return p;
  }, [path]);
  // No connection while refreshing something already shown: keep showing it, not an error page over it.
  const st = (entry?.error as { status?: number } | undefined)?.status;
  const error = entry?.data !== undefined && (st === 0 || (st ?? 0) >= 500) ? undefined : entry?.error;
  return {
    data: data as T | undefined,
    error,
    loading: !!path && !data && !error,
    reload,
  };
}

/** Put data the app already has (e.g. a POST's answer) into the cache as fresh, so the next screen shows it at once. */
export function seed(path: string, data: unknown) {
  const e: Entry = cache.get(path) ?? { at: 0, gen: 0 };
  e.gen += 1; e.data = data; e.error = undefined; e.at = Date.now(); e.promise = undefined;
  cache.set(path, e);
  emit();
}

/** Drop exact cache entries (a deleted item), so a following invalidate doesn't refetch it into a 404. */
export function forget(...paths: string[]) { for (const p of paths) cache.delete(p); }

/** Refetch every cached path starting with one of the prefixes; resolves once the fresh data is in the cache. */
export function invalidate(...prefixes: string[]): Promise<void> {
  const loads: Promise<void>[] = [];
  for (const key of cache.keys()) {
    if (prefixes.some((p) => key.startsWith(p))) {
      // Searches typed earlier are dropped, not refetched: there is one per typed letter, and dozens of them at once
      // held up the request the user was waiting for.
      if (key.startsWith('/products?q=') && !mounted.has(key)) { cache.delete(key); continue; }
      cache.get(key)!.at = 0;
      loads.push(load(key, true));
    }
  }
  return Promise.all(loads).then(() => {});
}

/** Back online or back in the app: load again what is on the screen and failed to load or refresh. */
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const again = () => {
    if (document.hidden) return;
    for (const key of mounted.keys()) { const e = cache.get(key); if (e && !e.promise && (e.error || e.at === 0)) void load(key); }
  };
  window.addEventListener('online', again);
  document.addEventListener('visibilitychange', again);
}

const onClear = new Set<() => void>();
/** Runs when the account changes: what a screen remembers in memory goes with the cache. */
export const whenCleared = (f: () => void) => { onClear.add(f); };
export function clearCache() { cache.clear(); onClear.forEach((f) => f()); emit(); }

/** Local mutable state that resets when `seed` identity changes. */
export function useDraft<T>(seed: T | undefined, deps: unknown[]): [T | undefined, (v: T | ((p: T) => T)) => void] {
  const [draft, setDraft] = useState<T | undefined>(seed);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setDraft(seed); }, deps);
  const set = useCallback((v: T | ((p: T) => T)) => setDraft((p) => (typeof v === 'function' ? (v as (p: T) => T)(p as T) : v)), []);
  return [draft, set];
}
