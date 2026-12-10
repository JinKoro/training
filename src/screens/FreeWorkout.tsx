import { useRef, useState } from 'react';
import { useApp } from '../app-context';
import { api } from '../lib/api';
import { addDays, dayMonth, diffDays, isDayStr, plural, today, WD_CAP, weekStart } from '../lib/dates';
import { invalidate, seed } from '../lib/query';
import { backTo, getScroll, restoreScroll } from '../lib/router';
import type { Workout } from '../lib/types';
import { Icon } from '../art';
import { Screen, Spinner, errText, toast } from '../ui';
import { ExercisePicker } from './ExercisePicker';
import { draftBad, draftOf, draftOut, DraftList, toDraft, type DraftEx } from './WorkoutEdit';

const DUMBBELL = 'M3 12h3M18 12h3M6 8v8M18 8v8M9 10v4M15 10v4M9 12h6';
/** What one tap records: the name and its icon. */
const KINDS: { name: string; d: string }[] = [
  { name: 'Силовая', d: DUMBBELL },
  { name: 'Бег', d: 'M16 4.5a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0M7 10l3.5-2.5L14 9l2 3 3 .5M12.5 8.5L10.5 14l3.5 2.5V21M9.5 16.5L8 18.5H4.5' },
  { name: 'Ходьба', d: 'M13.5 4a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0M8 12l1.5-3L12 8l2 3 2.5 1M12 8v6l3 3v4M12 14l-1.5 4L8 21' },
  { name: 'Велосипед', d: 'M9.5 16.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0M21.5 16.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0M6 16.5l3.5-7H15l3 7M9.5 9.5l3 7H6M15 9.5l-.7-2.5H17M8 7h3' },
  { name: 'Плавание', d: 'M3 16c1.5 0 1.5 1 3 1s1.5-1 3-1 1.5 1 3 1 1.5-1 3-1 1.5 1 3 1 1.5-1 3-1M3 20c1.5 0 1.5 1 3 1s1.5-1 3-1 1.5 1 3 1 1.5-1 3-1 1.5 1 3 1 1.5-1 3-1M6 13l5-3-2.5-3.5L13 5M11 10l3.5 3M19.5 9.5a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0' },
  { name: 'Йога', d: 'M13.5 4.5a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0M12 9v5M12 9l-3 2.5-4 3M12 9l3 2.5 4 3M12 14c-2 3-5 4-8 5h16c-3-1-6-2-8-5' },
  { name: 'Игра', d: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 3v18M3 12h18M5.6 5.6c3.5 3.5 3.5 9.3 0 12.8M18.4 5.6c-3.5 3.5-3.5 9.3 0 12.8' },
];
const OTHER = 'Другое';
/** The name of a workout recorded with nothing picked: «just trained». */
const PLAIN = 'Тренировка';
const kindIcon = (title: string) => KINDS.find((k) => k.name === title)?.d ?? DUMBBELL;

const dayText = (d: string) => `${d === today() ? 'Сегодня' : d === addDays(today(), -1) ? 'Вчера' : WD_CAP[diffDays(d, weekStart(d))]}, ${dayMonth(d)}`;
/** «40 мин · 2 упражнения»; nothing filled in: «без программы». */
export const freeSub = (w: Workout) => {
  const n = w.exercises.length;
  return [w.durationMin ? `${w.durationMin} мин` : null, n ? `${n} ${plural(n, ['упражнение', 'упражнения', 'упражнений'])}` : null].filter(Boolean).join(' · ') || 'без программы';
};

/**
 * «Записать тренировку»: a workout outside the program (a run, a session with a friend…) on any day up to today.
 * «Записать» works at once; what it was, the length, a note and exercises are all optional.
 */
export function FreeNewScreen({ date, back }: { date?: string; back?: string }) {
  return <FreeForm date={isDayStr(date) && date <= today() ? date : today()} onDone={() => backTo(`#/${back || 'log'}`)} />;
}

/** The form, for a new one or (`w`) to edit a recorded one. */
export function FreeForm({ w, date, onDone }: { w?: Workout; date: string; onDone: () => void }) {
  const { wide } = useApp();
  const known = !w || w.title === PLAIN || KINDS.some((k) => k.name === w.title);
  const [kind, setKind] = useState<string | null>(!w || w.title === PLAIN ? null : known ? w.title : OTHER);
  const [own, setOwn] = useState(known ? '' : w!.title);
  const [day, setDay] = useState(date);
  const [dur, setDur] = useState(w?.durationMin ? String(w.durationMin) : '');
  const [note, setNote] = useState(w?.note ?? '');
  const [ex, setEx] = useState<DraftEx[]>(() => (w ? toDraft(w) : []));
  const [pick, setPickState] = useState(false);
  const [busy, setBusy] = useState(false);
  const formScroll = useRef(0);
  const setPick = (on: boolean) => {
    if (on) { formScroll.current = getScroll(); setPickState(true); restoreScroll(0); }
    else { setPickState(false); restoreScroll(formScroll.current); }
  };
  const t = today();
  const title = kind === OTHER ? own.trim() || PLAIN : kind ?? PLAIN;

  const save = async () => {
    if (busy) return;
    if (draftBad(ex)) { toast('Проверьте вес и повторы'); return; }
    if (ex.some((e) => e.sets.some((s) => s.w !== '' && s.r === ''))) { toast('Укажите повторы'); return; }
    setBusy(true);
    // a set left blank is not a missed one: there was no plan
    const exercises = draftOut(ex.map((e) => ({ ...e, sets: e.sets.filter((s) => s.r !== '') })), true);
    const body = { free: true, title, date: day, durationMin: Number(dur) || null, note: note.trim() || null, exercises };
    try {
      if (w) await api('PUT', `/workouts/${w.id}`, body);
      else {
        const r = await api<{ workout: Workout }>('POST', '/workouts', body);
        seed(`/workouts/${r.workout.id}`, r);
      }
      invalidate('/workouts');
      toast(w ? 'Сохранено' : 'Тренировка записана');
      onDone();
    } catch (e) { toast(errText(e)); setBusy(false); }
  };

  if (pick) {
    return <Screen className="modal"><ExercisePicker subtitle={title} existing={ex.map((e) => e.exerciseId ?? 0)} onBack={() => setPick(false)} onPick={(e) => {
      setEx((p) => [...p, draftOf(e)]);
      setPick(false);
    }} /></Screen>;
  }

  const bare: React.CSSProperties = { border: 0, background: 'none', outline: 'none', padding: 0, minWidth: 0, fontSize: 17, color: 'var(--ink)' };
  const cta = <button className="btn big blue" style={{ height: 60, width: wide ? 320 : undefined }} onClick={save} aria-busy={busy}>{busy ? <Spinner /> : w ? 'Сохранить' : 'Записать'}</button>;
  return (
    <Screen className={wide ? 'modal' : 'modal fixed-cta'}>
      <div className="col" style={{ gap: 14, maxWidth: wide ? 560 : undefined }}>
        <div><button className="link" onClick={onDone}>‹ Назад</button></div>
        <h1 className="display a-h" style={{ fontSize: 24 }}>{w ? 'Изменить тренировку' : 'Записать тренировку'}</h1>

        <div className="row" style={{ gap: 8 }} role="group" aria-label="День">
          <button className="icon-btn" aria-label="Предыдущий день" onClick={() => setDay(addDays(day, -1))}>‹</button>
          <b className="grow" style={{ textAlign: 'center', fontSize: 17 }}>{dayText(day)}</b>
          <button className="icon-btn" aria-label="Следующий день" disabled={day >= t} style={{ opacity: day >= t ? 0.35 : 1 }} onClick={() => setDay(addDays(day, 1))}>›</button>
        </div>

        <div role="group" aria-label="Что это было" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 8 }}>
          {[...KINDS, { name: OTHER, d: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4' }].map((k) => {
            const on = kind === k.name;
            return (
              <button key={k.name} aria-pressed={on} onClick={() => setKind(on ? null : k.name)} style={{
                height: 78, borderRadius: 18, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 6,
                background: on ? 'var(--hero)' : 'var(--card)', color: on ? 'var(--onHero)' : 'var(--ink)', boxShadow: 'var(--shadow)',
              }}>
                <span style={{ display: 'flex', color: on ? 'inherit' : 'var(--acc)' }}><Icon d={k.d} size={26} /></span>
                <span style={{ fontSize: 12, fontWeight: 800 }}>{k.name}</span>
              </button>
            );
          })}
        </div>
        {kind === OTHER ? <input className="input a-in" aria-label="Название" autoFocus={!w} maxLength={120} placeholder="Название" value={own} onChange={(e) => setOwn(e.target.value)} /> : null}

        <div className="list">
          <label>
            <b className="grow">Длительность</b>
            <input aria-label="Длительность, мин" inputMode="numeric" placeholder="—" value={dur} onChange={(e) => setDur(e.target.value.replace(/\D/g, '').slice(0, 3))}
              style={{ ...bare, width: 56, height: 44, textAlign: 'right', fontWeight: 800 }} />
            <span className="muted">мин</span>
          </label>
          <label>
            <input className="grow" aria-label="Заметка" maxLength={1000} placeholder="Заметка" value={note} onChange={(e) => setNote(e.target.value)} style={{ ...bare, height: 44 }} />
          </label>
        </div>

        {ex.length ? <span className="label">Упражнения</span> : null}
        <DraftList ex={ex} setEx={setEx} onAdd={() => setPick(true)} />
        {wide ? cta : null}
      </div>
      {!wide ? <div className="fixed-bottom">{cta}</div> : null}
    </Screen>
  );
}

/** A day's workout outside the program: a card like the program's one; a tap opens its summary. */
export function FreeCard({ w, from }: { w: Workout; from: string }) {
  return (
    <a href={`#/summary/${w.id}/${from}`} className="card row a-in">
      <span style={{ color: 'var(--acc)', display: 'flex' }}><Icon d={kindIcon(w.title)} size={22} /></span>
      <div className="grow">
        <b className="ell" style={{ display: 'block' }}>{w.title}</b>
        <div className="sub ell" style={{ fontSize: 14 }}>✓ {freeSub(w)}</div>
      </div>
      <span style={{ color: 'var(--acc)', fontWeight: 800 }}>›</span>
    </a>
  );
}

/** A quiet «+ Записать другую тренировку» under a day's workouts (a plain rest day has the button in its own card). */
export function FreeAdd({ date, from }: { date: string; from: string }) {
  if (date > today()) return null;
  return <a className="link" href={`#/free/new/${date}/${from}`} style={{ alignSelf: 'center', fontSize: 15 }}>+ Записать другую тренировку</a>;
}
