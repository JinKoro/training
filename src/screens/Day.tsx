import { useState } from 'react';
import { useApp } from '../app-context';
import { api } from '../lib/api';
import { activeProgram, DEFAULT_REST, schemeText, dayTitle, exerciseSubtitle, mmss, plannedOpen, planMinutes, planRows, programWeek, setWeights, showKg, slotDone, workoutFromPlan } from '../lib/calc';
import { addDays, diffDays, isDayStr, plural, today, WD_CAP, weekStart } from '../lib/dates';
import { invalidate, seed, useQuery } from '../lib/query';
import { go } from '../lib/router';
import type { Workout } from '../lib/types';
import { ExerciseArt } from '../art';
import { errText, Screen, Sheet, Skeleton, Spinner, toast } from '../ui';
import { ExerciseInfo } from './Exercises';

export function DayScreen({ date }: { date?: string }) {
  const { programs, exById, wide } = useApp();
  const d = isDayStr(date) ? date : today();
  const program = activeProgram(programs);
  // The whole week, to know which program days were already trained (possibly on another date).
  const wq = useQuery<{ workouts: Workout[] }>(`/workouts?from=${weekStart(d)}&to=${addDays(weekStart(d), 6)}`);
  // which start is running: 'day' (the day's own session) or a program weekday of «Другие тренировки недели»
  const [busy, setBusy] = useState<'day' | number | null>(null);
  const [showOthers, setShowOthers] = useState(false);
  /** Exercise shown in the info sheet (tap on a card); the day screen stays under it. */
  const [info, setInfo] = useState<number | null>(null);
  const weekOffset = Math.round(diffDays(weekStart(d), weekStart(today())) / 7);
  const wdName = WD_CAP[diffDays(d, weekStart(d))];

  if (!wq.data) return <Screen><Skeleton n={4} /></Screen>;
  const weekWorkouts = wq.data.workouts;
  const existing = weekWorkouts.find((w) => !w.free && w.date === d); // the program one (workouts outside the program don't take the day)
  const planned = plannedOpen(program, d, weekWorkouts);
  // Any not-yet-trained session of this program week can be done today instead of its own day.
  const pWeek = program ? programWeek(program, d) : null;
  const others = program && pWeek !== null && !existing && d <= today()
    ? program.weekdays.filter((wd) => wd !== planned?.weekday && planRows(program, pWeek, wd).length && !slotDone(program, pWeek, wd, weekWorkouts))
      .map((wd) => ({ wd, rows: planRows(program, pWeek, wd), title: dayTitle(planRows(program, pWeek, wd), exById, WD_CAP[wd]) }))
    : [];
  const startOther = async (wd: number, t: string) => {
    if (busy !== null || !program || pWeek === null) return;
    setBusy(wd);
    try {
      const { workout } = await api<{ workout: Workout }>('POST', '/workouts', workoutFromPlan(program, pWeek, wd, d, exById, t));
      seed(`/workouts/${workout.id}`, { workout }); // the workout screen opens with it, no second request
      invalidate('/workouts?'); // the lists; the new workout itself is fresh
      go('workout', workout.id);
    } catch (e) { toast(errText(e)); setBusy(null); }
  };
  const othersList = (
    <div className="col" style={{ gap: 8 }}>
      {others.map((o) => (
        <div key={o.wd} className="card row a-in" style={{ borderRadius: 20, padding: '10px 12px' }}>
          <div className="grow" style={{ minWidth: 0 }}>
            <b>{o.title}</b>
            <div className="sub">{WD_CAP[o.wd]} · {o.rows.length} {plural(o.rows.length, ['упражнение', 'упражнения', 'упражнений'])}</div>
          </div>
          {/* only the pressed one shows progress; the others just ignore taps meanwhile */}
          <button className="btn small blue" aria-busy={busy === o.wd} onClick={() => void startOther(o.wd, o.title)} style={{ minWidth: 92 }}>{busy === o.wd ? <Spinner /> : 'Начать'}</button>
        </div>
      ))}
    </div>
  );
  const rows = planned?.rows ?? [];
  const title = dayTitle(rows, exById, wdName);
  const sets = rows.reduce((a, r) => a + r.sets, 0);
  const minutes = planMinutes(rows, exById);
  // A later day only shows its plan: the workout starts on its day (or is moved to today from the week).
  const later = d > today() && !existing;

  const start = async () => {
    if (busy !== null) return;
    if (existing) { go(existing.status === 'finished' ? 'summary' : 'workout', existing.id); return; }
    if (!program || !planned) return;
    setBusy('day');
    try {
      const { workout } = await api<{ workout: Workout }>('POST', '/workouts', workoutFromPlan(program, planned.week, planned.weekday, d, exById, title));
      seed(`/workouts/${workout.id}`, { workout });
      invalidate('/workouts?'); // the lists; the new workout itself is fresh
      go('workout', workout.id);
    } catch (e) { toast(errText(e)); setBusy(null); }
  };

  return (
    <Screen className={later ? undefined : 'fixed-cta'}>
      <div className="between">
        <a className="link" href={wide ? '#/workouts' : `#/week/${weekOffset}`}>‹ {wide ? 'Тренировки' : 'Неделя'}</a>
        {program ? <a className="link" href={`#/program/${program.id}/edit`}>Изменить</a> : null}
      </div>
      {/* Desktop: the main action sits in the header row, not floating under the list. */}
      <div className="between" style={{ alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <div>
          <div className="muted" style={{ fontSize: 14, fontWeight: 700 }}>{wdName}{planned ? ` · неделя ${planned.week} программы` : ''}</div>
          <h1 className="display a-h" style={{ fontSize: 24 }}>{planned ? title : 'Тренировки нет'}</h1>
        </div>
        {wide && planned && rows.length && !later ? <button className="btn blue" style={{ height: 48, borderRadius: 18 }} onClick={start} aria-busy={busy === 'day'}>{busy === 'day' ? <Spinner /> : existing ? (existing.status === 'finished' ? 'Итог ›' : 'Продолжить') : 'Начать тренировку'}</button> : null}
      </div>
      {planned && rows.length ? (
        <>
          <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
            {[`${rows.length} ${plural(rows.length, ['упражнение', 'упражнения', 'упражнений'])}`, `${sets} ${plural(sets, ['подход', 'подхода', 'подходов'])}`, `~ ${minutes} мин`].map((c) => (
              <span key={c} style={{ background: 'var(--card)', borderRadius: 10, padding: '6px 10px', fontSize: 13, fontWeight: 800 }}>{c}</span>
            ))}
          </div>
          <div className="col">
            {rows.map((r, i) => {
              const ex = exById.get(r.exerciseId);
              const ws = setWeights(r.kg, r.sets);
              const uniq = [...new Set(ws.map((w) => showKg(w)))];
              const wText = ws.every((w) => w === null) ? '—' : uniq.length === 1 ? `${uniq[0]} × ${r.sets}` : ws.map((w) => showKg(w)).join(' · ');
              const rest = r.rest ?? ex?.rest ?? DEFAULT_REST;
              return (
                <button key={i} className="card col a-in" style={{ gap: 10, padding: 12, borderRadius: 22, width: '100%', textAlign: 'left', color: 'var(--ink)' }} onClick={() => setInfo(r.exerciseId)} aria-label={`Об упражнении: ${ex?.name ?? 'Упражнение'}`}>
                  <div className="row">
                    <ExerciseArt kind={ex?.kind} name={ex?.name} size={56} />
                    <div className="grow"><b>{i + 1}. {ex?.name ?? 'Упражнение'}</b><div className="sub">{ex ? exerciseSubtitle(ex) : ''}</div></div>
                    <span className="muted" style={{ fontWeight: 800 }}>›</span>
                  </div>
                  <div className="row" style={{ gap: 6 }}>
                    {(ex?.type === 'time' ? [[schemeText(r, ex.type), 'время', 1], ...(wText !== '—' ? [[wText, 'вес, кг', 1.6]] : []), ...(rest ? [[mmss(rest), 'отдых', 1]] : [])] : [[`${r.sets} × ${r.reps}`, 'подходы', 1], [wText, 'вес, кг', 1.6], [mmss(rest), 'отдых', 1]]).map(([v, l, f]) => (
                      <div key={String(l)} style={{ flex: Number(f), minWidth: 0, background: 'var(--bg)', borderRadius: 10, padding: '6px 8px' }}>
                        <div className="ell" style={{ fontWeight: 800, fontSize: 15 }}>{v}</div>
                        <div className="sub" style={{ fontSize: 12 }}>{l}</div>
                      </div>
                    ))}
                  </div>
                  {r.note ? <div className="sub" style={{ fontSize: 13, overflowWrap: 'anywhere' }}>{r.note}</div> : null}
                </button>
              );
            })}
          </div>
          {others.length ? (
            !showOthers ? <button className="btn sec" style={{ height: 'auto', minHeight: 48, padding: '12px 16px', borderRadius: 18, fontSize: 15, lineHeight: 1.25, textAlign: 'center', alignSelf: wide ? 'flex-start' : 'stretch' }} onClick={() => setShowOthers(true)}>Другие тренировки недели</button>
              : <><span className="label">Другие тренировки этой недели</span>{othersList}</>
          ) : null}
          {later ? <div className="muted" style={{ fontSize: 14, fontWeight: 700, textAlign: 'center' }}>Начать можно в день тренировки</div> : null}
          {!wide && !later ? (
            <div className="fixed-bottom">
              <button className="btn big blue" style={{ height: 60 }} onClick={start} aria-busy={busy === 'day'}>
                {busy === 'day' ? <Spinner /> : existing ? (existing.status === 'finished' ? 'Итог ›' : 'Продолжить') : 'Начать'}
              </button>
            </div>
          ) : null}
        </>
      ) : (
        <>
          {existing ? (
            <button className="card between" style={{ borderRadius: 20, width: '100%' }} onClick={() => go(existing.status === 'finished' ? 'summary' : 'workout', existing.id)}>
              <b>{existing.title}</b><span className="btn sec small" style={{ flex: 'none' }}>{existing.status === 'finished' ? 'Итог' : 'Продолжить'}</span>
            </button>
          ) : (
            <div className="card col" style={{ alignItems: 'flex-start' }}>
              <b>{planned ? 'В этом дне программы пока нет упражнений' : 'По программе в этот день отдых'}</b>
              {!others.length ? <a className="btn small sec" href={program ? `#/program/${program.id}/edit` : '#/program/new'}>{program ? 'Открыть программу' : 'Создать программу'}</a> : null}
            </div>
          )}
          {others.length ? <><span className="label">Можно провести тренировку из программы</span>{othersList}</> : null}
        </>
      )}
      <Sheet open={info !== null} onClose={() => setInfo(null)} label={(info !== null && exById.get(info)?.name) || 'Упражнение'}>
        {info !== null ? <ExerciseInfo e={exById.get(info)} name={exById.get(info)?.name ?? 'Упражнение'} kind={exById.get(info)?.kind ?? null} /> : null}
      </Sheet>
    </Screen>
  );
}
