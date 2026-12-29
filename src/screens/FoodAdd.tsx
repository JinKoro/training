import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useApp } from '../app-context';
import { api, ApiError } from '../lib/api';
import { MEALS, MEAL_IN, MEAL_RU, fmt, fmtG, gramsIn, fmtKcal, isPer100, kcal, kcal100, kcalAt, kcalTenths, macroLine, macrosFit, sumKcal } from '../lib/calc';
import { addDays, dayMonth, diffDays, isDayStr, today } from '../lib/dates';
import { getCamera, parkCamera } from '../lib/camera';
import { invalidate, seed, useQuery, forget } from '../lib/query';
import { go, onBackClick, replace } from '../lib/router';
import type { Entry, FoodItem, Meal } from '../lib/types';
import { FOOD_CATS, SUB_INFO, guessSub } from '../lib/categories';
import { FoodArt, Icon } from '../art';
import { AmountInput, ErrorBox, MoreButton, Screen, Sheet, Skeleton, Spinner, TOAST_MS, errText, menuRow, toast } from '../ui';
import { SearchInput } from './ExercisePicker';
import { AmountSheet, SwipeToDelete, Tiles } from './Food';

const CAMERA_HTML = '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>';
const GALLERY_HTML = '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M21 16l-5-5-9 9"/>';
const asMeal = (m?: string): Meal => (MEALS.includes(m as Meal) ? (m as Meal) : 'breakfast');
const asDate = (d?: string) => (isDayStr(d) ? d : today());
const per100 = (it: FoodItem): [number, number, number] => [it.protein, it.fat, it.carbs];
const subtitle = (it: FoodItem) => {
  if (it.type === 'dish') return `своё блюдо · ${fmtKcal(kcal100(it), kcalTenths(it))} ккал на 100 г`;
  if (it.portionName === 'шт' && it.portionG) return `${fmtKcal(kcalAt(it, it.portionG), kcalTenths(it))} ккал за штуку`;
  return `${fmtKcal(kcal100(it), kcalTenths(it))} ккал · ${macroLine(per100(it))}`;
};
const n = (s: string) => Number(String(s).replace(',', '.').trim());
const MEAL_GEN: Record<Meal, string> = { breakfast: 'завтрака', lunch: 'обеда', dinner: 'ужина', snack: 'перекуса' };
const MEAL_ACC: Record<Meal, string> = { breakfast: 'завтрак', lunch: 'обед', dinner: 'ужин', snack: 'перекус' };
/** How well a name matches the search: 0 it starts with it, 1 every word of the query starts a word of it, 2 anywhere. */
const matchRank = (names: string[], needle: string) => {
  const ns = names.map((x) => x.toLowerCase().replace(/ё/g, 'е'));
  if (ns.some((x) => x.startsWith(needle))) return 0;
  const words = needle.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return ns.some((x) => { const ts = x.split(/[^\p{L}\p{N}]+/u); return words.every((w) => ts.some((t) => t.startsWith(w))); }) ? 1 : 2;
};
const MEAL_GEN_PL: Record<Meal, string> = { breakfast: 'завтраков', lunch: 'обедов', dinner: 'ужинов', snack: 'перекусов' };

/** Four on/off chips: which meals a food shows up for. At least one stays on. */
export function MealChips({ value, onChange }: { value: Meal[]; onChange: (v: Meal[]) => void }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6 }}>
      {MEALS.map((m) => {
        const on = value.includes(m);
        return (
          <button key={m} type="button" aria-pressed={on} onClick={() => { const next = on ? value.filter((x) => x !== m) : MEALS.filter((x) => x === m || value.includes(x)); if (next.length) onChange(next); }}
            style={{ height: 42, borderRadius: 12, fontWeight: 800, fontSize: 14, background: on ? 'var(--acc)' : 'transparent', color: on ? 'var(--onAcc)' : 'var(--ink)', border: on ? 0 : '1px solid var(--track)' }}>
            {MEAL_RU[m]}
          </button>
        );
      })}
    </div>
  );
}

const PLUS: React.CSSProperties = { width: 36, height: 36, borderRadius: 18, border: '2px solid var(--acc)', color: 'var(--acc)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: 18, flex: 'none' };

const CHECK_ICON = 'M5 12.5l4.5 4.5L19 7.5';

/**
 * A food row. Tapping it, or its "+", opens the weight/amount screen. Rows that pass onAdd (Recent, Yesterday)
 * add right away; their "+" turns into an animated check for as long as the toast is shown.
 */
function ItemRow({ it, href, sub, onAdd, rowKey, onOpen, onPick }: {
  it: FoodItem; href: string; sub?: string; onAdd?: () => Promise<boolean>; rowKey?: string; onOpen?: () => void;
  /** Instead of following `href` (picking a dish ingredient stays on the dish screen). */
  onPick?: () => void;
}) {
  useAddedStore();
  const done = !!rowKey && (checkedUntil.get(rowKey) ?? 0) > Date.now();
  const add = async () => { if (onAdd && !done) await onAdd(); };
  const ease = 'cubic-bezier(.34,1.3,.5,1)'; // soft overshoot
  const glyph = (child: React.ReactNode, on: boolean) => (
    <span aria-hidden="true" style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: on ? 1 : 0, transform: on ? 'scale(1) rotate(0deg)' : 'scale(.3) rotate(-120deg)', transition: `opacity .45s ease, transform .6s ${ease}` }}>
      {child}
    </span>
  );
  const main = (
    <>
      <FoodArt kind={it.icon} size={44} />
      <div className="grow" style={{ minWidth: 0 }}><b>{it.name}</b><div className="sub ell">{sub ?? subtitle(it)}</div></div>
    </>
  );
  const pick = () => { onOpen?.(); onPick!(); };
  return (
    <div className="row a-in" style={{ minHeight: 56, gap: 12 }}>
      {onPick
        ? <button onClick={pick} className="row grow" style={{ gap: 12, minWidth: 0, textAlign: 'left' }}>{main}</button>
        : <a href={href} onClick={() => { cameFromAdd = true; onOpen?.(); }} className="row grow" style={{ gap: 12, minWidth: 0 }}>{main}</a>}
      {onAdd ? (
        <button aria-label={done ? `${it.name} добавлен` : `Добавить ${it.name}`} onClick={() => void add()}
          style={{ ...PLUS, position: 'relative', background: done ? 'var(--good)' : 'transparent', borderColor: done ? 'var(--good)' : 'var(--acc)', color: done ? '#fff' : 'var(--acc)', transition: 'background .5s ease, border-color .5s ease, color .5s ease' }}>
          {glyph('+', !done)}{glyph(<Icon d={CHECK_ICON} size={18} />, done)}
        </button>
      ) : onPick ? <button onClick={pick} aria-label={`Выбрать вес: ${it.name}`} style={PLUS}>+</button>
        : <a href={href} onClick={() => { cameFromAdd = true; onOpen?.(); }} aria-label={`Выбрать вес: ${it.name}`} style={PLUS}>+</a>}
    </div>
  );
}

/**
 * What was added from the add panel, kept outside the list so a list reload does not reset it:
 * the count per day+meal (shown on the back button) and which rows show a checkmark right now.
 */
const addedCount = new Map<string, number>();
const checkedUntil = new Map<string, number>();
const subs = new Set<() => void>();
const notify = () => subs.forEach((f) => f());
function useAddedStore() {
  const [, tick] = useState(0);
  useEffect(() => { const f = () => tick((x) => x + 1); subs.add(f); return () => { subs.delete(f); }; }, []);
}
function markAdded(panelKey: string, rowKey?: string) {
  addedCount.set(panelKey, (addedCount.get(panelKey) ?? 0) + 1);
  if (rowKey) { checkedUntil.set(rowKey, Date.now() + TOAST_MS); window.setTimeout(notify, TOAST_MS + 20); }
  notify();
}
/** The food day calls this: a new visit to the add panel starts counting from zero, with an empty search. */
export function resetAdded() {
  addedCount.clear(); checkedUntil.clear();
  for (const [k, v] of panelState) panelState.set(k, { ...v, q: '' });
}

/** Set when the weight screen is opened from the add panel, so adding there goes back to the same list/search. */
let cameFromAdd = false;
/** Search text and tab of the add panel per day+meal, kept while visiting the weight screen. */
const panelState = new Map<string, { q: string; tab: Tab }>();

const WHEN = (date: string, d: string) => { const k = diffDays(d, date); return k === 0 ? 'сегодня' : k === 1 ? 'вчера' : k === 2 ? 'позавчера' : dayMonth(date); };
const gramsText = (it: FoodItem, g: number) => (it.portionName === 'шт' && it.portionG ? `${fmtG(g / it.portionG)} шт` : `${fmtG(g)} г`);
const entryItem = (e: Entry): FoodItem | null => (e.productId || e.dishId ? {
  type: e.dishId ? 'dish' : 'product', id: (e.dishId ?? e.productId)!, name: e.name, protein: e.protein, fat: e.fat, carbs: e.carbs, kcal: e.kcal,
  portionName: e.portionName, portionG: e.portionG, icon: e.icon,
} : null);

const SCAN_ICON = 'M4 7V5a1 1 0 0 1 1-1h2M17 4h2a1 1 0 0 1 1 1v2M20 17v2a1 1 0 0 1-1 1h-2M7 20H5a1 1 0 0 1-1-1v-2M8 8v8M11 8v8M14 8v8M17 8v8';
const PLUS_ICON = 'M12 5v14M5 12h14';
const SPARK_ICON = 'M12 3l1.9 4.9L19 10l-5.1 2.1L12 17l-1.9-4.9L5 10l5.1-2.1zM19 15.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z';
const CLOCK_ICON = 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2';
const X_ICON = 'M6 6l12 12M18 6L6 18';
/** Taps on the history list must not take focus from the search field (that would close the list). */
const keepFocus = (e: React.SyntheticEvent) => e.preventDefault();
type Tab = 'recent' | 'yesterday' | 'library' | 'dishes';
const LIB_MINE = 30; // «Библиотека» tab: the user's own products, newest first
const TABS: [Tab, string][] = [['recent', 'Недавние'], ['yesterday', 'Вчера'], ['library', 'Библиотека'], ['dishes', 'Блюда']];

/** The add panel picking a dish ingredient: products only, picked into the dish draft. */
interface IngPick { onPick: (it: FoodItem) => void; onAdd: (it: FoodItem, grams: number) => void }

/**
 * Search, scan, dish and the four lists for adding food to one meal. Shared by phone and desktop.
 * With `ing` it picks a dish ingredient: no «Блюда» tab, no dishes, no scan / new-product links (they would leave the dish).
 */
function AddPanel({ date: d, meal: m, ing }: { date: string; meal: Meal; ing?: IngPick }) {
  const { wide, me } = useApp();
  const key = ing ? `${d}/${m}/ing` : `${d}/${m}`;
  const [q, setQ] = useState(() => panelState.get(key)?.q ?? '');
  const [tab, setTab] = useState<Tab>(() => panelState.get(key)?.tab ?? 'recent');
  useEffect(() => { panelState.set(key, { q, tab }); }, [key, q, tab]);
  const searchRef = useRef<HTMLDivElement>(null);
  const s = q.trim();
  // Search history shows while the empty search field has focus; blur is delayed so a tap on a row still lands.
  const [focused, setFocused] = useState(false);
  const blurTimer = useRef(0);
  useEffect(() => () => clearTimeout(blurTimer.current), []);
  const history = useQuery<{ searches: string[] }>('/food/searches');
  const searches = history.data?.searches ?? [];
  const showHistory = !s && focused && searches.length > 0;
  const remember = () => { api('POST', '/food/searches', { q: s }).then(() => invalidate('/food/searches')).catch(() => {}); };
  const forget = (h?: string) => { api('DELETE', h ? `/food/searches?q=${encodeURIComponent(h)}` : '/food/searches').then(() => invalidate('/food/searches')).catch((e) => toast(errText(e))); };
  const y = addDays(d, -1);
  const recent = useQuery<{ items: FoodItem[] }>(`/food/recent?meal=${m}&date=${d}`);
  const yday = useQuery<{ entries: Entry[] }>(tab === 'yesterday' ? `/diary?from=${y}&to=${y}` : null);
  // Search from the first letter (the server ranks and caps the hits); the previous hits stay while the next ones load.
  // A short pause in typing sends it, not every letter: a queue of searches held up everything after them.
  const [asked, setAsked] = useState(s);
  useEffect(() => { if (!s) { setAsked(''); return; } const t = window.setTimeout(() => setAsked(s), 200); return () => clearTimeout(t); }, [s]);
  const hits = useQuery<{ products: FoodItem[] }>(s && asked ? `/products?q=${encodeURIComponent(asked)}` : null, { keep: true });
  const mine = useQuery<{ products: FoodItem[] }>(!s && tab === 'library' ? `/products?mine=1&limit=${LIB_MINE}` : null);
  const dishes = useQuery<{ dishes: FoodItem[] }>(ing ? null : '/dishes');
  const curTab: Tab = ing && tab === 'dishes' ? 'recent' : tab;
  const tabs = ing ? TABS.filter(([k]) => k !== 'dishes') : TABS;
  const itemHref = (it: FoodItem) => `#/food/${d}/item/${it.type}/${it.id}/${m}`;
  const rowKey = (it: FoodItem) => `${key}:${it.type}${it.id}`;
  const pickOf = (it: FoodItem) => (ing ? () => ing.onPick(it) : undefined);
  // Optimistic: the tick and toast show at once, the request goes in the background (an error still shows a toast).
  const quick = (it: FoodItem, g: number) => async (): Promise<boolean> => {
    if (ing) { ing.onAdd(it, g); return true; }
    toast(`${it.name} — ${MEAL_IN[m]}`);
    markAdded(key, rowKey(it));
    api('POST', '/diary', { date: d, meal: m, itemType: it.type, itemId: it.id, grams: g, portions: it.portionG && Math.abs(g / it.portionG - Math.round(g / it.portionG)) < 1e-6 && Math.round(g / it.portionG) > 0 ? Math.round(g / it.portionG) : null })
      .then(() => invalidate('/diary', '/food/recent'))
      .catch((e) => toast(errText(e)));
    return true;
  };
  const newProduct = `#/food/${d}/new-product/${m}/${encodeURIComponent(s ? `name:${s}` : '-')}`;

  // Not loaded: the reason and «Повторить», not a skeleton for ever.
  const wait = (x: { error: unknown; reload: () => Promise<void> }, k: number) => (x.error ? <ErrorBox error={x.error} retry={() => void x.reload()} /> : <Skeleton n={k} />);
  let body: React.ReactNode;
  if (s) {
    const low = s.toLowerCase().replace(/ё/g, 'е');
    // The user's own dishes and products that match go first, then products they have logged before, then the rest;
    // inside each the best match first, at the same match dishes, own products, the shared library, other people's.
    const kindOf = (it: FoodItem) => (it.type === 'dish' ? 0 : it.createdBy === me.user.id ? 1 : it.createdBy == null ? 2 : 3);
    const tierOf = (it: FoodItem, r: number) => (r > 1 ? 2 : kindOf(it) <= 1 ? 0 : it.used ? 1 : 2);
    const all = ing ? hits.data?.products
      : hits.data && (dishes.data || dishes.error) ? [...(dishes.data?.dishes ?? []).filter((x) => x.name.toLowerCase().replace(/ё/g, 'е').includes(low)), ...hits.data.products] : undefined;
    const found = all?.map((it, i) => { const r = matchRank([it.name, it.title ?? it.name], low); return { it, i, r, k: kindOf(it), t: tierOf(it, r) }; })
      .sort((a, b) => a.t - b.t || a.r - b.r || a.k - b.k || a.i - b.i).map((x) => x.it);
    body = !found ? wait(hits, 4) : (
      <div className="col" style={{ gap: 4 }}>
        {found.map((it) => <ItemRow key={`${it.type}${it.id}`} it={it} href={itemHref(it)} onPick={pickOf(it)} onOpen={remember} sub={`${subtitle(it)}${it.type !== 'product' ? '' : it.createdBy === me.user.id ? ' · мой продукт' : it.base === false ? ' · добавлен пользователем' : ''}`} />)}
        {!found.length ? <span className="muted" style={{ padding: '12px 0' }}>Ничего не нашлось</span> : null}
        {!ing ? <a className="btn ghost" href={newProduct} style={{ height: 48, borderRadius: 18, fontSize: 15, marginTop: 8 }}>+ Добавить продукт</a> : null}
      </div>
    );
  } else if (showHistory) {
    body = (
      <div className="col">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <span className="label">История поиска</span>
          <button className="link" onMouseDown={keepFocus} onClick={() => forget()} style={{ minHeight: 44, paddingLeft: 12 }}>Очистить</button>
        </div>
        {searches.map((h) => (
          <div key={h} className="row a-in" style={{ minHeight: 52, gap: 8, borderBottom: '1px solid var(--line)' }}>
            <button onMouseDown={keepFocus} onClick={() => setQ(h)} className="row grow" style={{ minHeight: 52, gap: 12, minWidth: 0, fontSize: 16, fontWeight: 700, textAlign: 'left' }}>
              <span className="muted" style={{ display: 'inline-flex', flex: 'none' }}><Icon d={CLOCK_ICON} size={20} /></span>
              <span className="grow ell">{h}</span>
            </button>
            <button onMouseDown={keepFocus} onClick={() => forget(h)} aria-label={`Убрать «${h}» из истории`} className="muted" style={{ width: 44, height: 44, flex: 'none', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}><Icon d={X_ICON} size={16} /></button>
          </div>
        ))}
      </div>
    );
  } else if (curTab === 'recent') {
    const items = recent.data?.items.filter((it) => !ing || it.type === 'product');
    body = !items ? wait(recent, 4) : items.length ? (
      <div className="col" style={{ gap: 4 }}>
        {items.map((it) => <ItemRow key={`${it.type}${it.id}`} it={it} href={itemHref(it)} onPick={pickOf(it)} sub={`${WHEN(it.lastDate!, d)} · ${gramsText(it, it.lastGrams!)} · ${fmt(kcalAt(it, it.lastGrams!))} ккал`} onAdd={quick(it, it.lastGrams!)} rowKey={rowKey(it)} />)}
      </div>
    ) : <div className="empty">За последние 3 дня {MEAL_GEN_PL[m]} не было</div>;
  } else if (curTab === 'yesterday') {
    const entries = yday.data?.entries.filter((e) => !ing || !e.dishId);
    body = !entries ? wait(yday, 4) : entries.length ? (
      <div className="col" style={{ gap: 14 }}>
        {MEALS.map((mm) => {
          const list = entries.filter((e) => e.meal === mm);
          if (!list.length) return null;
          return (
            <div key={mm} className="col">
              <div className="between" style={{ alignItems: 'baseline', borderBottom: '1px solid var(--line)', paddingBottom: 6 }}>
                <b style={{ fontSize: 16 }}>{MEAL_RU[mm]}</b><span className="muted" style={{ fontSize: 13, fontWeight: 700 }}>{fmt(sumKcal(list))} ккал</span>
              </div>
              {list.map((e) => {
                const it = entryItem(e);
                const sub = `${gramsText({ ...(it ?? { portionName: e.portionName, portionG: e.portionG }) } as FoodItem, e.grams)} · ${fmt(kcalAt(e, e.grams))} ккал`;
                return it ? <ItemRow key={e.id} it={it} href={itemHref(it)} onPick={pickOf(it)} sub={sub} onAdd={quick(it, e.grams)} rowKey={rowKey(it)} /> : null;
              })}
            </div>
          );
        })}
      </div>
    ) : <div className="empty">Вчера ничего не записано</div>;
  } else if (curTab === 'library') {
    const own = mine.data?.products.slice(0, LIB_MINE);
    const toSearch = () => { searchRef.current?.querySelector('input')?.focus(); searchRef.current?.scrollIntoView({ block: 'center' }); };
    body = !own ? wait(mine, 3) : (
      <div className="col" style={{ gap: 4 }}>
        {own.map((it) => <ItemRow key={it.id} it={it} href={itemHref(it)} onPick={pickOf(it)} />)}
        <div className="card col" style={{ marginTop: own.length ? 10 : 4, gap: 6, alignItems: 'flex-start' }}>
          <b style={{ fontWeight: 700 }}>{own.length ? 'Остальные продукты, в том числе добавленные другими, ищите через поиск.' : 'Здесь будут продукты, которые вы добавите сами. Остальные ищите через поиск.'}</b>
          <button className="btn sec" style={{ height: 48, borderRadius: 18, fontSize: 15, alignSelf: 'stretch' }} onClick={toSearch}>Найти в поиске</button>
        </div>
      </div>
    );
  } else {
    const list = dishes.data?.dishes.filter((x) => !x.meals || x.meals.includes(m));
    // Dishes tagged for other meals stay findable below, with the meals they are for.
    const other = dishes.data?.dishes.filter((x) => x.meals && !x.meals.includes(m)) ?? [];
    body = !list ? wait(dishes, 3) : (
      <div className="col" style={{ gap: 4 }}>
        <a className="btn ghost" href={`#/food/${d}/dish/${m}`} style={{ height: 48, borderRadius: 18, fontSize: 15, marginBottom: 6 }}>+ Новое блюдо</a>
        {list.map((it) => <ItemRow key={it.id} it={it} href={itemHref(it)} />)}
        {!list.length ? <span className="muted" style={{ padding: '12px 0' }}>Для {MEAL_GEN[m]} блюд пока нет</span> : null}
        {other.length ? <span className="label" style={{ marginTop: 14 }}>Для других приёмов пищи</span> : null}
        {other.map((it) => <ItemRow key={it.id} it={it} href={itemHref(it)} sub={`${MEALS.filter((x) => it.meals!.includes(x)).map((x) => MEAL_ACC[x]).join(', ')} · ${fmtKcal(kcal100(it), kcalTenths(it))} ккал на 100 г`} />)}
      </div>
    );
  }

  return (
    <div className="col" style={{ gap: 12 }}>
      <div ref={searchRef}><SearchInput id="food-search" value={q} onChange={setQ} placeholder={ing ? 'Поиск по всем продуктам' : 'Поиск по всем продуктам и блюдам'} onFocus={() => { clearTimeout(blurTimer.current); setFocused(true); }} onBlur={() => { clearTimeout(blurTimer.current); blurTimer.current = window.setTimeout(() => setFocused(false), 150); }} /></div>
      {!s && !showHistory ? (
        <>
          {/* Штрихкод left, new product right (desktop has the product form beside the list). Dishes live in the «Блюда» tab. */}
          {!ing ? <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            {([['Штрихкод', SCAN_ICON, `#/food/${d}/scan/${m}`, true], ...(wide ? [] : [['Продукт', PLUS_ICON, `#/food/${d}/new-product/${m}/-`, false]])] as [string, string, string, boolean][]).map(([l, ic, h, blue]) => (
              <a key={l} href={h} className="row a-in" style={{ height: 56, padding: '0 14px', gap: 10, borderRadius: 20, background: blue ? 'var(--hero)' : 'var(--card)', color: blue ? '#fff' : 'var(--ink)', border: blue ? 0 : '1px solid var(--cardBorder)' }}>
                <span style={{ width: 32, height: 32, borderRadius: 10, background: blue ? 'rgba(255,255,255,.18)' : 'var(--btn)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}><Icon d={ic} size={20} /></span>
                <b style={{ fontSize: 16 }}>{l}</b>
              </a>
            ))}
          </div> : null}
          <div role="tablist" className="row" style={{ gap: 16, borderBottom: '1px solid var(--line)', overflowX: 'auto' }}>
            {tabs.map(([k, l]) => (
              <button key={k} role="tab" aria-selected={curTab === k} onClick={() => setTab(k)} style={{ flex: 'none', padding: '10px 0', fontWeight: 800, color: curTab === k ? 'var(--ink)' : 'var(--muted)', borderBottom: `3px solid ${curTab === k ? 'var(--acc)' : 'transparent'}` }}>{l}</button>
            ))}
          </div>
        </>
      ) : null}
      {body}
    </div>
  );
}

/** "‹ Еда" until something is added; then a check with the count of added foods that returns to the day. */
function BackOrDone({ date, meal }: { date: string; meal: Meal }) {
  useAddedStore();
  const n = addedCount.get(`${date}/${meal}`) ?? 0;
  if (!n) return <a className="link" href={`#/food/${date}`}>‹ Еда</a>;
  return (
    <button key="done" className="check-pop" aria-label={`Готово, добавлено: ${n}`} onClick={() => { resetAdded(); go('food', date); }}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 6, height: 36, padding: '0 12px 0 8px', borderRadius: 18, background: 'var(--good)', color: '#fff', fontWeight: 800 }}>
      <Icon d={CHECK_ICON} size={18} /><span key={n} className="count-pop num">{n}</span>
    </button>
  );
}

export function AddFoodScreen({ date, meal }: { date?: string; meal?: string }) {
  const { wide } = useApp();
  const d = asDate(date), m = asMeal(meal);
  if (wide) return <DesktopAdd date={d} meal={m} />;
  return (
    <Screen className="modal">
      <div className="between"><BackOrDone date={d} meal={m} /><b>{MEAL_RU[m]}</b><span style={{ width: 44 }} /></div>
      <AddPanel date={d} meal={m} />
    </Screen>
  );
}

/** Desktop add page: the panel and a new-product form beside it. With `ing` it picks a dish ingredient (back goes to the dish). */
function DesktopAdd({ date, meal, ing, onBack }: { date: string; meal: Meal; ing?: IngPick; onBack?: () => void }) {
  return (
    <Screen>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'flex-start' }}>
        <section className="col" style={{ flex: '1 1 420px', minWidth: 0, maxWidth: 640, gap: 12 }}>
          <div>{ing ? <button className="link" onClick={onBack}>‹ Блюдо</button> : <a className="link" href={`#/food/${date}`}>‹ Дневник</a>}</div>
          <h1 className="display" style={{ fontSize: 28 }}>{ing ? 'Добавить в блюдо' : `Добавить ${MEAL_IN[meal]}`}</h1>
          <AddPanel date={date} meal={meal} ing={ing} />
        </section>
        <section className="card" style={{ flex: '1 1 320px', minWidth: 0, borderRadius: 22, padding: 18 }}>
          <h2 className="display" style={{ fontSize: 20, marginBottom: 12 }}>Новый продукт</h2>
          <ProductForm compact onSaved={() => toast('Продукт в библиотеке')} />
        </section>
      </div>
    </Screen>
  );
}

/** «Свои ккал и БЖУ»: four fields per 100 g, typed as text (comma or dot). */
export type OwnVals = { k: string; p: string; fat: string; c: string };
type Per100 = { protein: number; fat: number; carbs: number; kcal?: number | null };
export const ownOf = (x: Per100): OwnVals => ({ k: fmtG(kcal100(x)), p: fmtG(x.protein), fat: fmtG(x.fat), c: fmtG(x.carbs) });
/** Which own fields are wrong, and the numbers once all four are fine (macros 0–100 and ≤ 100 together, kcal 0–900). */
export function ownCheck(ov: OwnVals | null) {
  if (!ov) return { bad: null, ok: true, vals: null };
  const bad = {
    k: !isPer100(ov.k, 900), p: !isPer100(ov.p, 100), fat: !isPer100(ov.fat, 100),
    c: !isPer100(ov.c, 100) || !macrosFit(n(ov.p), n(ov.fat), n(ov.c)),
  };
  const ok = !Object.values(bad).some(Boolean);
  return { bad, ok, vals: ok ? { protein: n(ov.p), fat: n(ov.fat), carbs: n(ov.c), kcal: n(ov.k) } : null };
}
/**
 * The «Свои ккал и БЖУ» button, or (once opened) its four fields with «Как было». Used on the weight screen
 * (for the entry being added) and in the sheet of a logged entry. Opening fills the fields from `base`.
 */
export function OwnMacros({ value, onChange, base }: { value: OwnVals | null; onChange: (v: OwnVals | null) => void; base: Per100 }) {
  if (!value) return <button className="btn sec" style={{ height: 48, borderRadius: 18, fontSize: 15 }} onClick={() => onChange(ownOf(base))}>Свои ккал и БЖУ</button>;
  const { bad } = ownCheck(value);
  const box = (key: keyof OwnVals, label: string, color: string) => (
    <div className="field">
      <label htmlFor={`ov-${key}`} className="sub" style={{ fontSize: 13 }}><span>{label}</span></label>
      <input id={`ov-${key}`} inputMode="decimal" className="input" value={value[key]} aria-invalid={bad![key]}
        onChange={(e) => onChange({ ...value, [key]: e.target.value })}
        style={{ height: 48, borderRadius: 10, borderLeft: `4px solid ${color}`, fontWeight: 800 }} />
    </div>
  );
  return (
    <div className="col" style={{ gap: 8 }}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        {box('k', 'Калории', 'var(--acc)')}{box('p', 'Белки, г', 'var(--chart)')}{box('fat', 'Жиры, г', 'var(--warn)')}{box('c', 'Углеводы, г', 'var(--good)')}
      </div>
      <div className="between" style={{ gap: 10 }}><span className="muted" style={{ fontSize: 14, fontWeight: 700 }}>На 100 г, только для этой записи</span>
        <button className="btn sec small" style={{ height: 40, flex: 'none' }} onClick={() => onChange(null)}>Как было</button></div>
    </div>
  );
}

/** Picking a dish ingredient: the weight screen adds into the dish draft instead of the diary. */
interface IngMode { onAdd: (it: FoodItem, grams: number) => void; onBack: () => void }

export function ItemScreen({ date, type, id, meal, ing }: { date?: string; type: 'product' | 'dish'; id: number; meal?: string; ing?: IngMode }) {
  const d = asDate(date);
  // The flag is for this visit only: leaving with ‹ Назад must not send a later «Добавить» back in history.
  useEffect(() => () => { cameFromAdd = false; }, []);
  const q = useQuery<{ product?: FoodItem; dish?: FoodItem }>(type === 'dish' ? `/dishes/${id}` : `/products/${id}`);
  const m = asMeal(meal);
  // Starts empty: the weight is typed or picked from the chips below, never guessed.
  const [grams, setGrams] = useState('');
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  const [ov, setOv] = useState<OwnVals | null>(null);
  // A dish: weight of the current batch once cooked
  const [batch, setBatch] = useState<string | null>(null);
  const { me } = useApp();
  const it = q.data?.product ?? q.data?.dish;
  const parts = useQuery<{ ingredients: { grams: number }[] }>(type === 'dish' && !ing ? `/dishes/${id}/ingredients` : null);
  const rawW = parts.data ? parts.data.ingredients.reduce((a, x) => a + x.grams, 0) : null;
  const removeProduct = async () => {
    if (busy) return;
    setBusy(true);
    if (type === 'dish') {
      try { await api('DELETE', `/dishes/${id}`); forget(`/dishes/${id}`, `/dishes/${id}/ingredients`, `/food/last-grams?type=dish&id=${id}`); invalidate('/dishes', '/food/recent', '/diary'); toast('Блюдо удалено'); history.back(); }
      catch (e) { toast(errText(e)); setBusy(false); setMenu(false); }
      return;
    }
    try { await api('DELETE', `/products/${id}`); forget(`/products/${id}`, `/food/last-grams?type=product&id=${id}`); invalidate('/products', '/food/recent', '/diary'); toast('Продукт удалён'); history.back(); }
    catch (e) { toast(e instanceof ApiError && e.code === 'product_in_dish' ? 'Продукт есть в блюде, сначала уберите его оттуда' : errText(e)); setBusy(false); setMenu(false); }
  };
  useEffect(() => { if (it?.cookedWeight && batch === null) setBatch(String(Math.round(it.cookedWeight))); }, [it, batch]);
  if (q.error) return <Screen className="modal"><ErrorBox error={q.error} retry={q.reload} /></Screen>;
  if (!it) return <Screen className="modal"><Skeleton n={3} /></Screen>;
  const g = gramsIn(grams);
  const piece = it.portionName === 'шт' && it.portionG ? it.portionG : null;
  const step = piece ?? 50;
  // «Свои ккал и БЖУ»: per 100 g, only for this entry (a label in the library can be wrong); the product stays as it is.
  const { ok: ovOk, vals: ovVals } = ownCheck(ov);
  const isDish = it.type === 'dish';
  const batchOn = isDish && !ing && !!it.cookedWeight && batch !== null;
  const batchG = batchOn ? n(batch!) : 0;
  const batchBad = batchOn && !(batchG >= 1 && batchG <= 20000);
  const batchNew = batchOn && !batchBad && Math.abs(batchG - it.cookedWeight!) >= 0.5;
  const k = batchNew ? it.cookedWeight! / batchG : 1;
  const base: FoodItem = batchNew ? { ...it, protein: it.protein * k, fat: it.fat * k, carbs: it.carbs * k, kcal: it.kcal == null ? it.kcal : it.kcal * k, cookedWeight: batchG } : it;
  const eff: FoodItem = ovVals ? { ...base, ...ovVals } : base;
  const ovChanged = !!ov && ovOk && (eff.protein !== base.protein || eff.fat !== base.fat || eff.carbs !== base.carbs || kcal100(eff) !== kcal100(base));
  const m100 = per100(eff).map((x) => (x * g) / 100) as [number, number, number];
  // an admin may change or delete any product of the shared library, like their own
  // a dish is always the user's own: «⋯» changes or deletes it too
  const own = !ing && (it.type === 'dish' || (it.createdBy === me.user.id || me.user.role === 'admin'));
  const add = async () => {
    if (g < 1 || g > 5000 || busy || !ovOk || batchBad) return;
    if (ing) { ing.onAdd(it, g); return; }
    setBusy(true);
    // a new batch weight is saved first, so the entry counts with it
    const kept = batchNew
      ? api('PUT', `/dishes/${it.id}/cooked`, { cookedWeight: batchG }).then(() => { forget(`/dishes/${it.id}`); invalidate('/dishes'); })
      : Promise.resolve();
    // Optimistic: go back at once, the request finishes in the background (an error still shows a toast).
    kept.then(() => api('POST', '/diary', {
      date: d, meal: m, itemType: it.type, itemId: it.id, grams: g, portions: it.portionG && Math.abs(g / it.portionG - Math.round(g / it.portionG)) < 1e-6 && Math.round(g / it.portionG) > 0 ? Math.round(g / it.portionG) : null,
      ...(ovChanged ? { custom: { protein: eff.protein, fat: eff.fat, carbs: eff.carbs, kcal: eff.kcal } } : {}),
    }))
      .then(() => invalidate('/diary', '/food/recent'))
      .catch((e) => toast(errText(e)));
    toast(`${it.name} — ${MEAL_IN[m]}`);
    markAdded(`${d}/${m}`);
    // Back to where it was picked (search, recent, library...) rather than to the day.
    if (cameFromAdd) { cameFromAdd = false; history.back(); } else go('food', d, 'add', m);
  };
  const wholeG = batchOn && !batchBad ? batchG : it.cookedWeight;
  const whole = isDish && !ing && wholeG && wholeG <= 5000 ? Math.round(wholeG) : null;
  const chips: [string, number][] = [['100 г', 100], ['150 г', 150], ['200 г', 200], ...(it.portionG ? [['порция', it.portionG] as [string, number]] : []), ...(whole ? [['всё блюдо', whole] as [string, number]] : [])];
  return (
    <Screen className="modal fixed-cta">
      <Sheet open={menu} onClose={() => setMenu(false)} label={isDish ? 'Блюдо' : 'Продукт'}>
        {!confirmDel ? (
          <>
            <b style={{ fontSize: 18 }}>{isDish ? 'Блюдо' : 'Продукт'}</b>
            <div className="col" style={{ gap: 0 }}>
              <a href={isDish ? `#/food/${d}/dish/${m}/edit/${it.id}` : `#/food/${d}/product-edit/${it.id}`} style={menuRow}>Изменить</a>
              <button onClick={() => setConfirmDel(true)} style={{ ...menuRow, color: 'var(--warn)', borderBottom: 0 }}>{isDish ? 'Удалить блюдо' : 'Удалить продукт'}</button>
            </div>
          </>
        ) : (
          <>
            <b style={{ fontSize: 18 }}>Удалить «{it.name}»?</b>
            <div className="col" style={{ gap: 0 }}>
              <button disabled={busy} onClick={() => void removeProduct()} style={{ ...menuRow, color: 'var(--warn)' }}>Да, удалить</button>
              <button onClick={() => setMenu(false)} style={{ ...menuRow, borderBottom: 0 }}>Нет, оставить</button>
            </div>
          </>
        )}
      </Sheet>
      <div className="between">
        <button className="link" onClick={() => (ing ? ing.onBack() : history.back())}>‹ Назад</button>
        {/* only the user's own product can be changed or deleted; a shared one is fixed («Свои ккал и БЖУ» below is per entry) */}
        {own ? <MoreButton onClick={() => { setConfirmDel(false); setMenu(true); }} /> : null}
      </div>
      <div className="col" style={{ alignItems: 'center', gap: 8, textAlign: 'center' }}>
        <FoodArt kind={it.icon} size={150} />
        <h1 className="display" style={{ fontSize: 24 }}>{it.name}</h1>
        <span className="muted" style={{ fontSize: 14 }}>{it.type === 'dish' ? 'своё блюдо' : 'Общая библиотека'}</span>
      </div>
      {batchOn ? (
        <section className="card col" aria-label="Блюдо целиком" style={{ gap: 10, padding: '12px 14px 14px' }}>
          <div className="between"><span className="muted" style={{ fontWeight: 700 }}>Сырые продукты</span><b className="num">{rawW !== null ? `${fmt(rawW)} г` : '…'}</b></div>
          <label htmlFor="dish-batch" className="label">Сколько получилось готового, г</label>
          <input id="dish-batch" className="input" inputMode="decimal" value={batch!} onChange={(e) => setBatch(e.target.value)} aria-invalid={batchBad} aria-describedby="dish-batch-hint"
            style={{ height: 48, borderRadius: 12, fontWeight: 800, background: 'var(--bg)', borderColor: batchBad ? 'var(--warn)' : 'transparent' }} />
          <span id="dish-batch-hint" className="sub" style={{ lineHeight: 1.4 }}>
            {batchBad ? 'От 1 до 20 000 г'
              : batchNew ? `Было ${fmt(it.cookedWeight!)} г — запомним ${fmt(batchG)} г до следующей варки. Уже записанное не изменится.`
                : rawW !== null && Math.abs(batchG - rawW) < 0.5 ? 'Не взвешивали — считаем по сырому весу. Взвесьте всё готовое блюдо и впишите, остальное посчитаем сами.'
                  : 'Вес прошлой варки. Сварили заново — впишите новый.'}
          </span>
          {!batchBad ? <div className="between"><span className="muted" style={{ fontWeight: 700 }}>Всё блюдо</span><b className="num">{fmt(kcalAt(base, batchG))} ккал</b></div> : null}
        </section>
      ) : null}
      <div className="col" style={{ alignItems: 'center', gap: 8 }}>
        <span className="muted" style={{ fontWeight: 700 }}>{batchOn ? 'Ваша порция, г готового' : 'Сколько граммов'}</span>
        <div className="row" style={{ gap: 16 }}>
          <button aria-label="Меньше" onClick={() => setGrams(fmtG(Math.max(0, g - step)))} style={{ width: 52, height: 52, borderRadius: 26, background: 'var(--card)', fontSize: 22, fontWeight: 800 }}>−</button>
          <div style={{ minWidth: 140, display: 'flex', justifyContent: 'center' }}>
            {piece
              ? <AmountInput label="Штук" value={grams === '' ? '' : fmtG(g / piece)} onChange={(v) => setGrams(v === '' ? '' : fmtG(Math.round(gramsIn(v) * piece)))} unit="шт" size={46} placeholder="0" />
              : <AmountInput label="Граммы" value={grams} onChange={setGrams} unit="г" size={46} decimal placeholder="0" />}
          </div>
          <button aria-label="Больше" onClick={() => setGrams(fmtG(Math.min(5000, g + step)))} style={{ width: 52, height: 52, borderRadius: 26, background: 'var(--card)', fontSize: 22, fontWeight: 800 }}>+</button>
        </div>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap', justifyContent: 'center' }}>
          {chips.map(([l, v]) => <button key={l} className="chip" aria-pressed={g === v} onClick={() => setGrams(String(v))}>{l}</button>)}
        </div>
        {batchOn && !batchBad && g > 0 ? <span id="dish-share" className="sub">{fmt(g)} г из {fmt(batchG)} г — {Math.round((g / batchG) * 100)}% блюда</span> : null}
      </div>
      <Tiles m={m100} k={kcalAt(eff, g)} big tenths={kcalTenths(eff)} />
      {/* own values belong to a diary entry; an ingredient always takes the product's */}
      {it.type === 'product' && !ing ? <OwnMacros value={ov} onChange={setOv} base={it} /> : null}
      <div className="fixed-bottom"><button className="btn big" disabled={busy || g < 1 || g > 5000 || !ovOk || batchBad} onClick={add}>{ing ? 'Добавить в блюдо' : `Добавить ${MEAL_IN[m]}`}</button></div>
    </Screen>
  );
}

/** Two-level picker: category list, then that category's sub-categories as picture tiles. */
function CategoryPicker({ open, value, onClose, onPick }: { open: boolean; value: string | null; onClose: () => void; onPick: (id: string) => void }) {
  const [cat, setCat] = useState<string | null>(null);
  useEffect(() => { if (open) setCat(value && SUB_INFO[value].cat !== 'other' ? SUB_INFO[value].cat : null); }, [open, value]);
  const c = FOOD_CATS.find((x) => x.id === cat);
  return (
    <Sheet open={open} onClose={onClose} label="Категория">
      {!c ? (
        <>
          <b style={{ fontSize: 18 }}>Категория</b>
          <div className="list">
            {FOOD_CATS.map((x) => (
              <button key={x.id} type="button" onClick={() => (x.subs.length === 1 ? onPick(x.subs[0].id) : setCat(x.id))}>
                <FoodArt kind={x.subs[0].id} size={40} /><b className="grow">{x.name}</b><span className="muted">›</span>
              </button>
            ))}
          </div>
        </>
      ) : (
        <>
          <button type="button" className="link" style={{ alignSelf: 'flex-start' }} onClick={() => setCat(null)}>‹ Категории</button>
          <b style={{ fontSize: 18 }}>{c.name}</b>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
            {c.subs.map((s) => (
              <button key={s.id} type="button" onClick={() => onPick(s.id)} className="col" style={{ alignItems: 'center', gap: 6, padding: '10px 4px', borderRadius: 14, background: 'var(--bg)', border: `2px solid ${s.id === value ? 'var(--acc)' : 'transparent'}`, fontSize: 13, fontWeight: 700, textAlign: 'center', lineHeight: 1.2 }}>
                <FoodArt kind={s.id} size={56} />{s.name}
              </button>
            ))}
          </div>
        </>
      )}
    </Sheet>
  );
}


type ProductDraft = { barcode: string; brand: string; name: string; p: string; fat: string; c: string; k: string; pn: string; pg: string };
const EMPTY_DRAFT: ProductDraft = { barcode: '', brand: '', name: '', p: '', fat: '', c: '', k: '', pn: '', pg: '' };
/** The desktop form beside the add list: what the user typed survives leaving the page (e.g. to the barcode scanner). */
let deskDraft: ProductDraft | null = null;

function ProductForm({ barcode: initialBarcode, name: initialName, onSaved, compact, scan, edit }: {
  barcode?: string; name?: string; onSaved: (p: FoodItem) => void; compact?: boolean; scan?: boolean; edit?: FoodItem;
}) {
  const [f, setF] = useState<ProductDraft>(edit
    ? { barcode: edit.barcode ?? '', brand: edit.brand ?? '', name: edit.title ?? edit.name, p: fmtG(edit.protein), fat: fmtG(edit.fat), c: fmtG(edit.carbs), k: edit.kcal != null ? fmtG(edit.kcal) : '', pn: '', pg: '' }
    : compact && deskDraft ? deskDraft
      : { ...EMPTY_DRAFT, barcode: initialBarcode ?? '', name: initialName ?? '' });
  useEffect(() => { if (compact && !edit) deskDraft = f; }, [compact, edit, f]);
  // The scanner opens over the form, so what is typed stays; the scanned code only goes into «Штрихкод».
  const [scanning, setScanning] = useState(false);
  const [dup, setDup] = useState<FoodItem | null>(null);
  const [dupSame, setDupSame] = useState(false); // found by the photo (same product), not a typed duplicate barcode
  const [busy, setBusy] = useState(false);
  // Where the prefilled numbers came from, so the user knows to double-check them.
  const [source, setSource] = useState<string | null>(null);
  const [ocr, setOcr] = useState<number | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null); // a photo taken earlier: no capture → the phone offers its gallery
  const [photoOpen, setPhotoOpen] = useState(false); // camera or gallery
  const { me } = useApp();
  // Category follows the name until the user picks one by hand.
  const [picked, setPicked] = useState<string | null>(edit && SUB_INFO[edit.icon] ? edit.icon : null);
  // Nothing matched → «Другое» (once there is a name).
  const sub = picked ?? guessSub(f.name) ?? (f.name.trim() ? 'other' : null);
  const [catOpen, setCatOpen] = useState(false);
  const fill = (v: { name?: string | null; brand?: string | null; barcode?: string | null; protein: number | null; fat: number | null; carbs: number | null; kcal?: number | null }) => setF((x) => ({
    ...x,
    barcode: v.barcode && !x.barcode.trim() ? v.barcode : x.barcode,
    name: v.name && !x.name.trim() ? v.name : x.name,
    brand: v.brand && !x.brand.trim() ? v.brand : x.brand,
    p: v.protein !== null && !x.p.trim() ? String(v.protein).replace('.', ',') : x.p,
    fat: v.fat !== null && !x.fat.trim() ? String(v.fat).replace('.', ',') : x.fat,
    c: v.carbs !== null && !x.c.trim() ? String(v.carbs).replace('.', ',') : x.c,
    k: v.kcal != null && !x.k.trim() ? fmtG(v.kcal) : x.k,
  }));
  const onCode = async (code: string) => {
    setScanning(false);
    setF((x) => ({ ...x, barcode: code }));
    setDup(null); setDupSame(false);
    try {
      const found = (await api<{ product: FoodItem | null }>('GET', `/products?barcode=${encodeURIComponent(code)}`))?.product;
      if (!found || found.id === edit?.id) return;
      // Nothing typed yet → straight to the product, as from the add list; otherwise offer it and keep the form.
      if (!edit && [f.name, f.brand, f.p, f.fat, f.c, f.k].every((v) => !v.trim())) onSaved(found);
      else setDup(found);
    } catch { /* the check is a convenience; the code stays in the form */ }
  };
  const onPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setOcr(0); setSource(null);
    try {
      const { readLabel, LabelQuotaError } = await import('../lib/label');
      let r;
      try { r = await readLabel(file, setOcr); } catch (err) {
        if (err instanceof LabelQuotaError) { setSource('Распознавание по фото на сегодня закончилось, попробуйте после 3:00'); return; }
        throw err;
      }
      const got = [r.name, r.protein, r.fat, r.carbs, r.kcal].filter((v) => v != null).length;
      if (!got) { setSource('Не получилось прочитать фото. Сфотографируйте упаковку ближе и ровнее, без бликов'); return; }
      fill(r);
      if (r.category && SUB_INFO[r.category] && !picked) setPicked(r.category);
      setSource('Заполнено по фото — проверьте');
      // Already in the library? Same barcode, or exactly the same «brand · name» → offer the existing product.
      const code = f.barcode.trim() || r.barcode;
      const full = (b: string, n: string) => (b ? `${b} · ${n}` : n).trim().toLowerCase();
      const want = full((f.brand.trim() || r.brand || '').trim(), (f.name.trim() || r.name || '').trim());
      try {
        const found = code
          ? (await api<{ product: FoodItem | null }>('GET', `/products?barcode=${code}`))?.product
          : want ? (await api<{ products: FoodItem[] }>('GET', `/products?q=${encodeURIComponent(want)}`))?.products?.find((p) => p.name.trim().toLowerCase() === want) : null;
        if (found && found.id !== edit?.id) { setDup(found); setDupSame(true); }
      } catch { /* the duplicate check is a convenience; the filled form stays */ }
    } catch { setSource('Не получилось распознать фото'); } finally { setOcr(null); }
  };
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => { setF((x) => ({ ...x, [k]: e.target.value })); if (k === 'barcode') { setDup(null); setDupSame(false); } };
  // An empty nutrient is 0 (a label that prints only protein and fat).
  const okMacro = (s: string) => s.trim() === '' || isPer100(s, 100);
  const touched = (s: string) => s.trim() !== '';
  const errs = {
    name: f.name.trim().length < 2 || f.name.trim().length > 80,
    p: !okMacro(f.p), fat: !okMacro(f.fat), c: !okMacro(f.c) || !macrosFit(n(f.p), n(f.fat), n(f.c)),
    barcode: f.barcode.trim() !== '' && !/^(\d{8}|\d{12,14})$/.test(f.barcode.trim()),
    k: touched(f.k) && !isPer100(f.k, 900),
  };
  const valid = !Object.values(errs).some(Boolean);
  const auto = okMacro(f.p) && okMacro(f.fat) && okMacro(f.c) ? kcal([n(f.p), n(f.fat), n(f.c)]) : null;
  const save = async () => {
    if (!valid || busy) return;
    setBusy(true);
    try {
      const body = { name: f.name.trim(), brand: f.brand.trim() || null, barcode: f.barcode.trim() || null, protein: n(f.p), fat: n(f.fat), carbs: n(f.c), kcal: touched(f.k) ? n(f.k) : null, icon: sub ?? undefined };
      const { product } = edit
        ? await api<{ product: FoodItem }>('PUT', `/products/${edit.id}`, body)
        : await api<{ product: FoodItem }>('POST', '/products', body);
      invalidate('/products', '/food/recent', '/diary');
      seed(`/products/${product.id}`, { product }); // its weight screen opens at once, with nothing to load
      onSaved(product);
      if (compact) { setF(EMPTY_DRAFT); setPicked(null); }
    } catch (e) {
      if (e instanceof ApiError && e.code === 'barcode_taken') {
        const r = await api<{ product: FoodItem | null }>('GET', `/products?barcode=${f.barcode.trim()}`).catch(() => null);
        setDup(r?.product ?? null);
      } else toast(errText(e));
    } finally { setBusy(false); }
  };
  const box = (key: 'k' | 'p' | 'fat' | 'c', label: string, color: string, placeholder?: string) => (
    <div className="field">
      <label htmlFor={`pn-${key}`} className="sub" style={{ fontSize: 13 }}><span>{label}</span></label>
      <input id={`pn-${key}`} inputMode="decimal" className="input" value={f[key]} onChange={set(key)} aria-invalid={touched(f[key]) && errs[key]} placeholder={placeholder}
        style={{ height: compact ? 44 : 48, borderRadius: 10, borderLeft: `4px solid ${color}`, fontWeight: 800 }} />
    </div>
  );
  return (
    <div className="col" style={{ gap: 12 }}>
      {/* AI autofill from a photo of the package: everything the model can read (new products only). */}
      {!edit ? (
        <>
          <button type="button" className="btn" disabled={ocr !== null} onClick={() => setPhotoOpen(true)} aria-label="Заполнить по фото упаковки, AI"
            style={{ height: 56, borderRadius: 20, fontSize: 16, background: 'transparent', color: 'var(--acc)', border: '2px solid var(--acc)', gap: 10 }}>
            <Icon d={SPARK_ICON} size={20} />
            <span>{ocr === null ? 'Заполнить по фото' : ocr < 0 ? 'Читаю фото…' : ocr ? `Читаю… ${ocr}%` : 'Загружаю…'}</span>
            <span style={{ height: 20, padding: '0 7px', borderRadius: 6, background: 'var(--acc)', color: 'var(--onAcc)', fontSize: 11, fontWeight: 800, letterSpacing: '.04em', display: 'inline-flex', alignItems: 'center' }}>AI</span>
          </button>
          <input ref={fileRef} type="file" accept="image/*" capture="environment" onChange={onPhoto} style={{ display: 'none' }} />
          <input ref={galleryRef} type="file" accept="image/*" onChange={onPhoto} style={{ display: 'none' }} data-testid="label-gallery" />
          <Sheet open={photoOpen} onClose={() => setPhotoOpen(false)} label="Фото упаковки">
            <b className="display" style={{ fontSize: 22 }}>Фото упаковки</b>
            <span className="muted" style={{ fontSize: 14, marginTop: -6 }}>Прочитаем название, бренд, КБЖУ и штрихкод</span>
            <div className="col" style={{ gap: 8 }}>
              {([['Сфотографировать', 'Откроется камера', CAMERA_HTML, fileRef], ['Выбрать из галереи', 'Снимок, который уже есть', GALLERY_HTML, galleryRef]] as const).map(([l, sub, ic, ref]) => (
                <button key={l} type="button" className="row" onClick={() => { setPhotoOpen(false); ref.current?.click(); }}
                  style={{ height: 64, padding: '0 14px', gap: 14, borderRadius: 18, background: 'var(--bg)', textAlign: 'left' }}>
                  <span style={{ width: 40, height: 40, borderRadius: 12, background: 'var(--pick)', color: 'var(--acc)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}><Icon html={ic} size={22} /></span>
                  <span className="grow"><b style={{ display: 'block', fontSize: 16 }}>{l}</b><span className="sub">{sub}</span></span>
                </button>
              ))}
            </div>
          </Sheet>
          {source ? <span className="muted" style={{ fontSize: 14 }}>{source}</span> : null}
        </>
      ) : null}
      <div className="field">
        <label htmlFor="pn-code">Штрихкод</label>
        <div className="row" style={{ gap: 8 }}>
          <input id="pn-code" className="input" inputMode="numeric" value={f.barcode} onChange={set('barcode')} aria-invalid={errs.barcode} style={{ height: compact ? 44 : 50, borderRadius: 12 }} />
          {scan ? <button aria-label="Сканировать" onClick={() => setScanning(true)} style={{ width: 50, height: 50, borderRadius: 12, background: 'var(--hero)', color: '#fff', flex: 'none' }}>▥</button> : null}
        </div>
        {dup ? (
          <>
            <span className="err">{dupSame ? 'Такой продукт уже есть' : 'Такой штрихкод уже есть'}</span>
            <button className="item" onClick={() => onSaved(dup)}><FoodArt kind={dup.icon} size={40} /><b className="grow">{dup.name}</b><span style={{ color: 'var(--acc)' }}>›</span></button>
          </>
        ) : null}
      </div>
      {scanning ? createPortal(<ScanScreen onCode={(c) => void onCode(c)} onClose={() => setScanning(false)} />, document.body) : null}
      <div className="field">
        <label htmlFor="pn-name">Название</label>
        <input id="pn-name" className="input" value={f.name} onChange={set('name')} maxLength={80} style={{ height: compact ? 44 : 50, borderRadius: 12 }} />
      </div>
      <div className="field">
        <label htmlFor="pn-brand"><span>Бренд</span><span className="muted">необязательно</span></label>
        <input id="pn-brand" className="input" value={f.brand} onChange={set('brand')} maxLength={40} style={{ height: compact ? 44 : 50, borderRadius: 12 }} />
        {/* How the product will be called in the library and search. */}
        {f.name.trim() ? <span className="muted" style={{ fontSize: 14 }}>В библиотеке: <b style={{ color: 'var(--ink)' }}>{f.brand.trim() ? `${f.brand.trim()} · ${f.name.trim()}` : f.name.trim()}</b></span> : null}
      </div>
      <div className="field">
        <span style={{ fontWeight: 700 }}>Категория</span>
        <button type="button" className="input row" onClick={() => setCatOpen(true)} style={{ height: 60, borderRadius: 12, gap: 12, textAlign: 'left', padding: '0 12px' }}>
          {sub ? <FoodArt kind={sub} size={44} /> : <span style={{ width: 44, height: 44, borderRadius: '50%', border: '2px dashed var(--track)', flex: 'none' }} />}
          {sub ? <span className="grow" style={{ minWidth: 0 }}><b className="ell" style={{ display: 'block' }}>{SUB_INFO[sub].name}</b><span className="sub">{SUB_INFO[sub].catName}</span></span>
            : <b className="grow" style={{ color: 'var(--acc)' }}>Выбрать категорию</b>}
          <span className="muted" style={{ fontWeight: 800 }}>›</span>
        </button>
      </div>
      <CategoryPicker open={catOpen} value={sub} onClose={() => setCatOpen(false)} onPick={(id) => { setPicked(id); setCatOpen(false); }} />
      <span style={{ fontWeight: 700 }}>100 г</span>
      {source && edit ? <span className="muted" style={{ fontSize: 14 }}>{source}</span> : null}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        {box('k', 'Калории', 'var(--acc)', auto !== null ? String(auto) : undefined)}
        {box('p', 'Белки, г', 'var(--chart)')}
        {box('fat', 'Жиры, г', 'var(--warn)')}
        {box('c', 'Углеводы, г', 'var(--good)')}
      </div>
      {!edit ? <span className="muted" style={{ fontSize: 14 }}>{f.barcode.trim() || me.user.role === 'admin'
        ? 'Продукт попадёт в общую библиотеку и будет находиться через поиск.'
        : 'Без штрихкода продукт будет только вашим: другие его не увидят.'}</span> : null}
      <button className={compact ? 'btn small' : 'btn big'} disabled={!valid || busy} aria-busy={busy} onClick={save}>{busy ? <Spinner /> : edit ? 'Сохранить' : compact ? 'Сохранить в библиотеку' : 'Сохранить и выбрать вес'}</button>
    </div>
  );
}

/** Edit a product: the author edits everything; a shared product only gets its category changed. */
export function ProductEditScreen({ id }: { id: number }) {
  const { me } = useApp();
  const q = useQuery<{ product: FoodItem }>(`/products/${id}`);
  const [sub, setSub] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  if (q.error) return <Screen className="modal"><ErrorBox error={q.error} retry={q.reload} /></Screen>;
  if (!q.data) return <Screen className="modal"><Skeleton n={3} /></Screen>;
  const p = q.data.product;
  const done = () => { invalidate('/products', '/food/recent', '/diary'); history.back(); };
  const header = <div className="navbar"><button className="link" onClick={() => history.back()}>Отмена</button><b>Изменить продукт</b><span style={{ width: 60 }} /></div>;
  if (p.createdBy === me.user.id || me.user.role === 'admin') return <Screen className="modal">{header}<ProductForm edit={p} onSaved={done} /></Screen>;
  const cur = sub ?? (SUB_INFO[p.icon] ? p.icon : 'other');
  const save = async () => {
    if (!cur || busy) return;
    setBusy(true);
    try { await api('PUT', `/products/${id}`, { icon: cur }); done(); } catch (e) { toast(errText(e)); setBusy(false); }
  };
  return (
    <Screen className="modal">
      {header}
      <div className="row" style={{ gap: 12 }}><FoodArt kind={cur ?? p.icon} size={60} /><b className="grow" style={{ fontSize: 19 }}>{p.name}</b></div>
      <div className="field">
        <span style={{ fontWeight: 700 }}>Категория</span>
        <button type="button" className="input row" onClick={() => setOpen(true)} style={{ height: 60, borderRadius: 12, gap: 12, textAlign: 'left', padding: '0 12px' }}>
          {cur ? <FoodArt kind={cur} size={44} /> : <span style={{ width: 44, height: 44, borderRadius: '50%', border: '2px dashed var(--track)', flex: 'none' }} />}
          {cur ? <span className="grow" style={{ minWidth: 0 }}><b className="ell" style={{ display: 'block' }}>{SUB_INFO[cur].name}</b><span className="sub">{SUB_INFO[cur].catName}</span></span>
            : <b className="grow" style={{ color: 'var(--acc)' }}>Выбрать категорию</b>}
          <span className="muted" style={{ fontWeight: 800 }}>›</span>
        </button>
      </div>
      <CategoryPicker open={open} value={cur} onClose={() => setOpen(false)} onPick={(v) => { setSub(v); setOpen(false); }} />
      <button className="btn big" disabled={!cur || busy || cur === p.icon} onClick={save}>Сохранить</button>
    </Screen>
  );
}

export function ProductNewScreen({ date, meal, barcode }: { date?: string; meal?: string; barcode?: string }) {
  const d = asDate(date), m = asMeal(meal);
  return (
    <Screen className="modal">
      <div className="navbar"><a className="link" href={`#/food/${d}/add/${m}`} onClick={onBackClick}>Отмена</a><b>Новый продукт</b><span style={{ width: 60 }} /></div>
      <ProductForm barcode={barcode && /^\d+$/.test(barcode) ? barcode : undefined} name={barcode?.startsWith('name:') ? barcode.slice(5) : undefined} scan
        onSaved={(p) => go('food', d, 'item', 'product', p.id, m)} />
    </Screen>
  );
}

/** A dish ingredient: the product (or dish), raw grams, and optional own kcal/macros per 100 g for this dish only. */
type Own = { protein: number; fat: number; carbs: number; kcal: number };
interface Ing { product: FoodItem; grams: string; own?: Own }
/** cooked: the last batch's weight, kept on edit; «» = the raw weight. */
interface DishDraft { name: string; ings: Ing[]; meals: Meal[]; cooked: string }
type DishView = { at: 'form' } | { at: 'search' } | { at: 'item'; id: number };

/**
 * New dish from scratch (all meals by default), or from a meal of the day ("from-meal": its food, tagged for that meal).
 * The «+» of the ingredients opens the add-food search in ingredient mode, then its weight screen; the draft stays here.
 */
export function DishNewScreen({ date, meal, from, editId }: { date?: string; meal?: string; from?: string; editId?: number }) {
  const d = asDate(date), m = asMeal(meal);
  const fromMeal = from === 'from-meal';
  const editing = from === 'edit' && !!editId;
  const day = useQuery<{ entries: Entry[] }>(fromMeal ? `/diary?from=${d}&to=${d}` : null);
  const [draft, setDraft] = useState<DishDraft | null>(fromMeal || editing ? null : { name: '', ings: [], meals: MEALS, cooked: '' });
  // «Изменить» on a dish: the form opens filled in with its name, ingredients (raw grams, own values) and meals.
  const cur = useQuery<{ dish: FoodItem; ingredients: { product: FoodItem; grams: number; custom: Own | null }[] }>(editing ? `/dishes/${editId}/ingredients` : null);
  useEffect(() => {
    if (draft || !cur.data) return;
    const { dish, ingredients } = cur.data;
    const raw = ingredients.reduce((a, x) => a + x.grams, 0);
    const cooked = dish.cookedWeight && Math.abs(dish.cookedWeight - raw) >= 0.5 ? String(Math.round(dish.cookedWeight)) : '';
    setDraft({ name: dish.name, meals: dish.meals ?? MEALS, cooked,
      ings: ingredients.map((x) => ({ product: x.product, grams: fmtG(x.grams), ...(x.custom ? { own: x.custom } : {}) })) });
  }, [draft, cur.data]);
  useEffect(() => {
    if (draft || !day.data) return;
    let off = false;
    // An entry with own values brings them along as the ingredient's own values (the product's are fetched for «Как было»).
    void Promise.all(day.data.entries.filter((e) => e.meal === m).map(async (e): Promise<Ing | null> => {
      const item = entryItem(e);
      if (!item) return null;
      const grams = fmtG(e.grams);
      if (e.custom && e.productId) {
        try {
          const { product } = await api<{ product: FoodItem }>('GET', `/products/${e.productId}`);
          return { product, grams, own: { protein: e.protein, fat: e.fat, carbs: e.carbs, kcal: kcal100(e) } };
        } catch { /* fall back to the entry's numbers */ }
      }
      return { product: item, grams };
    })).then((ings) => { if (!off) setDraft({ name: '', ings: ings.filter((x): x is Ing => !!x), meals: [m], cooked: '' }); });
    return () => { off = true; };
  }, [draft, day.data, m]);
  // Each «+» starts a fresh search (no old text, «Недавние»); back from the weight screen keeps it.
  const [view, setView] = useState<DishView>({ at: 'form' });
  useEffect(() => { window.scrollTo(0, 0); }, [view.at]);
  const back = fromMeal ? `#/food/${d}` : `#/food/${d}/add/${m}`;
  const addIng = (it: FoodItem, g: number) => {
    setDraft((x) => x && { ...x, ings: [...x.ings, { product: it, grams: fmtG(g) }] });
    setView({ at: 'form' });
  };
  if (!draft) {
    const err = day.error ?? cur.error, retry = day.error ? day.reload : cur.reload;
    return <Screen className="modal">{err ? <ErrorBox error={err} retry={retry} /> : <Skeleton n={3} />}</Screen>;
  }
  if (view.at === 'item') {
    return <ItemScreen key={view.id} date={d} type="product" id={view.id} meal={m} ing={{ onAdd: addIng, onBack: () => setView({ at: 'search' }) }} />;
  }
  if (view.at === 'search') {
    return <IngredientSearch date={d} meal={m} onBack={() => setView({ at: 'form' })} ing={{ onPick: (it) => setView({ at: 'item', id: it.id }), onAdd: addIng }} />;
  }
  return (
    <DishForm title={editing ? 'Изменить блюдо' : fromMeal ? `Блюдо из ${MEAL_GEN[m]}` : 'Новое блюдо'} cancel={editing ? `#/food/${d}/item/dish/${editId}/${m}` : back} draft={draft} setDraft={setDraft}
      editId={editing ? editId : undefined} onAddIngredient={() => { panelState.delete(`${d}/${m}/ing`); setView({ at: 'search' }); }}
      onSaved={(dish) => {
        if (editing) { toast(`Блюдо «${dish.name}» сохранено`); history.back(); return; }
        if (fromMeal) { toast(`Блюдо «${dish.name}» сохранено`); go('food', d); } else go('food', d, 'item', 'dish', dish.id, m);
      }} />
  );
}

/** The add-food search, picking one ingredient for the dish being made. */
function IngredientSearch({ date, meal, ing, onBack }: { date: string; meal: Meal; ing: IngPick; onBack: () => void }) {
  const { wide } = useApp();
  if (wide) return <DesktopAdd date={date} meal={meal} ing={ing} onBack={onBack} />;
  return (
    <Screen className="modal">
      <div className="between"><button className="link" onClick={onBack}>‹ Блюдо</button><b>Ингредиент</b><span style={{ width: 44 }} /></div>
      <AddPanel date={date} meal={meal} ing={ing} />
    </Screen>
  );
}

const X3 = (it: Per100, g: number): [number, number, number] => [(it.protein * g) / 100, (it.fat * g) / 100, (it.carbs * g) / 100];
/** A stable React key per ingredient object (rows slide out on swipe, so an index key would hand the animation to the next row). */
const ingKeys = new WeakMap<object, number>();
let ingSeq = 0;
const ingKey = (i: object) => { let k = ingKeys.get(i); if (k === undefined) { k = ++ingSeq; ingKeys.set(i, k); } return k; };
/** The per-100 g values an ingredient counts with: its own ones, else the product's. */
const effOf = (i: Ing): Per100 => (i.own ? { ...i.product, ...i.own } : i.product);

/**
 * The dish form: name, ingredients (raw weight; a tap opens the weight sheet), totals of the whole dish, meal tags.
 * The dish is stored per 100 g of the cooked dish: its weight after cooking if typed, else the sum of the raw weights.
 */
function DishForm({ title, cancel, draft, setDraft, onAddIngredient, onSaved, editId }: {
  title: string; cancel: string; draft: DishDraft; setDraft: (f: (d: DishDraft | null) => DishDraft | null) => void; onAddIngredient: () => void; onSaved: (d: FoodItem) => void;
  /** Changing an existing dish (PUT) instead of making a new one. */
  editId?: number;
}) {
  const { wide } = useApp();
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState<number | null>(null);
  const [ig, setIg] = useState('');
  const { name, ings, meals, cooked } = draft;
  const patch = (p: Partial<DishDraft>) => setDraft((x) => x && { ...x, ...p });
  const gOf = (i: Ing) => n(i.grams) || 0;
  const totalW = ings.reduce((a, i) => a + gOf(i), 0);
  const tot = ings.reduce<[number, number, number]>((a, i) => { const x = X3(effOf(i), gOf(i)); return [a[0] + x[0], a[1] + x[1], a[2] + x[2]]; }, [0, 0, 0]);
  const totK = ings.reduce((a, i) => a + kcalAt(effOf(i), gOf(i)), 0);
  const valid = name.trim().length >= 2 && ings.length > 0 && ings.every((i) => gOf(i) >= 1 && gOf(i) <= 5000) && totalW <= 20000;
  const save = async () => {
    if (!valid || busy) return;
    setBusy(true);
    try {
      const { dish } = await api<{ dish: FoodItem }>(editId ? 'PUT' : 'POST', editId ? `/dishes/${editId}` : '/dishes', {
        name: name.trim(), cookedWeight: cooked ? n(cooked) : totalW, meals,
        ingredients: ings.map((i) => (i.product.type === 'dish' ? { dishId: i.product.id, grams: gOf(i) }
          : { productId: i.product.id, grams: gOf(i), ...(i.own ? { custom: i.own } : {}) })),
      });
      // a changed dish: its screen (back) must show the new numbers, so wait for them
      if (editId) forget(`/dishes/${editId}/ingredients`);
      const fresh = invalidate('/dishes', '/food/recent');
      if (editId) await fresh;
      onSaved(dish);
    } catch (e) { toast(errText(e)); setBusy(false); }
  };
  // The ingredient sheet: own values here count only inside this dish (the product in the library never changes).
  const [iov, setIov] = useState<OwnVals | null>(null);
  const cur = edit !== null ? ings[edit] : null;
  const closeIng = () => setEdit(null);
  const saveIng = () => {
    const g = gramsIn(ig);
    const { ok, vals } = ownCheck(iov);
    if (g < 1 || g > 5000 || !ok || edit === null) return;
    patch({ ings: ings.map((x, j) => (j === edit ? { product: x.product, grams: fmtG(g), ...(vals && x.product.type === 'product' ? { own: vals } : {}) } : x)) });
    closeIng();
  };
  const removeIng = () => { if (edit === null) return; patch({ ings: ings.filter((_, j) => j !== edit) }); closeIng(); };
  const done = <button className={wide ? 'btn small' : 'btn big'} disabled={!valid || busy} aria-busy={busy} onClick={() => void save()}>{busy ? <Spinner /> : 'Готово'}</button>;
  return (
    <Screen className="modal" title={title} actions={<div className="row" style={{ gap: 10 }}><a className="btn sec small" href={cancel} onClick={onBackClick}>Отмена</a>{done}</div>}>
      {!wide ? <div className="navbar"><a className="link" href={cancel} onClick={onBackClick}>Отмена</a><b>{title}</b><span style={{ width: 60 }} /></div> : null}
      <div className="col" style={{ gap: 12, width: '100%', maxWidth: wide ? 760 : 'none' }}>
        <section className="card col a-in" style={{ gap: 12, padding: '14px 16px 16px' }}>
          <label htmlFor="dish-name" className="label">Название</label>
          <input id="dish-name" className="input" value={name} onChange={(e) => patch({ name: e.target.value })} maxLength={80} placeholder="Например, омлет с сыром"
            style={{ height: 50, borderRadius: 12, fontWeight: 800, background: 'var(--bg)', borderColor: 'transparent' }} />
        </section>
        <section className="card col a-in" aria-label="Ингредиенты" style={{ borderRadius: 22, padding: '10px 12px', gap: 8 }}>
          <div className="row">
            <b className="grow" style={{ fontSize: 17 }}>Ингредиенты</b>
            <span className="muted" style={{ fontWeight: 700 }}>{fmt(totK)} ккал</span>
            <button aria-label="Добавить ингредиент" onClick={onAddIngredient} style={{ width: 40, height: 40, borderRadius: 20, flex: 'none', background: 'var(--acc)', color: 'var(--onAcc)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 22, fontWeight: 800 }}>+</button>
          </div>
          {/* swipe left to take an ingredient out, like a diary entry; a tap opens its weight sheet */}
          {ings.map((i) => (
            <SwipeToDelete key={ingKey(i)} onDelete={() => setDraft((x) => x && { ...x, ings: x.ings.filter((y) => y !== i) })}
              onTap={() => { const k = ings.indexOf(i); setIg(fmtG(gOf(i))); setIov(i.own ? ownOf(i.own) : null); setEdit(k); }}>
              <FoodArt kind={i.product.icon} size={40} />
              <div className="grow" style={{ minWidth: 0 }}><div className="ell" style={{ fontWeight: 700, fontSize: 15 }}>{i.product.name}</div><div className="sub">{fmtG(gOf(i))} г · {macroLine(X3(effOf(i), gOf(i)))}</div></div>
              <b style={{ fontSize: 15 }}>{fmt(kcalAt(effOf(i), gOf(i)))}</b>
            </SwipeToDelete>
          ))}
        </section>
        <div className="a-in" style={{ background: 'var(--hero)', color: 'var(--onHero)', borderRadius: 22, padding: 14 }}>
          <b>Всё блюдо · {fmt(totalW)} г</b>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', marginTop: 8 }}>
            {[totK, ...tot].map((v, i) => (
              <div key={i}><div className="display num" style={{ fontSize: 20 }}>{fmt(v)}</div><div style={{ fontSize: 13, fontWeight: 700 }}>{['ккал', 'белки', 'жиры', 'углев.'][i]}</div></div>
            ))}
          </div>
        </div>
        <div className="col" style={{ gap: 6 }}><span className="label">Приёмы пищи</span><MealChips value={meals} onChange={(v) => patch({ meals: v })} /></div>
        {!wide ? done : null}
      </div>
      {cur ? (
        <AmountSheet name={cur.product.name} icon={cur.product.icon} base={cur.product} dish={cur.product.type === 'dish'} grams={ig} setGrams={setIg} step={10}
          canOwn={cur.product.type === 'product'} ov={iov} setOv={setIov} ownTag={!!ownCheck(iov).vals}
          onSave={saveIng} onRemove={removeIng} removeLabel="Убрать из блюда" onClose={closeIng} />
      ) : null}
    </Screen>
  );
}

/** EAN-8/13 and UPC-A check digit, so one clean read is enough (no need to wait for a repeat). */
const validEan = (c: string) => {
  if (!/^(\d{8}|\d{12}|\d{13})$/.test(c)) return false;
  const d = c.split('').map(Number), last = d.pop()!;
  const sum = d.reverse().reduce((a, x, i) => a + x * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === last;
};

/** With onCode it is the new-product form's scanner: it only hands back the code (the form looks it up), onClose closes it. */
export function ScanScreen({ date, meal, onCode: handOver, onClose }: { date?: string; meal?: string; onCode?: (code: string) => void; onClose?: () => void }) {
  const d = asDate(date), m = asMeal(meal);
  const handRef = useRef(handOver);
  handRef.current = handOver;
  const video = useRef<HTMLVideoElement>(null);
  const [denied, setDenied] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const onCodeRef = useRef<(code: string) => Promise<void>>(async () => {});
  const galleryRef = useRef<HTMLInputElement>(null);
  // A barcode from a photo in the gallery: the browser's detector, else zxing.
  const fromPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    let code: string | null = null;
    try {
      const BD = (window as unknown as { BarcodeDetector?: new (o: unknown) => { detect: (s: ImageBitmapSource) => Promise<{ rawValue: string }[]> } }).BarcodeDetector;
      if (BD) code = (await new BD({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e'] }).detect(await createImageBitmap(file)))[0]?.rawValue ?? null;
      if (!code) {
        const { BrowserMultiFormatReader } = await import('@zxing/browser');
        const url = URL.createObjectURL(file);
        try { code = (await new BrowserMultiFormatReader().decodeFromImageUrl(url)).getText(); } finally { URL.revokeObjectURL(url); }
      }
    } catch { code = null; }
    if (code && validEan(code)) await onCodeRef.current(code);
    else toast('Штрихкод на фото не нашёлся');
  };

  useEffect(() => {
    let stop = () => {};
    let cancelled = false;
    const onCode = async (code: string) => {
      if (busyRef.current || !validEan(code)) return;
      busyRef.current = true; setBusy(true);
      navigator.vibrate?.(50);
      if (handRef.current) { handRef.current(code); return; }
      try {
        // In our library → straight to choosing grams; otherwise the new-product form with this barcode.
        const r = await api<{ product: FoodItem | null }>('GET', `/products?barcode=${encodeURIComponent(code)}`);
        if (cancelled) return; // closed while looking it up: stay where the user went
        if (r.product) replace('food', d, 'item', 'product', r.product.id, m);
        else replace('food', d, 'new-product', m, code);
      } catch (e) { if (cancelled) return; toast(errText(e)); busyRef.current = false; setBusy(false); }
    };
    onCodeRef.current = onCode;
    (async () => {
      try {
        // High resolution + continuous focus: small barcodes read without bringing the phone close.
        const stream = await getCamera({
          video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false,
        });
        if (cancelled) { parkCamera(); return; }
        const track = stream.getVideoTracks()[0];
        try { await track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] }); } catch { /* not supported */ }
        const v = video.current!;
        v.srcObject = stream;
        await v.play();
        // Decode only the band under the frame, scaled up: much easier for the decoder than the whole picture.
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
        const grab = () => {
          const w = v.videoWidth, h = v.videoHeight;
          if (!w || !h) return false;
          const cw = Math.round(w * 0.9), ch = Math.round(Math.min(h, w) * 0.45);
          canvas.width = 1280; canvas.height = Math.round(1280 * ch / cw);
          ctx.drawImage(v, (w - cw) / 2, (h - ch) / 2, cw, ch, 0, 0, canvas.width, canvas.height);
          return true;
        };
        const BD = (window as unknown as { BarcodeDetector?: new (o: unknown) => { detect: (s: CanvasImageSource) => Promise<{ rawValue: string }[]> } }).BarcodeDetector;
        let decode: () => Promise<string | null>;
        if (BD) {
          const det = new BD({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e'] });
          decode = async () => { const r = await det.detect(v); return r[0]?.rawValue ?? null; };
        } else {
          const { BrowserMultiFormatReader } = await import('@zxing/browser');
          const { BarcodeFormat, DecodeHintType } = await import('@zxing/library');
          const hints = new Map();
          hints.set(DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A, BarcodeFormat.UPC_E]);
          hints.set(DecodeHintType.TRY_HARDER, true);
          const reader = new BrowserMultiFormatReader(hints);
          decode = async () => { if (!grab()) return null; try { return reader.decodeFromCanvas(canvas).getText(); } catch { return null; } };
        }
        let timer = 0;
        const loop = async () => {
          if (cancelled) return;
          try { const c = await decode(); if (c) await onCode(c); } catch { /* frame not ready */ }
          timer = window.setTimeout(loop, 80);
        };
        void loop();
        stop = () => { clearTimeout(timer); v.srcObject = null; parkCamera(); };
      } catch { setDenied(true); }
    })();
    return () => { cancelled = true; stop(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div style={{ position: 'fixed', inset: 0, background: '#07090C', color: '#fff', zIndex: 30 }}>
      <video ref={video} playsInline muted style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }} />
      <div className="between" style={{ position: 'absolute', left: 16, right: 16, top: 'calc(18px + var(--safe-top))' }}>
        {onClose ? <button aria-label="Закрыть" onClick={onClose} style={{ width: 44, height: 44, borderRadius: 22, background: 'rgba(0,0,0,.5)', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>✕</button>
          : <a aria-label="Закрыть" href={`#/food/${d}/add/${m}`} style={{ width: 44, height: 44, borderRadius: 22, background: 'rgba(0,0,0,.5)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>✕</a>}
        <span style={{ background: 'rgba(0,0,0,.5)', borderRadius: 18, padding: '8px 12px', fontWeight: 800 }}>{busy ? 'Ищу товар…' : 'Наведите на штрихкод'}</span>
        <span style={{ width: 44 }} />
      </div>
      {denied ? (
        <div className="col" style={{ position: 'absolute', left: 16, right: 16, top: 160, alignItems: 'center', gap: 14, textAlign: 'center' }}>
          <span style={{ color: '#ABACB2', fontWeight: 700 }}>Нет доступа к камере</span>
          {onClose ? <button className="btn" style={{ background: 'var(--hero)', color: '#fff' }} onClick={onClose}>Ввести вручную</button>
            : <a className="btn" style={{ background: 'var(--hero)', color: '#fff' }} href={`#/food/${d}/new-product/${m}`}>Ввести вручную</a>}
        </div>
      ) : (
        <div style={{ position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -50%)', width: '90vw', maxWidth: 420, height: 'min(45vw, 200px)', borderRadius: 26, border: '3px solid #FF5A1F' }}>
          <i className="a-pulse" style={{ position: 'absolute', left: 12, right: 12, top: '50%', height: 3, background: '#FF5A1F', boxShadow: '0 0 16px #FF5A1F' }} />
        </div>
      )}
      <input ref={galleryRef} type="file" accept="image/*" onChange={(e) => void fromPhoto(e)} style={{ display: 'none' }} data-testid="scan-gallery" />
      <button type="button" disabled={busy} onClick={() => galleryRef.current?.click()}
        style={{ position: 'absolute', left: '50%', transform: 'translateX(-50%)', bottom: 'calc(34px + var(--safe-bottom, 0px))', height: 52, padding: '0 20px', borderRadius: 26, background: 'rgba(255,255,255,.16)', color: '#fff', fontWeight: 800, fontSize: 16, display: 'inline-flex', alignItems: 'center', gap: 10, whiteSpace: 'nowrap', backdropFilter: 'blur(8px)' }}>
        <Icon html={GALLERY_HTML} size={20} />Выбрать из галереи
      </button>
    </div>
  );
}
