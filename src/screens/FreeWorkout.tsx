import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { useApp } from '../app-context';
import { api } from '../lib/api';
import { addDays, dayMonth, diffDays, fromDay, isDayStr, MONTH_NOM, plural, toDay, today, WD_CAP, WD_SHORT, weekStart } from '../lib/dates';
import { invalidate, seed, useQuery } from '../lib/query';
import { backTo, getScroll, restoreScroll } from '../lib/router';
import type { Workout } from '../lib/types';
import { Icon } from '../art';
import { AmountInput, Screen, Sheet, Spinner, errText, toast } from '../ui';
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

const DEFAULT_MIN = 60, STEP = 5, MAX_MIN = 240, MAX_TYPED = 1440, TICK = 14;

/**
 * Length in minutes: a big number (tap to type any) over a ruler dragged sideways, 5 minutes a step. 0 = not recorded.
 * Only a drag by the user changes the value: the ruler following a typed number must not round it.
 */
function Duration({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  useEffect(() => {
    if (!dragging.current && ref.current) ref.current.scrollLeft = (Math.min(value, MAX_MIN) / STEP) * TICK;
  }, [value]);
  const set = (v: number) => { dragging.current = false; onChange(Math.max(0, Math.min(MAX_MIN, v))); };
  // The drag is done by hand, not by the browser's own scrolling: that one doesn't move under a mouse, nor under a finger in some web views.
  const drag = useRef<{ id: number; x: number; from: number; lastX: number; lastT: number; v: number } | null>(null);
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current || e.button > 0) return;
    dragging.current = true;
    const el = e.currentTarget;
    el.scrollTo({ left: el.scrollLeft }); // stops the glide of the last throw
    try { el.setPointerCapture(e.pointerId); } catch { /* the pointer is already up */ }
    drag.current = { id: e.pointerId, x: e.clientX, from: el.scrollLeft, lastX: e.clientX, lastT: e.timeStamp, v: 0 };
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dt = e.timeStamp - d.lastT;
    if (dt > 0) { d.v = (d.lastX - e.clientX) / dt; d.lastX = e.clientX; d.lastT = e.timeStamp; }
    e.currentTarget.scrollLeft = d.from + d.x - e.clientX;
  };
  const up = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    const el = e.currentTarget, throwPx = e.timeStamp - d.lastT < 60 && Math.abs(d.v) > 0.3 ? d.v * 160 : 0;
    el.scrollTo({ left: Math.round((el.scrollLeft + throwPx) / TICK) * TICK, behavior: 'smooth' }); // onto a mark
  };
  return (
    <div className="card col" style={{ gap: 12, padding: '14px 0 8px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', padding: '0 16px' }}>
        <b>Длительность</b>{value ? null : <span className="muted">не указана</span>}
      </div>
      <div className="row" style={{ justifyContent: 'space-between', padding: '0 16px' }}>
        <button className="btn sec" aria-label="Меньше на 5 минут" style={{ width: 48, height: 48, borderRadius: 16, padding: 0, fontSize: 22 }} onClick={() => set((Math.ceil(value / STEP) - 1) * STEP)}>−</button>
        <AmountInput label="Длительность, мин" value={String(value)} onChange={(v) => { dragging.current = false; onChange(Number(v) || 0); }} unit="мин" size={46} />
        <button className="btn sec" aria-label="Больше на 5 минут" style={{ width: 48, height: 48, borderRadius: 16, padding: 0, fontSize: 22 }} onClick={() => set((Math.floor(value / STEP) + 1) * STEP)}>+</button>
      </div>
      <div className="ruler" aria-hidden="true">
        <div ref={ref} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
          onScroll={(e) => {
            if (!dragging.current) return;
            const v = Math.max(0, Math.min(MAX_MIN, Math.round(e.currentTarget.scrollLeft / TICK) * STEP));
            if (v !== value) onChange(v);
          }}>
          {Array.from({ length: MAX_MIN / STEP + 1 }, (_, i) => <i key={i} data-n={i % 6 ? undefined : i * STEP} />)}
        </div>
      </div>
    </div>
  );
}

/** A month to pick any day up to today from: dots mark the days that already have a workout. */
function DaySheet({ day, onPick, onClose }: { day: string; onPick: (d: string) => void; onClose: () => void }) {
  const t = today();
  const [first, setFirst] = useState(`${day.slice(0, 7)}-01`);
  const a = fromDay(first);
  const days = Array.from({ length: new Date(a.getFullYear(), a.getMonth() + 1, 0).getDate() }, (_, i) => addDays(first, i));
  const { data } = useQuery<{ workouts: Workout[] }>(`/workouts?from=${first}&to=${days[days.length - 1]}`);
  const done = new Set(data?.workouts.map((w) => w.date));
  const shift = (n: number) => setFirst(toDay(new Date(a.getFullYear(), a.getMonth() + n, 1)));
  const last = days[days.length - 1] >= t;
  return (
    <Sheet open onClose={onClose} label="Выбрать день">
      <div className="row" style={{ gap: 8 }}>
        <button className="btn sec" style={{ width: 44, height: 44, borderRadius: 14, padding: 0, fontSize: 20 }} aria-label="Предыдущий месяц" onClick={() => shift(-1)}>‹</button>
        <b className="display grow" style={{ textAlign: 'center', fontSize: 20 }}>{MONTH_NOM[a.getMonth()]} {a.getFullYear()}</b>
        <button className="btn sec" style={{ width: 44, height: 44, borderRadius: 14, padding: 0, fontSize: 20, opacity: last ? 0.35 : 1 }} aria-label="Следующий месяц" disabled={last} onClick={() => shift(1)}>›</button>
      </div>
      {/* always six weeks tall, so the arrows stay in place from month to month */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gridTemplateRows: 'auto repeat(6, 46px)', gap: 4 }}>
        {WD_SHORT.map((w) => <span key={w} className="muted" style={{ textAlign: 'center', fontSize: 13, fontWeight: 800 }}>{w}</span>)}
        {days.map((x, i) => {
          const on = x === day;
          return (
            <button key={x} aria-label={dayMonth(x)} aria-pressed={on} disabled={x > t} onClick={() => onPick(x)} style={{
              gridColumnStart: i ? undefined : diffDays(first, weekStart(first)) + 1, borderRadius: 12, boxSizing: 'border-box',
              display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 3,
              background: on ? 'var(--hero)' : 'var(--sub)', color: on ? 'var(--onHero)' : 'var(--ink)',
              border: `2px solid ${x === t ? 'var(--acc)' : 'transparent'}`, opacity: x > t ? 0.35 : 1,
            }}>
              <b style={{ fontSize: 15, lineHeight: 1 }}>{i + 1}</b>
              <i style={{ width: 6, height: 6, borderRadius: 3, background: done.has(x) ? (on ? 'var(--onHero)' : 'var(--acc)') : 'transparent' }} />
            </button>
          );
        })}
      </div>
    </Sheet>
  );
}

/** The form, for a new one or (`w`) to edit a recorded one. */
export function FreeForm({ w, date, onDone }: { w?: Workout; date: string; onDone: () => void }) {
  const { wide } = useApp();
  const known = !w || w.title === PLAIN || KINDS.some((k) => k.name === w.title);
  const [kind, setKind] = useState<string | null>(!w || w.title === PLAIN ? null : known ? w.title : OTHER);
  const [own, setOwn] = useState(known ? '' : w!.title);
  const [day, setDay] = useState(date);
  const [dur, setDur] = useState(w ? w.durationMin ?? 0 : DEFAULT_MIN);
  const [note, setNote] = useState(w?.note ?? '');
  const [ex, setEx] = useState<DraftEx[]>(() => (w ? toDraft(w) : []));
  const [cal, setCal] = useState(false);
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
    const body = { free: true, title, date: day, durationMin: Math.min(dur, MAX_TYPED) || null, note: note.trim() || null, exercises };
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
          <button className="grow icon-btn" aria-label={`День: ${dayText(day)}. Выбрать в календаре`} onClick={() => setCal(true)} style={{ gap: 8, fontSize: 17 }}>
            <span style={{ color: 'var(--acc)', display: 'flex' }}><Icon d="M4 6h16v14H4zM4 10h16M8 3v4M16 3v4" size={20} /></span>{dayText(day)}
          </button>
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

        <Duration value={dur} onChange={setDur} />
        <div className="list">
          <label>
            <input className="grow" aria-label="Заметка" maxLength={1000} placeholder="Заметка" value={note} onChange={(e) => setNote(e.target.value)} style={{ ...bare, height: 44 }} />
          </label>
        </div>

        {ex.length ? <span className="label">Упражнения</span> : null}
        <DraftList ex={ex} setEx={setEx} onAdd={() => setPick(true)} />
        {wide ? cta : null}
      </div>
      {!wide ? <div className="fixed-bottom">{cta}</div> : null}
      {cal ? <DaySheet day={day} onClose={() => setCal(false)} onPick={(d) => { setDay(d); setCal(false); }} /> : null}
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

/** «Записать тренировку» for today on the sport screen: a row like its other cards. */
export function FreeStart() {
  return (
    <a href={`#/free/new/${today()}/sport`} className="card row a-in">
      <span style={{ color: 'var(--acc)', display: 'flex' }}><Icon d="M12 5v14M5 12h14" size={22} /></span>
      <div className="grow"><b>Записать тренировку</b><div className="sub" style={{ fontSize: 14 }}>бег, зал с другом — вне программы</div></div>
      <span style={{ color: 'var(--acc)', fontWeight: 800 }}>›</span>
    </a>
  );
}

/** A quiet «+ Записать другую тренировку» under a day's workouts (a plain rest day has the button in its own card). */
export function FreeAdd({ date, from }: { date: string; from: string }) {
  if (date > today()) return null;
  return <a className="btn small ghost" href={`#/free/new/${date}/${from}`} style={{ alignSelf: 'stretch' }}>+ Записать тренировку</a>;
}
