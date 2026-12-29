import { useEffect, useState } from 'react';
import { ApiError, api } from '../lib/api';
import { addFood, foodKey, markOf, mealKey, removeFood, useMarks, type Own } from '../lib/added';
import { MEAL_IN, fmt, fmtG, gramsIn, kcalAt, macroLine } from '../lib/calc';
import { forget, invalidate, useQuery } from '../lib/query';
import type { FoodItem, Meal } from '../lib/types';
import { FoodArt } from '../art';
import { ErrorBox, MoreButton, Screen, Sheet, Skeleton, amountText, errText, menuRow, toast } from '../ui';
import { Tiles } from './Food';

interface Part { product: FoodItem; grams: number; custom: Own | null }
const MEAL_FROM: Record<Meal, string> = { breakfast: 'из завтрака', lunch: 'из обеда', dinner: 'из ужина', snack: 'из перекуса' };

/**
 * Adding a dish: what is in it with the grams put in this time (last time's at first), then all of it or a part of a big
 * pot (my portion and the weight of the cooked dish). It goes into the meal as separate products.
 */
export function DishAdd({ date, meal, id, onDone }: { date: string; meal: Meal; id: number; onDone: () => void }) {
  useMarks();
  const q = useQuery<{ dish: FoodItem; ingredients: Part[] }>(`/dishes/${id}/ingredients`);
  const panel = mealKey(date, meal), food = foodKey({ type: 'dish', id });
  const mark = markOf(panel, food);
  const [grams, setGrams] = useState<string[] | null>(null);
  const [part, setPart] = useState(false);
  const [portion, setPortion] = useState('');
  const [cooked, setCooked] = useState('');
  const [menu, setMenu] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  const [busy, setBusy] = useState(false);
  const data = q.data;
  useEffect(() => {
    if (!data || grams) return;
    // Just added: what was typed then (the server may not have answered yet), else what the dish remembers.
    const sent = mark?.body.ingredients as { productId: number; grams: number }[] | undefined;
    const same = sent?.length === data.ingredients.length && sent.every((x, k) => x.productId === data.ingredients[k].product.id);
    const gs = data.ingredients.map((x, k) => (same ? sent![k].grams : x.grams));
    const pot = same ? (mark!.body.cookedWeight as number | null) : data.dish.cookedWeight;
    const weighed = !!pot && Math.abs(pot - gs.reduce((a, x) => a + x, 0)) >= 0.5;
    setGrams(gs.map((x) => (x ? fmtG(x) : '')));
    setCooked(weighed ? fmtG(pot!) : '');
    const was = mark?.body.portion as number | null | undefined;
    setPart(was != null); // «Съем всё» every time, unless this dish was just added as a part
    if (was != null) setPortion(fmtG(was));
  }, [data, grams, mark]);
  if (q.error) return <Screen className="modal"><ErrorBox error={q.error} retry={q.reload} /></Screen>;
  if (!data || !grams) return <Screen className="modal"><Skeleton n={3} /></Screen>;

  const { dish } = data;
  const list = data.ingredients.map((x, k) => ({ ...x, eff: x.custom ? { ...x.product, ...x.custom } : x.product, g: gramsIn(grams[k] ?? '') }));
  const raw = list.reduce((a, x) => a + x.g, 0);
  const batch = gramsIn(cooked) || raw;
  const mine = gramsIn(portion);
  const tooMuch = part && raw > 0 && mine > batch + 0.005;
  const ok = raw >= 1 && raw <= 20000 && batch >= 1 && batch <= 20000 && list.every((x) => x.g <= 5000) && (!part || (mine > 0 && !tooMuch));
  const share = part ? (batch ? mine / batch : 0) : 1;
  const total = (f: (x: (typeof list)[number]) => number) => list.reduce((a, x) => a + f(x), 0);
  const kcalAll = total((x) => kcalAt(x.eff, x.g));
  const of = (k: 'protein' | 'fat' | 'carbs') => total((x) => (x.eff[k] * x.g) / 100) * share;

  // Other amounts are another pot: last time's cooked weight no longer fits.
  const setG = (k: number, v: string) => { setGrams(grams.map((x, j) => (j === k ? amountText(v, true) : x))); setCooked(''); };
  const undo = (m = mark) => { const back = removeFood(panel, food, (e) => toast(errText(e)), m); toast(`Убрано: ${dish.name}`, { label: 'Вернуть', run: back }); };
  const add = () => {
    if (!ok) return;
    const added = addFood(panel, food, {
      grams: part ? mine : batch, kcal: kcalAll * share, path: '/diary/dish',
      body: { date, meal, dishId: id, ingredients: list.map((x) => ({ productId: x.product.id, grams: x.g })), cookedWeight: gramsIn(cooked) || null, portion: part ? mine : null },
    }, (e) => { if (e instanceof ApiError && e.code === 'dish_changed') forget(`/dishes/${id}/ingredients`); toast(errText(e)); });
    if (mark) toast('Сохранено'); else toast(`${dish.name} — ${MEAL_IN[meal]}`, { label: 'Отменить', run: () => undo(added) });
    onDone();
  };
  const removeDish = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await api('DELETE', `/dishes/${id}`);
      forget(`/dishes/${id}`, `/dishes/${id}/ingredients`, `/food/last-grams?type=dish&id=${id}`);
      void invalidate('/dishes', '/food/recent', '/diary');
      toast('Блюдо удалено'); history.back();
    } catch (e) { toast(errText(e)); setBusy(false); setMenu(false); }
  };
  const seg = (on: boolean): React.CSSProperties => ({ height: 46, borderRadius: 14, fontWeight: 800, background: on ? 'var(--acc)' : 'transparent', color: on ? 'var(--onAcc)' : 'var(--ink)' });
  const field = (fid: string, label: string, value: string, set: (v: string) => void, placeholder: string, bad = false) => (
    <div className="field">
      <label htmlFor={fid}>{label}</label>
      <input id={fid} className="input" inputMode="decimal" autoComplete="off" value={value} placeholder={placeholder} aria-invalid={bad} aria-describedby={bad ? 'dish-bad' : undefined} onChange={(e) => set(amountText(e.target.value, true, 5))}
        style={{ height: 56, fontSize: 24, fontWeight: 800, background: 'var(--bg)' }} />
    </div>
  );
  return (
    <Screen className="modal weigh">
      <Sheet open={menu} onClose={() => setMenu(false)} label="Блюдо">
        <b style={{ fontSize: 18 }}>{confirmDel ? `Удалить «${dish.name}»?` : 'Блюдо'}</b>
        {!confirmDel ? (
          <div className="col" style={{ gap: 0 }}>
            <a href={`#/food/${date}/dish/${meal}/edit/${id}`} style={menuRow}>Изменить</a>
            <button onClick={() => setConfirmDel(true)} style={{ ...menuRow, color: 'var(--warn)', borderBottom: 0 }}>Удалить блюдо</button>
          </div>
        ) : (
          <div className="col" style={{ gap: 0 }}>
            <button disabled={busy} onClick={() => void removeDish()} style={{ ...menuRow, color: 'var(--warn)' }}>Да, удалить</button>
            <button onClick={() => setMenu(false)} style={{ ...menuRow, borderBottom: 0 }}>Нет, оставить</button>
          </div>
        )}
      </Sheet>
      <div className="between">
        <button className="link" onClick={() => history.back()}>‹ Назад</button>
        <MoreButton onClick={() => { setConfirmDel(false); setMenu(true); }} />
      </div>
      <div className="row" style={{ gap: 14 }}><FoodArt kind={dish.icon} size={56} /><h1 className="display grow" style={{ fontSize: 22, lineHeight: 1.15 }}>{dish.name}</h1></div>
      <section className="card col" aria-label="Состав" style={{ gap: 2, padding: '12px 14px' }}>
        <div className="between" style={{ alignItems: 'baseline' }}><h2 style={{ margin: 0, fontSize: 17, fontWeight: 800 }}>Состав</h2><span className="muted" style={{ fontWeight: 700 }}>{fmt(kcalAll)} ккал</span></div>
        {list.map((x, k) => (
          <label key={k} className="row" style={{ minHeight: 52, cursor: 'text' }}>
            <FoodArt kind={x.product.icon} size={40} />
            <span className="grow">
              <span className="ell" style={{ display: 'block', fontWeight: 700, fontSize: 15 }}>{x.product.name}</span>
              <span className="sub" style={{ display: 'block' }}>{[`${fmt(kcalAt(x.eff, x.g))} ккал`, macroLine([(x.eff.protein * x.g) / 100, (x.eff.fat * x.g) / 100, (x.eff.carbs * x.g) / 100])].filter(Boolean).join(' · ')}</span>
            </span>
            <span className="row" style={{ gap: 5, flex: 'none', fontWeight: 800, fontSize: 15 }}>
              <input className="ing-g" aria-label={`${x.product.name}, граммы`} inputMode="decimal" autoComplete="off" placeholder="0" value={grams[k] ?? ''} onChange={(e) => setG(k, e.target.value)} />г
            </span>
          </label>
        ))}
      </section>
      <div role="group" aria-label="Сколько съедите" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4, padding: 4, borderRadius: 18, background: 'var(--card)', flex: 'none' }}>
        <button aria-pressed={!part} onClick={() => setPart(false)} style={seg(!part)}>Съем всё</button>
        <button aria-pressed={part} onClick={() => setPart(true)} style={seg(part)}>Съем часть</button>
      </div>
      {part ? (
        <section className="card col" aria-label="Порция" style={{ padding: '12px 14px 14px', gap: 8 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
            {field('dish-portion', 'Моя порция, г', portion, setPortion, '0', tooMuch)}
            {field('dish-cooked', 'Вес готового, г', cooked, setCooked, fmtG(raw))}
          </div>
          {tooMuch ? <span id="dish-bad" className="err" role="alert">Порция больше веса готового</span> : null}
        </section>
      ) : null}
      <Tiles m={[of('protein'), of('fat'), of('carbs')]} k={kcalAll * share} big />
      {mark ? <button className="btn danger" onClick={() => { undo(); onDone(); }}>Убрать {MEAL_FROM[meal]}</button> : null}
      <div className="kb-cta"><button className="btn big" disabled={!ok} onClick={add}>{mark ? 'Сохранить' : `Добавить ${MEAL_IN[meal]}`}</button></div>
    </Screen>
  );
}
