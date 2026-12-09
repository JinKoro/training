import { useState } from 'react';
import { useApp } from '../app-context';
import { exerciseSubtitle } from '../lib/calc';
import type { Exercise } from '../lib/types';
import { ExerciseArt } from '../art';
import { scrollTop } from '../lib/router';
import { ExerciseForm } from './Exercises';

/** Filter chips: body-part groups, plus "m:<muscle>" for a muscle (glutes are part of legs but worth their own chip). */
export const GROUP_CHIPS: [string, string | null][] = [['Все', null], ['Ноги', 'legs'], ['Ягодицы', 'm:glutes'], ['Спина', 'back'], ['Грудь', 'chest'], ['Плечи', 'shoulders'], ['Руки', 'arms'], ['Пресс', 'abs'], ['Кардио', 'cardio'], ['Разминка', 'warmup'], ['Мои', 'own']];

export function filterExercises(list: Exercise[], group: string | null, q: string) {
  const s = q.trim().toLowerCase();
  const fits = (e: Exercise) => {
    if (group === null) return true;
    if (group === 'own') return e.own;
    if (group.startsWith('m:')) return e.primary.includes(group.slice(2)); // main muscle only, so cardio does not flood it
    return e.group === group;
  };
  return list.filter((e) => fits(e) && (!s || e.name.toLowerCase().includes(s)));
}

export function SearchInput({ value, onChange, placeholder = 'Поиск', id, onFocus, onBlur }: { value: string; onChange: (v: string) => void; placeholder?: string; id?: string; onFocus?: () => void; onBlur?: () => void }) {
  return (
    <div className="row" style={{ height: 50, borderRadius: 18, background: 'var(--card)', border: '1px solid var(--cardBorder)', padding: '0 14px', gap: 8 }}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true" style={{ color: 'var(--muted)', flex: 'none' }}><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></svg>
      <input id={id} aria-label={placeholder} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} onFocus={onFocus} onBlur={onBlur} style={{ flex: 1, border: 0, background: 'none', outline: 'none', fontSize: 16, minWidth: 0 }} />
      {value ? <button aria-label="Очистить" onClick={() => onChange('')} className="muted" style={{ width: 32, height: 32 }}>✕</button> : null}
    </div>
  );
}

/**
 * Inline picker (not a modal): replaces the parent content while open. «+ Своё упражнение» opens the new-exercise
 * form right here; the saved exercise is picked at once.
 */
export function ExercisePicker({ subtitle, existing, onPick, onBack }: { subtitle: string; existing: number[]; onPick: (e: Exercise) => void; onBack: () => void }) {
  const { exercises } = useApp();
  const [q, setQ] = useState('');
  const [g, setG] = useState(0);
  const [creating, setCreating] = useState(false);
  const list = filterExercises(exercises, GROUP_CHIPS[g][1], q);
  if (creating) return <ExerciseForm initialName={q.trim()} onSaved={onPick} onCancel={() => setCreating(false)} />;
  const create = () => { setCreating(true); scrollTop(); };
  const typed = q.trim();
  return (
    <div className="col" style={{ gap: 12 }}>
      <div><button className="link" onClick={onBack}>‹ Назад</button></div>
      <div>
        <div className="muted" style={{ fontWeight: 700, fontSize: 14 }}>{subtitle}</div>
        <h2 className="display" style={{ fontSize: 22 }}>Добавить упражнение</h2>
      </div>
      <SearchInput value={q} onChange={setQ} />
      <div className="chips">{GROUP_CHIPS.map(([l], i) => <button key={l} className="chip" aria-pressed={g === i} onClick={() => setG(i)}>{l}</button>)}</div>
      <div className="col" style={{ gap: 8 }}>
        <button className="item" onClick={create} style={{ minHeight: 60, borderRadius: 18, color: 'var(--acc)', fontWeight: 800 }}>
          {typed && !list.length ? `+ Создать «${typed}»` : '+ Своё упражнение'}
        </button>
        {list.map((e) => {
          const has = existing.includes(e.id);
          return (
            <button key={e.id} className="item" disabled={has} onClick={() => onPick(e)} style={{ opacity: has ? 0.5 : 1, minHeight: 60, borderRadius: 18 }}>
              <ExerciseArt kind={e.kind} name={e.name} size={44} />
              <div className="grow"><b>{e.name}</b><div className="sub ell">{exerciseSubtitle(e)}</div></div>
              <b style={{ color: 'var(--acc)', whiteSpace: 'nowrap' }}>{has ? 'уже есть' : '+'}</b>
            </button>
          );
        })}
        {!list.length ? <div className="empty">Ничего не нашлось</div> : null}
      </div>
    </div>
  );
}
