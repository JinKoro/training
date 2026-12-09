import { useState } from 'react';
import { useApp } from '../app-context';
import { api } from '../lib/api';
import { isDayStr, today } from '../lib/dates';
import { forget, invalidate, seed, useQuery } from '../lib/query';
import { backTo } from '../lib/router';
import type { Workout } from '../lib/types';
import { ErrorBox, Screen, Sheet, Skeleton, Spinner, errText, menuRow, toast } from '../ui';
import { ExercisePicker } from './ExercisePicker';
import { draftBad, draftOf, draftOut, DraftList, shortDate, toDraft, type DraftEx } from './WorkoutEdit';

/** Quick names: a tap fills the name in. */
const NAMES = ['Бег', 'Зал', 'Плавание', 'Велосипед', 'Йога', 'Футбол'];

/**
 * «Записать тренировку»: a workout outside the program (a run, a session with a friend…) on any day up to today.
 * Only the name is needed; length, a note and exercises with their sets are up to you. It never takes a program day.
 * `id` edits a recorded one (with «Удалить»); `date` is the day a new one is for (today if none).
 */
export function FreeWorkoutScreen({ id, date, back }: { id?: number; date?: string; back?: string }) {
  const q = useQuery<{ workout: Workout }>(id ? `/workouts/${id}` : null);
  if (id && q.error) return <Screen className="modal"><ErrorBox error={q.error} retry={q.reload} /></Screen>;
  if (id && !q.data) return <Screen className="modal"><Skeleton n={3} /></Screen>;
  const fallback = `#/${back || 'log'}`; // when the app was opened right here
  return <Screen className="modal"><FreeForm key={id ?? 'new'} w={q.data?.workout} date={isDayStr(date) && date <= today() ? date : today()} onDone={() => backTo(fallback)} /></Screen>;
}

export function FreeForm({ w, date, onDone }: { w?: Workout; date: string; onDone: () => void }) {
  const { wide } = useApp();
  const [title, setTitle] = useState(w?.title ?? '');
  const [day, setDay] = useState(w?.date ?? date);
  const [dur, setDur] = useState(w?.durationMin ? String(w.durationMin) : '');
  const [note, setNote] = useState(w?.note ?? '');
  const [ex, setEx] = useState<DraftEx[]>(() => (w ? toDraft(w) : []));
  const [pick, setPick] = useState(false);
  const [busy, setBusy] = useState(false);
  const [del, setDel] = useState(false);
  const t = today();

  const durBad = dur !== '' && !(/^\d{1,4}$/.test(dur) && Number(dur) >= 1 && Number(dur) <= 1440);
  const invalid = !title.trim() || !isDayStr(day) || day > t || durBad || draftBad(ex);

  const save = async () => {
    if (invalid || busy) return;
    setBusy(true);
    const body = { free: true, title: title.trim(), date: day, durationMin: dur === '' ? null : Number(dur), note: note.trim() || null, exercises: draftOut(ex, true) };
    try {
      if (w) await api('PUT', `/workouts/${w.id}`, body);
      else {
        const r = await api<{ workout: Workout }>('POST', '/workouts', body);
        seed(`/workouts/${r.workout.id}`, r);
      }
      if (w) invalidate(`/workouts/${w.id}`);
      invalidate('/workouts');
      toast(w ? 'Сохранено' : 'Тренировка записана');
      onDone();
    } catch (e) { toast(errText(e)); setBusy(false); }
  };
  const remove = async () => {
    if (!w || busy) return;
    setBusy(true);
    try { await api('DELETE', `/workouts/${w.id}`); forget(`/workouts/${w.id}`); invalidate('/workouts'); toast('Тренировка удалена'); onDone(); }
    catch (e) { toast(errText(e)); setBusy(false); }
  };

  if (pick) {
    return <ExercisePicker subtitle={title.trim() || 'Тренировка'} existing={ex.map((e) => e.exerciseId ?? 0)} onBack={() => setPick(false)} onPick={(e) => {
      setEx((p) => [...p, { ...draftOf(e), sets: [{ w: '', r: '', plannedWeight: null, plannedReps: 0 }] }]);
      setPick(false);
    }} />;
  }

  const saveBtn = <button className="link" onClick={save} disabled={invalid || busy} style={{ color: invalid ? 'var(--muted)' : 'var(--acc)' }}>{busy ? <Spinner /> : 'Сохранить'}</button>;
  return (
    <div className="col" style={{ gap: 14, maxWidth: wide ? 560 : undefined }}>
      <div className="navbar">
        <button className="link" onClick={onDone}>Отмена</button>
        <b>{w ? shortDate(w.date) : 'Записать тренировку'}</b>
        {saveBtn}
      </div>
      <div className="sub" style={{ fontSize: 14 }}>Без программы: пробежка, тренировка с другом… В программе день не займёт.</div>
      <div className="field">
        <label htmlFor="fw-title">Что делали</label>
        <input id="fw-title" className="input" value={title} maxLength={120} placeholder="Например: Бег" onChange={(e) => setTitle(e.target.value)} />
        <div className="chips" role="group" aria-label="Быстрый выбор">
          {NAMES.map((x) => <button key={x} type="button" className="chip" aria-pressed={title.trim() === x} onClick={() => setTitle(x)}>{x}</button>)}
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        <div className="field" style={{ minWidth: 0 }}>
          <label htmlFor="fw-date">Дата</label>
          <input id="fw-date" type="date" className="input" value={day} max={t} aria-invalid={!isDayStr(day) || day > t} onChange={(e) => setDay(e.target.value)} style={{ minWidth: 0 }} />
        </div>
        <div className="field" style={{ minWidth: 0 }}>
          <label htmlFor="fw-dur">Длительность, мин</label>
          <input id="fw-dur" className="input" inputMode="numeric" value={dur} placeholder="—" aria-invalid={durBad} onChange={(e) => setDur(e.target.value.trim())} />
        </div>
      </div>
      <div className="field">
        <label htmlFor="fw-note">Заметка <span className="muted" style={{ fontWeight: 500 }}>· необязательно</span></label>
        <textarea id="fw-note" rows={2} className="input" style={{ height: 'auto', padding: 12, resize: 'vertical' }} maxLength={1000} placeholder="С кем, где, как прошло" value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      <span className="label">Упражнения <span className="muted" style={{ fontWeight: 500 }}>· необязательно</span></span>
      <DraftList ex={ex} setEx={setEx} onAdd={() => setPick(true)} />
      {w ? <button className="btn outline" style={{ color: 'var(--warn)' }} onClick={() => setDel(true)}>Удалить тренировку</button> : null}
      <Sheet open={del} onClose={() => setDel(false)} label="Удалить тренировку">
        <b style={{ fontSize: 18 }}>Удалить тренировку?</b>
        <div className="col" style={{ gap: 0 }}>
          <button disabled={busy} onClick={() => void remove()} style={{ ...menuRow, color: 'var(--warn)' }}>Да, удалить</button>
          <button onClick={() => setDel(false)} style={{ ...menuRow, borderBottom: 0 }}>Нет, оставить</button>
        </div>
      </Sheet>
    </div>
  );
}

/** A day's workout outside the program, as a card of the day: its name, length, exercises; a tap opens it. */
export function FreeCard({ w, from }: { w: Workout; from: string }) {
  const n = w.exercises.length;
  const bits = ['без программы', w.durationMin ? `${w.durationMin} мин` : null, n ? `${n} упр.` : null].filter(Boolean).join(' · ');
  return (
    <a href={`#/free/${w.id}/${from}`} className="card row a-in" style={{ gap: 10 }}>
      <span style={{ color: 'var(--acc)', fontWeight: 800, fontSize: 18, width: 22, textAlign: 'center' }}>✓</span>
      <div className="grow" style={{ minWidth: 0 }}>
        <b className="ell" style={{ display: 'block' }}>{w.title}</b>
        <div className="sub" style={{ fontSize: 14 }}>{bits}</div>
        {w.note ? <div className="sub ell" style={{ fontSize: 13 }}>{w.note}</div> : null}
      </div>
      <span className="muted" style={{ fontWeight: 800 }}>›</span>
    </a>
  );
}

/** «+ Записать тренировку» for a day up to today. */
export function FreeAdd({ date, from }: { date: string; from: string }) {
  if (date > today()) return null;
  return <a className="btn sec" href={`#/free/new/${date}/${from}`} style={{ height: 48, borderRadius: 18, fontSize: 15 }}>+ Записать тренировку</a>;
}
