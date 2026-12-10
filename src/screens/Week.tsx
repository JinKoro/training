import { useMemo, useRef, useState, type ReactNode } from 'react';
import { useApp } from '../app-context';
import { activeProgram, dayTitle, durationMin, fmt, planMinutes, kcal, MEAL_RU, MEALS, weekRange, workoutStats, type DayInfo, programWeek, planRows, slotDone, moveSession, dayState } from '../lib/calc';
import { addDays, dayMonth, diffDays, plural, today, WD_CAP, WD_SHORT, weekDays, weekStart } from '../lib/dates';
import { useDays } from '../lib/hooks';
import { go } from '../lib/router';
import { api } from '../lib/api';
import { invalidate } from '../lib/query';
import type { Program } from '../lib/types';
import type { Exercise, Macros, Workout } from '../lib/types';
import { FoodArt, Icon } from '../art';
import { errText, ErrorBox, MacroBar, NoNormCard, Screen, Skeleton, toast } from '../ui';

import { FreeAdd, FreeCard, FreeStart } from './FreeWorkout';

const MACRO_COLORS = ['var(--chart)', 'var(--warn)', 'var(--good)'];
const MACRO_NAMES = ['Белки', 'Жиры', 'Углеводы'];
const RU_SHORT_LOWER = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];
const FROM_DAY = ['с понедельника', 'со вторника', 'со среды', 'с четверга', 'с пятницы', 'с субботы', 'с воскресенья'];

/** «Перенести» on the week's day panel: where the selected day's session can go, or which sessions can come to it. */
export interface MoveCtl {
  /** The week's days (Mon..Sun) as targets: `ok` = can take the session; `training` = has one (they swap). */
  targets: { date: string; ok: boolean; training: boolean }[];
  canMove: boolean;
  /** Sessions of the week that can be moved to the selected rest day. */
  cands: { k: number; title: string }[];
  busy: boolean;
  moveTo: (k: number) => void;
  bringFrom: (k: number) => void;
}

export const joinDays = (idx: number[]) => {
  const n = idx.map((i) => RU_SHORT_LOWER[i]);
  return n.length <= 1 ? n.join('') : `${n.slice(0, -1).join(', ')} и ${n[n.length - 1]}`;
};

/** The day picked on the week, kept while the app is open: back from a day's plan lands on the same day. */
let lastSel: { start: string; sel: number } | null = null;

export function WeekScreen({ offset }: { offset: number }) {
  const { programs, wide, exById } = useApp();
  const start = addDays(weekStart(today()), offset * 7);
  const days = useMemo(() => weekDays(start), [start]);
  const data = useDays(days);
  const [sel, setSelState] = useState<number | null>(() => (lastSel?.start === start ? lastSel.sel : null));
  const setSel = (k: number | null) => { lastSel = k === null ? null : { start, sel: k }; setSelState(k); };
  const [busy, setBusy] = useState(false);
  const touch = useRef<number | null>(null);
  const setOffset = (o: number) => { setSel(null); go('week', o); };

  if (data.error) return <Screen title="Неделя"><ErrorBox error={data.error} retry={data.reload} /></Screen>;
  if (!data.days) return <Screen title="Неделя"><Skeleton n={4} /></Screen>;

  const empty = offset === 0 && !programs.length && !data.entries.length && !data.workouts.length;
  if (empty) return <EmptyWeek days={data.days} />;

  const ds = data.days;
  const todayIdx = ds.findIndex((d) => d.isToday);
  const selected = sel ?? (todayIdx >= 0 ? todayIdx : 0);

  const left = (
    <>
      <WeekHeader start={start} offset={offset} onOffset={setOffset} />
      <Budget days={ds} offset={offset} />
      {ds[0].noNorm ? <NoNormCard /> : null}
      <Bars days={ds} selected={selected} onSelect={setSel} />
    </>
  );
  // A rest day (today or past) can host any program session of its week that is not trained yet.
  const program = activeProgram(programs);
  const sd = ds[selected];
  const pWeek = program ? programWeek(program, sd.date) : null;
  const canTrain = !sd.workout && !sd.planned && sd.date <= today() && !!program && pWeek !== null
    && program.weekdays.some((wd) => planRows(program, pWeek, wd).length > 0 && !slotDone(program, pWeek, wd, data.workouts));
  const move = program && pWeek !== null
    ? weekMove(program, pWeek, ds, selected, data.workouts, exById, busy, async (days, to) => {
      setBusy(true);
      try {
        await api('PUT', `/programs/${program.id}/schedule`, { week: pWeek, days });
        await invalidate('/programs');
        setSel(to);
      } catch (e) { toast(errText(e)); }
      setBusy(false);
    })
    : undefined;
  const right = <DayPanel d={sd} canTrain={canTrain} move={move} onToday={() => { if (offset) setOffset(0); else setSel(todayIdx); }} />;
  return (
    <Screen title="Неделя">
      <div
        className={wide ? 'cols' : 'col'} style={{ gap: wide ? 28 : 12 }}
        onTouchStart={(e) => { touch.current = e.touches[0].clientX; }}
        onTouchEnd={(e) => {
          if (touch.current === null) return;
          const dx = e.changedTouches[0].clientX - touch.current;
          touch.current = null;
          if (Math.abs(dx) > 50) setOffset(offset + (dx > 0 ? -1 : 1));
        }}
      >
        {wide ? <><div>{left}</div><div>{right}</div></> : <>{left}{right}</>}
      </div>
    </Screen>
  );
}

/**
 * «Перенести»: a not-started session of this program week goes to today or a later day of the same week (a day with
 * its own session swaps with it); a future rest day can take one. Past days and days with a workout stay put.
 */
function weekMove(program: Program, pWeek: number, ds: DayInfo[], sel: number, workouts: Workout[], exById: Map<number, Exercise>, busy: boolean,
  save: (days: (number | null)[], to: number) => void): MoveCtl {
  const t = today();
  const locked = (k: number) => ds[k].date < t || !!ds[k].workout || programWeek(program, ds[k].date) !== pWeek;
  const targets = ds.map((d, k) => ({ date: d.date, ok: k !== sel && !locked(k), training: !!d.planned }));
  const canMove = !!ds[sel].planned && !locked(sel) && targets.some((x) => x.ok);
  const cands = ds[sel].workout || ds[sel].planned || locked(sel) ? [] : ds.flatMap((d, k) => (k !== sel && !locked(k) && d.planned
    ? [{ k, title: dayTitle(d.planned.rows, exById, WD_CAP[k]) }] : []));
  const run = (a: number, b: number, to: number) => { if (!busy) save(moveSession(program, pWeek, workouts, a, b), to); };
  return { targets, canMove, cands, busy, moveTo: (k) => run(sel, k, k), bringFrom: (k) => run(k, sel, sel) };
}

function WeekHeader({ start, offset, onOffset }: { start: string; offset: number; onOffset: (o: number) => void }) {
  return (
    <div className="row" style={{ gap: 8 }}>
      <button className="icon-btn" aria-label="Предыдущая неделя" onClick={() => onOffset(offset - 1)}>‹</button>
      <b className="grow" style={{ textAlign: 'center', fontSize: 17, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}>{weekRange(start)}</b>
      <button className="icon-btn" aria-label="Следующая неделя" onClick={() => onOffset(offset + 1)}>›</button>
      <a className="icon-btn" aria-label="Календарь" href={`#/calendar/${today() >= start && today() <= addDays(start, 6) ? today() : start}`}><Icon d="M4 6h16v14H4zM4 10h16M8 3v4M16 3v4" size={20} /></a>
    </div>
  );
}

function Budget({ days, offset }: { days: DayInfo[]; offset: number }) {
  const B = days.reduce((a, d) => a + kcal(d.norm), 0);
  const eaten = days.reduce((a, d) => a + (d.kcal ?? 0), 0);
  let label: string, big: number, hint: string | null;
  // No calories set: only what was eaten (no budget, no «left», no «over»).
  if (days[0].noNorm) { label = 'Съедено за неделю'; big = eaten; hint = null; }
  else if (offset < 0) {
    label = 'Съедено за неделю'; big = eaten;
    hint = eaten > B ? `Больше бюджета на ${fmt(eaten - B)} ккал из ${fmt(B)}` : `Меньше бюджета на ${fmt(B - eaten)} ккал из ${fmt(B)}`;
  } else if (offset === 0) {
    label = 'Осталось на неделю'; big = B - eaten;
    const ti = days.findIndex((d) => d.isToday);
    const rest = days.slice(ti + 1);
    if (rest.length) {
      const before = days.slice(0, ti).reduce((a, d) => a + (d.kcal ?? 0), 0);
      const tday = days[ti];
      const x = Math.round((B - before - Math.max(tday.kcal ?? 0, kcal(tday.norm))) / rest.length);
      hint = `Съешьте сегодня по плану, и на ${joinDays(rest.map((_, i) => ti + 1 + i))} останется по ${fmt(Math.max(0, x))}`;
    } else hint = null;
  } else {
    label = 'Бюджет на неделю'; big = B;
    const nT = days.filter((d) => d.isTraining).length, nR = 7 - nT;
    const kT = days.find((d) => d.isTraining), kR = days.find((d) => !d.isTraining);
    const parts = [];
    if (nT && kT) parts.push(`${nT} ${plural(nT, ['тренировочный день', 'тренировочных дня', 'тренировочных дней'])} по ${fmt(kcal(kT.norm))}`);
    if (nR && kR) parts.push(`${nR} ${plural(nR, ['день', 'дня', 'дней'])} отдыха по ${fmt(kcal(kR.norm))}`);
    hint = parts.join(' и ');
  }
  return (
    <a className="col a-in" href={`#/week-macros/${offset}`} aria-label="Калории и БЖУ за неделю" style={{ gap: 2 }}>
      <span className="muted" style={{ fontSize: 14, fontWeight: 700 }}>{label}</span>
      <span className="row" style={{ gap: 6, alignItems: 'baseline' }}>
        <span className="display num" style={{ fontSize: 44, letterSpacing: '-.03em' }}>{fmt(big)}</span>
        <span style={{ fontSize: 18 }}>ккал</span><span style={{ color: 'var(--acc)', fontSize: 24, fontWeight: 800 }}>›</span>
      </span>
      {hint ? <span className="muted" style={{ fontSize: 14 }}>{hint}</span> : null}
    </a>
  );
}

function Bars({ days, selected, onSelect }: { days: DayInfo[]; selected: number; onSelect: (i: number) => void }) {
  const scale = Math.max(3000, ...days.map((d) => d.kcal ?? (d.noNorm ? 0 : kcal(d.norm))));
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 6, height: 128 }}>
      {days.map((d, k) => {
        const val = d.isPlan ? (d.noNorm ? 0 : kcal(d.norm)) : d.kcal ?? 0;
        const over = !d.noNorm && !d.isPlan && !d.isToday && dayState(d.kcal ?? 0, kcal(d.norm)) === 'over';
        const isSel = k === selected;
        return (
          <button key={d.date} onClick={() => onSelect(k)} aria-pressed={isSel}
            title={d.isPlan ? (d.noNorm ? WD_SHORT[k] : `${WD_SHORT[k]}: план ${kcal(d.norm)} ккал`) : `${WD_SHORT[k]}: ${d.kcal} ккал`}
            style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-end', gap: 4 }}>
            <i className="a-bar" style={{
              width: '100%', maxWidth: 34, height: Math.max(4, Math.round((val / scale) * 90)), borderRadius: '6px 6px 2px 2px',
              background: d.isPlan ? 'transparent' : over ? 'var(--warn)' : d.isToday ? 'var(--acc)' : 'var(--chart)',
              border: d.isPlan ? '2px dashed var(--track)' : 'none', opacity: d.isPlan || isSel ? 1 : 0.75, boxSizing: 'border-box',
              animationDelay: `${0.15 + k * 0.05}s`,
            }} />
            <span style={{
              fontSize: 13, fontWeight: 800, minWidth: 30, borderRadius: 8, padding: '2px 0',
              background: isSel ? 'var(--acc)' : 'transparent', color: isSel ? 'var(--onAcc)' : d.isToday ? 'var(--acc)' : 'var(--ink)',
            }}>{WD_SHORT[k]}</span>
            <i style={{ width: 6, height: 6, borderRadius: 3, background: d.isTraining ? 'var(--acc)' : 'transparent' }} />
          </button>
        );
      })}
    </div>
  );
}

export function FoodCard({ d, title, meals }: { d: DayInfo; title?: string; meals?: boolean }) {
  const normK = kcal(d.norm);
  const over = !d.noNorm && !d.isPlan && !d.isToday && dayState(d.kcal ?? 0, normK) === 'over';
  const suffix = d.isToday ? 'пока' : d.isPlan ? 'план' : 'итог';
  const eaten: Macros = d.eaten ?? [0, 0, 0];
  return (
    <div className="card col a-in" style={{ gap: 10 }}>
      <div className="between">
        <span className="row" style={{ fontWeight: 800 }}><span style={{ color: 'var(--acc)' }}><Icon d="M3 12h18a9 9 0 0 1-18 0zM8 8c0-2 2-2 2-4M13 8c0-2 2-2 2-4" size={20} /></span>{title ?? `Еда · ${suffix}`}</span>
        <span><b className="display num" style={{ fontSize: 17, color: over ? 'var(--warnT)' : d.isPlan ? 'var(--muted)' : 'var(--ink)' }}>{fmt(d.kcal ?? 0)}</b><span className="muted">{d.noNorm ? ' ккал' : ` / ${fmt(normK)} ккал`}</span></span>
      </div>
      {[0, 1, 2].map((i) => (
        <MacroBar key={i} name={MACRO_NAMES[i]} value={eaten[i]} norm={d.noNorm ? null : d.norm[i]} color={MACRO_COLORS[i]} over={!d.noNorm && !d.isToday && !d.isPlan && eaten[i] - d.norm[i] > 3} />
      ))}
      {meals && d.meals && !d.isPlan ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6 }}>
          {MEALS.map((m) => (
            <div key={m} style={{ background: 'var(--sub)', borderRadius: 10, padding: '6px 8px' }}>
              <div className="sub" style={{ fontSize: 12, fontWeight: 800 }}>{MEAL_RU[m]}</div>
              <b className="num" style={{ fontSize: 14 }}>{fmt(d.mealKcal![m])}</b>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Workout card of a day. `calendar` = the full card (status, then full-width Итог/Изменить, Начать тренировка or
 * Открыть план); the calendar and the week screen use it, `from` says where Итог/Изменить return to.
 */
export function WorkoutCard({ d, calendar, canTrain, from = 'calendar', move }: { d: DayInfo; calendar?: boolean; canTrain?: boolean; from?: 'calendar' | 'week' | 'sport'; move?: MoveCtl }) {
  const { programs, exById } = useApp();
  const [pick, setPick] = useState<null | 'move' | 'here'>(null);
  const program = activeProgram(programs);
  const t = today();
  const w = d.workout;
  const icon = <span style={{ color: 'var(--acc)' }}><Icon d="M3 12h3M18 12h3M6 8v8M18 8v8M9 10v4M15 10v4M9 12h6" size={22} /></span>;
  // No program session on the day (a workout outside the program, if any, has its own card under this one).
  if (!d.workout && !d.planned) {
    if (canTrain) {
      return (
        <a href={`#/day/${d.date}`} className="card row a-in" style={{ gap: 10 }}>
          {icon}
          <b className="grow">Можно провести тренировку из программы</b>
          <span style={{ color: 'var(--acc)', fontWeight: 800 }}>›</span>
        </a>
      );
    }
    if (calendar) {
      const here = move && move.cands.length ? move : null;
      if (d.free.length && !here) return null;
      return (
        <div className="card col a-in" style={{ gap: 12 }}>
          <div className="row">{icon}<div className="grow"><b>{d.free.length ? 'По программе отдых' : 'День отдыха'}</b><div className="sub">{d.free.length ? 'тренировки по программе нет' : 'тренировки нет'}</div></div></div>
          {d.date <= t && !d.free.length ? <a className="btn small ghost" style={{ alignSelf: 'stretch' }} href={`#/free/new/${d.date}/${from}`}>+ Записать тренировку</a> : null}
          {here ? <button className="btn small sec" aria-expanded={pick === 'here'} onClick={() => setPick(pick === 'here' ? null : 'here')}>Перенести сюда тренировку</button> : null}
          {here && pick === 'here' ? (
            <div className="col a-in" style={{ gap: 8, borderTop: '1px solid var(--line)', paddingTop: 12 }}>
              {here.cands.map((o) => (
                <button key={o.k} className="row" disabled={here.busy} onClick={() => here.bringFrom(o.k)} aria-label={`Перенести сюда: ${o.title}`}
                  style={{ background: 'var(--sub)', borderRadius: 16, padding: '10px 12px', textAlign: 'left', width: '100%', color: 'var(--ink)' }}>
                  <span className="grow col" style={{ gap: 2, minWidth: 0 }}><b>{o.title}</b><span className="sub">{WD_CAP[o.k]} · по плану</span></span>
                  <span style={{ color: 'var(--acc)', fontWeight: 800 }}>Сюда</span>
                </button>
              ))}
              <button className="btn small sec" onClick={() => setPick(null)}>Отмена</button>
            </div>
          ) : null}
        </div>
      );
    }
    if (d.free.length) return null;
    return <div className="card row a-in muted" style={{ fontWeight: 700 }}><Icon d="M20 14A8 8 0 1 1 10 4a7 7 0 0 0 10 10z" size={20} />Тренировки нет, день отдыха</div>;
  }
  const dayIdx = diffDays(d.date, weekStart(d.date));
  const title = w?.title ?? (d.planned ? dayTitle(d.planned.rows, exById, WD_CAP[d.planned.weekday]) : 'Тренировка');
  // A session shown on another day than its own (moved, or its own day's was done earlier) says where it came from.
  const movedFrom = !w && d.planned && d.planned.weekday !== dayIdx ? `перенесена ${FROM_DAY[d.planned.weekday]}` : null;
  const canMove = !!(calendar && move?.canMove);
  let sub: string, btn: { text: string; href: string; primary?: boolean } | null = null, btn2: { text: string; href: string } | null = null;
  if (w && w.status === 'finished') {
    const s = workoutStats(w);
    const dur = durationMin(w);
    sub = `✓ выполнено ${s.pct}%${dur ? ` · ${dur} мин` : ''}`;
    // «Итог» opens this workout's summary; its «‹ Назад» returns here
    btn = { text: calendar ? 'Итог' : 'Итог ›', href: `#/summary/${w.id}/${from}` };
    if (calendar) btn2 = { text: 'Изменить', href: `#/workout-edit/${w.id}/${from}` };
  } else if (w) {
    sub = 'идёт тренировка';
    btn = { text: calendar ? 'Продолжить тренировку' : 'Продолжить', href: `#/workout/${w.id}`, primary: true };
  } else if (d.date === t) {
    const rows = d.planned?.rows ?? [];
    sub = `${movedFrom ?? `${rows.length} ${plural(rows.length, ['упражнение', 'упражнения', 'упражнений'])}`} · ~ ${planMinutes(rows, exById)} мин`;
    btn = { text: calendar ? 'Начать тренировку' : 'Начать', href: `#/day/${d.date}`, primary: true };
  } else if (d.date < t) {
    sub = 'пропущена';
    if (!calendar) btn = { text: 'Календарь ›', href: `#/calendar/${d.date}` };
  } else {
    sub = d.planned?.rows.length ? `${movedFrom ?? 'по плану'} · ~ ${planMinutes(d.planned.rows, exById)} мин` : 'по плану';
    // this very session: its exercises with sets, reps and weights (the day screen, without «Начать» before its day)
    btn = { text: calendar ? 'Открыть план' : 'План ›', href: d.planned ? `#/day/${d.date}` : program ? `#/program/${program.id}` : '#/sport' };
  }
  return (
    <div className="card col a-in" style={{ gap: 12 }}>
      <div className="row">
        {icon}
        <div className="grow"><b>{title}</b><div className="sub" style={{ fontSize: 14 }}>{sub}</div></div>
        {!calendar && btn ? <a className={`btn small ${btn.primary ? '' : 'sec'}`} href={btn.href}>{btn.text}</a> : null}
      </div>
      {calendar && (btn || btn2) ? (
        <div className="row">
          {btn ? <a className={`btn small grow ${btn.primary ? '' : 'sec'}`} style={canMove && btn.primary ? { flex: 2 } : undefined} href={btn.href}>{btn.text}</a> : null}
          {btn2 ? <a className="btn small grow outline" href={btn2.href}>{btn2.text}</a> : null}
          {canMove ? <button className="btn small sec grow" aria-expanded={pick === 'move'} onClick={() => setPick(pick === 'move' ? null : 'move')}>Перенести</button> : null}
        </div>
      ) : null}
      {canMove && move && pick === 'move' ? (
        <div className="col a-in" style={{ gap: 10, borderTop: '1px solid var(--line)', paddingTop: 12 }}>
          <b>Перенести на</b>
          <div role="group" aria-label="Перенести на" style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 6 }}>
            {move.targets.map((x, k) => {
              const cur = x.date === d.date;
              return (
                <button key={x.date} disabled={!x.ok || move.busy} onClick={() => move.moveTo(k)}
                  aria-label={`${WD_CAP[k]} ${Number(x.date.slice(8))}${cur ? ', сейчас' : x.training ? ', день тренировки — поменяются местами' : ''}`}
                  style={{
                    height: 58, borderRadius: 12, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 2,
                    background: cur ? 'transparent' : 'var(--sub)', border: cur ? '2px solid var(--acc)' : 0, color: 'var(--ink)',
                    opacity: x.ok || cur ? 1 : 0.35, boxSizing: 'border-box',
                  }}>
                  <span style={{ fontWeight: 800, fontSize: 13 }}>{WD_SHORT[k]}</span>
                  <span className="muted" style={{ fontWeight: 700, fontSize: 13 }}>{Number(x.date.slice(8))}</span>
                  <i style={{ width: 6, height: 6, borderRadius: 3, background: x.training ? 'var(--acc)' : 'transparent' }} />
                </button>
              );
            })}
          </div>
          <button className="btn small sec" onClick={() => setPick(null)}>Отмена</button>
        </div>
      ) : null}
    </div>
  );
}

/** Today on the sport screen: the program's session (if there is one or one can be done), the current program's card (children), what was recorded outside it, and «Записать тренировку». */
export function TodayWorkout({ children }: { children?: ReactNode }) {
  const { programs } = useApp();
  const days = useMemo(() => weekDays(weekStart(today())), []);
  const data = useDays(days);
  const d = data.days?.find((x) => x.isToday);
  if (!d) return <>{children}</>;
  const program = activeProgram(programs);
  const pWeek = program ? programWeek(program, d.date) : null;
  const canTrain = !d.workout && !d.planned && !!program && pWeek !== null
    && program.weekdays.some((wd) => planRows(program, pWeek, wd).length > 0 && !slotDone(program, pWeek, wd, data.workouts));
  return (
    <>
      {d.workout || d.planned || canTrain ? <WorkoutCard d={d} canTrain={canTrain} from="sport" /> : null}
      {children}
      {d.free.map((w) => <FreeCard key={w.id} w={w} from="sport" />)}
      <FreeStart />
    </>
  );
}

function DayPanel({ d, onToday, canTrain, move }: { d: DayInfo; onToday: () => void; canTrain?: boolean; move?: MoveCtl }) {
  return (
    <>
      <div className="between" style={{ gap: 8 }}>
        <div style={{ minWidth: 0 }}>
          <div className="display ell" style={{ fontSize: 17 }}>{d.isToday ? `Сегодня, ${dayMonth(d.date)}` : `${WD_CAP[diffDays(d.date, weekStart(d.date))]}, ${dayMonth(d.date)}`}</div>
          <div className="muted" style={{ fontSize: 14, fontWeight: 700 }}>{d.isTraining ? 'День тренировки' : 'День отдыха'}</div>
        </div>
        {!d.isToday ? <button onClick={onToday} style={{ flex: 'none', border: '1.5px solid color-mix(in srgb, var(--acc) 45%, transparent)', background: 'var(--card)', color: 'var(--acc)', borderRadius: 999, padding: '6px 12px', fontWeight: 800, fontSize: 14 }}>К сегодня</button> : null}
      </div>
      <a href={`#/food/${d.date}`} style={{ display: 'block' }}><FoodCard d={d} /></a>
      <WorkoutCard key={d.date} d={d} canTrain={canTrain} calendar from="week" move={move} />
      {d.free.map((w) => <FreeCard key={w.id} w={w} from="week" />)}
      {d.isTraining || canTrain || d.free.length ? <FreeAdd date={d.date} from="week" /> : null}
    </>
  );
}

function EmptyWeek({ days }: { days: DayInfo[] }) {
  const B = days.reduce((a, d) => a + kcal(d.norm), 0);
  return (
    <Screen title="Неделя">
      <div><b>Неделя 1</b><div className="muted" style={{ fontSize: 14 }}>{weekRange(days[0].date)}</div></div>
      {days[0].noNorm ? <NoNormCard /> : (
        <div className="col" style={{ gap: 2 }}>
          <span className="muted" style={{ fontSize: 14, fontWeight: 700 }}>Бюджет на неделю</span>
          <span><span className="display num" style={{ fontSize: 44 }}>{fmt(B)}</span> <span style={{ fontSize: 18 }}>ккал</span></span>
        </div>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 6, height: 100, alignItems: 'end' }}>
        {WD_SHORT.map((w, i) => (
          <div key={w} className="col" style={{ alignItems: 'center', gap: 4 }}>
            <i className="a-bar" style={{ width: '100%', maxWidth: 34, height: 70, border: '2px dashed var(--track)', borderRadius: '6px 6px 2px 2px', animationDelay: `${0.15 + i * 0.05}s` }} />
            <span style={{ fontSize: 13, fontWeight: 800 }}>{w}</span>
          </div>
        ))}
      </div>
      <div className="a-in col" style={{ background: 'var(--hero)', color: '#fff', borderRadius: 22, padding: 16, gap: 12 }}>
        <span className="display" style={{ fontSize: 20 }}>Плана тренировок пока нет</span>
        <a className="btn a-in" style={{ background: '#fff', color: 'var(--hero)', height: 50, borderRadius: 18 }} href="#/program/new">Создать программу</a>
      </div>
      <a className="card row a-in" href={`#/food/${today()}/add/breakfast`}>
        <FoodArt kind="oat" size={48} />
        <b className="grow">Добавьте первый приём пищи</b>
        <span style={{ color: 'var(--acc)', fontSize: 22, fontWeight: 800 }}>+</span>
      </a>
    </Screen>
  );
}

export function WeekMacrosScreen({ offset }: { offset: number }) {
  const start = addDays(weekStart(today()), offset * 7);
  const days = useMemo(() => weekDays(start), [start]);
  const data = useDays(days);
  const { programs, wide } = useApp();
  const program = activeProgram(programs);
  const weekNo = program ? Math.floor(diffDays(start, program.startDate) / 7) + 1 : null;
  return (
    <Screen title="Баланс БЖУ" className="modal">
      {!wide ? <a className="link" href={`#/week/${offset}`}>‹ Неделя</a> : <a className="link" href={`#/week/${offset}`}>‹ Неделя</a>}
      {!wide ? <h1 className="h1 a-h" style={{ fontSize: 26 }}>Баланс БЖУ</h1> : null}
      <span className="muted" style={{ fontSize: 14 }}>{weekNo && weekNo >= 1 && weekNo <= (program?.weeks ?? 0) ? `Неделя ${weekNo} · ` : ''}{weekRange(start)}</span>
      {data.error ? <ErrorBox error={data.error} retry={data.reload} /> : !data.days ? <Skeleton n={3} /> : (
        <div className={wide ? 'cols' : 'col'} style={wide ? { gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))' } : { gap: 12 }}>
          {[0, 1, 2].map((j) => <MacroWeek key={j} j={j} days={data.days!} />)}
        </div>
      )}
    </Screen>
  );
}

function MacroWeek({ j, days }: { j: number; days: DayInfo[] }) {
  const goal = days.reduce((a, d) => a + d.norm[j], 0);
  const ti = days.findIndex((d) => d.isToday);
  const past = days.filter((d) => !d.isPlan);
  const sum = Math.round(past.reduce((a, d) => a + (d.eaten?.[j] ?? 0), 0));
  const rest = days.filter((d) => d.isPlan);
  const nn = days[0].noNorm;
  let left = 0, line: { text: string; warn: boolean } | null = null;
  if (rest.length && !nn) {
    const before = days.filter((d) => !d.isPlan && !d.isToday).reduce((a, d) => a + (d.eaten?.[j] ?? 0), 0);
    const tday = ti >= 0 ? Math.max(days[ti].eaten?.[j] ?? 0, days[ti].norm[j]) : 0;
    left = Math.max(0, Math.round((goal - before - tday) / rest.length));
    const avgNorm = rest.reduce((a, d) => a + d.norm[j], 0) / rest.length;
    const diff = Math.round(left - avgNorm);
    const pre = (() => { const s = joinDays(rest.map((d) => days.indexOf(d))); return s[0].toUpperCase() + s.slice(1); })();
    line = diff < -5 ? { text: `${pre}: по ${left} г, на ${-diff} г меньше плана — неделя уже сверх плана`, warn: true }
      : diff > 5 ? { text: `${pre}: по ${left} г, можно добрать ${diff} г сверх плана`, warn: false }
        : { text: `${pre}: по ${left} г, ровно по плану`, warn: false };
  }
  const max = 1.1 * Math.max(1, ...days.map((d) => Math.max(d.eaten?.[j] ?? 0, d.norm[j], d.isPlan ? left : 0)));
  return (
    <div className="card col a-in" style={{ gap: 10 }}>
      <div className="between"><b style={{ fontSize: 17 }}>{MACRO_NAMES[j]}</b><span className="muted"><b style={{ color: 'var(--ink)' }}>{fmt(sum)}</b>{nn ? ' г за неделю' : ` из ${fmt(goal)} г за неделю`}</span></div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 6, height: 64, alignItems: 'end' }}>
        {days.map((d, k) => {
          const g = d.isPlan ? left : d.eaten?.[j] ?? 0;
          const over = !nn && !d.isPlan && !d.isToday && g > d.norm[j] + 3;
          return (
            <div key={d.date} style={{ position: 'relative', height: '100%', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}
              title={d.isPlan ? `${WD_SHORT[k]}: план ${left} г` : nn ? `${WD_SHORT[k]}: ${Math.round(g)} г` : `${WD_SHORT[k]}: ${Math.round(g)} из ${d.norm[j]} г`}>
              <i className="a-bar" style={{
                width: '100%', maxWidth: 30, height: Math.round((g / max) * 64), borderRadius: '5px 5px 2px 2px', boxSizing: 'border-box',
                background: d.isPlan ? 'transparent' : d.isToday ? 'var(--acc)' : over ? 'var(--warn)' : 'var(--chart)',
                border: d.isPlan && !nn ? '2px dashed var(--chart)' : 'none', animationDelay: `${0.15 + k * 0.05}s`,
              }} />
              {nn ? null : <i style={{ position: 'absolute', left: 2, right: 2, bottom: Math.round((d.norm[j] / max) * 64), height: 2, background: 'var(--ink)', opacity: 0.7 }} />}
            </div>
          );
        })}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 6, textAlign: 'center' }}>
        {days.map((d, k) => <span key={d.date} style={{ fontSize: 12, fontWeight: 800, color: d.isToday ? 'var(--acc)' : d.isTraining ? 'var(--ink)' : 'var(--muted)' }}>{WD_SHORT[k]}</span>)}
      </div>
      {line ? <span style={{ fontSize: 14, fontWeight: 800, color: line.warn ? 'var(--warnT)' : 'var(--ink)' }}>{line.text}</span> : null}
    </div>
  );
}
