import { useEffect, useState } from 'react';
import { cookedNote, cookedOf, fmt1, gramsIn } from '../lib/calc';
import { amountText, Screen } from '../ui';

type Side = 'raw' | 'cooked';
/** Weights of the whole batch and the portion as typed; `side` = which of the two portion fields was typed (the other is worked out). */
interface Ratio { raw: string; cooked: string; portion: string; side: Side }
const EMPTY: Ratio = { raw: '', cooked: '', portion: '', side: 'raw' };
// Kept on this device: one batch is eaten over several meals.
const KEY = 'podhod-ratio';
const load = (): Ratio => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    return v && [v.raw, v.cooked, v.portion].every((x) => typeof x === 'string') ? { raw: v.raw, cooked: v.cooked, portion: v.portion, side: v.side === 'cooked' ? 'cooked' : 'raw' } : EMPTY;
  } catch { return EMPTY; }
};

/** «Сырое ⇄ готовое»: 350 g raw became 250 g cooked, so 110 g raw is 78,6 g on the plate; and back. */
export function FoodRatioScreen() {
  const [s, setS] = useState<Ratio>(load);
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* storage unavailable */ } }, [s]);
  const raw = gramsIn(s.raw), cooked = gramsIn(s.cooked);
  const other = cookedOf(raw, cooked, gramsIn(s.portion), s.side);
  const portionOf = (side: Side) => (s.side === side ? s.portion : other === null ? '' : fmt1(other));
  const field = (id: string, label: string, value: string, onChange: (v: string) => void, result = false) => (
    <div className="field" style={{ minWidth: 0 }}>
      <label htmlFor={id}>{label}</label>
      {/* a tap selects the number, so the next one is typed over it */}
      <input id={id} className="input num" inputMode="decimal" autoComplete="off" placeholder="0" value={value}
        onFocus={(e) => e.target.select()} onChange={(e) => onChange(amountText(e.target.value, true))}
        style={{ height: 64, fontFamily: 'var(--display)', fontWeight: 800, fontSize: 28, background: 'var(--bg)', ...(result ? { color: 'var(--acc)', borderColor: 'var(--acc)' } : {}) }} />
    </div>
  );
  const grid = { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 };
  const note = cookedNote(raw, cooked);
  return (
    <Screen className="modal">
      <div className="navbar">
        <button className="link" onClick={() => history.back()}>‹ Назад</button><b>Сырое ⇄ готовое</b>
        <button className="link" onClick={() => setS(EMPTY)}>Сбросить</button>
      </div>
      <section className="card col" aria-label="Всё, что готовили" style={{ gap: 12, maxWidth: 560 }}>
        <b style={{ fontSize: 18 }}>Всё, что готовили</b>
        <div style={grid}>
          {field('ratio-raw', 'Сырое, г', s.raw, (v) => setS({ ...s, raw: v }))}
          {field('ratio-cooked', 'Готовое, г', s.cooked, (v) => setS({ ...s, cooked: v }))}
        </div>
        <span className="muted" style={{ fontSize: 14 }}>{note ?? 'Взвесьте до готовки и после'}</span>
      </section>
      <section className="card col" aria-label="Ваша порция" style={{ gap: 12, maxWidth: 560 }}>
        <b style={{ fontSize: 18 }}>Ваша порция</b>
        <div style={grid}>
          {field('portion-raw', 'В сыром виде, г', portionOf('raw'), (v) => setS({ ...s, portion: v, side: 'raw' }), s.side === 'cooked' && other !== null)}
          {field('portion-cooked', 'В готовом виде, г', portionOf('cooked'), (v) => setS({ ...s, portion: v, side: 'cooked' }), s.side === 'raw' && other !== null)}
        </div>
        <span className="muted" style={{ fontSize: 14 }}>Впишите любое из двух, второе посчитаем</span>
      </section>
    </Screen>
  );
}
