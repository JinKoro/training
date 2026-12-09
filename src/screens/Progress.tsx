import { useMemo, useState } from 'react';
import { useApp } from '../app-context';
import { programEnd, programProgress, programSlots, workoutStats } from '../lib/calc';
import { fromDay, plural, today } from '../lib/dates';
import { deloads } from '../lib/load';
import {
  PCT_TABLE, PERIODS, RECORD_RU, allRecords, deltaText, inRange, kgText, mainValue, pctOf, periodRange, sessions, setText, setsPerGroup,
  tonsText, trends, valueText, weeklyVolume, workoutRecords, type Record_, type Session,
} from '../lib/progress';
import { useQuery } from '../lib/query';
import { onBackClick } from '../lib/router';
import type { Program, Workout } from '../lib/types';
import { ErrorBox, Screen, Skeleton } from '../ui';

const SHORT_M = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const shortDate = (d: string) => `${fromDay(d).getDate()} ${SHORT_M[fromDay(d).getMonth()]}`;
const PREV_TEXT = ['к прошлым 4 неделям', 'к прошлым 3 месяцам', 'к прошлым полгода', 'к прошлому году'];
const GOOD = 'var(--goodT)';

/** The period picked on «Прогресс», kept while the app is open (an exercise's screen uses it too). */
let periodIdx = 1;

/** All workouts, for everything worked out here (the journal loads the same list). */
function useAllWorkouts() {
  return useQuery<{ workouts: Workout[] }>('/workouts');
}

function Spark({ values, w = 64, h = 24 }: { values: number[]; w?: number; h?: number }) {
  if (values.length < 2) return <span style={{ width: w, flex: 'none' }} />;
  const lo = Math.min(...values), hi = Math.max(...values);
  const pts = values.map((v, i) => `${((i * w) / (values.length - 1)).toFixed(1)},${(h - 3 - (hi === lo ? (h - 6) / 2 : ((v - lo) / (hi - lo)) * (h - 6))).toFixed(1)}`).join(' ');
  return <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" style={{ flex: 'none', overflow: 'visible' }}><polyline points={pts} fill="none" stroke="var(--chart)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

function Tile({ label, value, note, good }: { label: string; value: string; note: string; good?: boolean }) {
  return (
    <div className="card col a-in" style={{ borderRadius: 20, padding: '12px 14px', gap: 2 }}>
      <span className="sub">{label}</span>
      <b className="display num" style={{ fontSize: 24 }}>{value}</b>
      <span className="sub" style={good ? { color: GOOD } : undefined}>{note}</span>
    </div>
  );
}

const CUP = 'M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4zM17 6h3v2a3 3 0 0 1-3 3M7 6H4v2a3 3 0 0 0 3 3';
const Cup = () => (
  <span style={{ width: 36, height: 36, borderRadius: 12, background: 'var(--pickBg)', color: 'var(--acc)', display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={CUP} /></svg>
  </span>
);

/** «80 кг × 5 · лучший вес» for a record. */
const recordWhat = (r: Record_) => `${setText(r.metric, r.set)} · ${RECORD_RU[r.kind]}`;

/** Журнал › Прогресс: totals for the period, strength, volume by week, sets per body part, latest records. */
export function ProgressBody() {
  const { exById } = useApp();
  const q = useAllWorkouts();
  const [pi, setPi] = useState(periodIdx);
  const pick = (i: number) => { periodIdx = i; setPi(i); };
  const t = today();
  const period = PERIODS[pi];
  const r = periodRange(period.days, t);

  const data = useMemo(() => {
    if (!q.data) return null;
    const all = sessions(q.data.workouts);
    const finished = q.data.workouts.filter((w) => w.status === 'finished');
    const cur = all.filter((s) => inRange(s.date, r.from, r.to));
    const prev = all.filter((s) => inRange(s.date, r.prevFrom, r.prevTo));
    const wIn = finished.filter((w) => inRange(w.date, r.from, r.to));
    const wPrev = finished.filter((w) => inRange(w.date, r.prevFrom, r.prevTo));
    const records = allRecords(all);
    const recIn = records.filter((x) => inRange(x.date, r.from, r.to));
    let D = 0, P = 0;
    for (const w of wIn) { if (w.free) continue; const s = workoutStats(w); D += s.D; P += s.P; } // a workout outside the program has no plan
    return {
      any: finished.length > 0,
      count: wIn.length, countPrev: wPrev.length,
      volume: cur.reduce((a, s) => a + s.volume, 0), volumePrev: prev.reduce((a, s) => a + s.volume, 0),
      recIn, recExercises: new Set(recIn.map((x) => x.key)).size,
      planPct: P ? Math.min(100, Math.round((D / P) * 100)) : null,
      // the five strongest lifts of the period, by their best estimated max
      strength: trends(cur).filter((x) => x.metric === 'kg').map((x) => ({ ...x, best: Math.max(...x.values) })).sort((a, b) => b.best - a.best).slice(0, 5),
      weeks: weeklyVolume(cur, r.weeks),
      groups: setsPerGroup(cur, exById, r.weeks.length),
      latest: records.slice(-3).reverse(),
    };
  }, [q.data, r.from, r.to, r.prevFrom, r.prevTo, exById]); // eslint-disable-line react-hooks/exhaustive-deps

  if (q.error) return <ErrorBox error={q.error} retry={q.reload} />;
  if (!data) return <Skeleton n={4} />;
  if (!data.any) return <div className="empty">Здесь появится прогресс — после первой тренировки</div>;

  const dCount = data.count - data.countPrev;
  const dVol = data.volumePrev > 0 ? Math.round(((data.volume - data.volumePrev) / data.volumePrev) * 100) : null;
  const dl = deloads(data.weeks);
  const gTop = Math.max(16, ...data.groups.map((g) => g.perWeek));
  return (
    <>
      <div className="chips">{PERIODS.map((p, i) => <button key={p.label} className="chip" aria-pressed={pi === i} onClick={() => pick(i)}>{p.label}</button>)}</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
        <Tile label="Тренировок" value={String(data.count)} good={dCount > 0}
          note={data.countPrev === 0 ? period.text : dCount === 0 ? 'столько же, сколько раньше' : `${dCount > 0 ? '+' : '−'}${Math.abs(dCount)} ${PREV_TEXT[pi]}`} />
        <Tile label="Поднято всего" value={tonsText(data.volume)} good={dVol !== null && dVol > 0}
          note={dVol === null ? period.text : `${dVol > 0 ? '+' : dVol < 0 ? '−' : ''}${Math.abs(dVol)}% ${PREV_TEXT[pi]}`} />
        <Tile label="Новых рекордов" value={String(data.recIn.length)}
          note={data.recIn.length ? `в ${data.recExercises} ${plural(data.recExercises, ['упражнении', 'упражнениях', 'упражнениях'])}` : period.text} />
        <Tile label="Выполнено плана" value={data.planPct === null ? '—' : `${data.planPct}%`} note="повторов по плану" />
      </div>

      {data.strength.length ? (
        <section className="card col a-in" style={{ gap: 0, paddingBottom: 6 }}>
          <div className="between" style={{ paddingBottom: 6 }}><b style={{ fontSize: 17 }}>Топ-5 по силе</b><span className="sub">расчётный максимум</span></div>
          {data.strength.map((s) => {
            const best = s.best, d = best - s.values[0];
            const inner = (
              <>
                <div className="grow col" style={{ gap: 0 }}>
                  <b className="ell" style={{ fontSize: 15 }}>{s.name}</b>
                  <span className="sub" style={d > 0 ? { color: GOOD } : undefined}>{s.values.length < 2 ? '1 тренировка' : deltaText('kg', d)}</span>
                </div>
                <Spark values={s.values} />
                <b className="num" style={{ fontSize: 17, minWidth: 66, textAlign: 'right' }}>{kgText(best)}</b>
                {s.exerciseId != null ? <span className="muted">›</span> : null}
              </>
            );
            const st: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 10, minHeight: 56, borderTop: '1px solid var(--line)' };
            return s.exerciseId != null ? <a key={s.key} href={`#/progress/${s.exerciseId}`} style={st}>{inner}</a> : <div key={s.key} style={st}>{inner}</div>;
          })}
        </section>
      ) : null}

      <ValueChart title="Объём по неделям" note="поднято за неделю" kind="bar" fmt={tonsText}
        points={data.weeks.map((v, i) => ({ key: r.weeks[i], label: i === data.weeks.length - 1 ? 'эта неделя' : `неделя с ${shortDate(r.weeks[i])}`, v, muted: dl[i] }))} />

      {data.groups.length ? (
        <section className="card col a-in" style={{ gap: 10 }}>
          <div className="between"><b style={{ fontSize: 17 }}>Подходы на мышцы</b><span className="sub">в неделю</span></div>
          {data.groups.map((g) => (
            <div key={g.group} style={{ display: 'grid', gridTemplateColumns: '78px minmax(0, 1fr) 36px', alignItems: 'center', gap: 10 }}>
              <span style={{ fontWeight: 700, fontSize: 14 }}>{g.name}</span>
              <div style={{ height: 10, borderRadius: 5, background: 'var(--track)', overflow: 'hidden' }}><div className="a-fill" style={{ height: '100%', borderRadius: 5, width: `${Math.round((g.perWeek / gTop) * 100)}%`, background: 'var(--chart)' }} /></div>
              <b className="num" style={{ textAlign: 'right', fontSize: 14 }}>{String(g.perWeek).replace('.', ',')}</b>
            </div>
          ))}
        </section>
      ) : null}

      {data.latest.length ? (
        <>
          <b style={{ fontSize: 17, padding: '4px 2px 0' }}>Последние рекорды</b>
          <div className="list a-in">
            {data.latest.map((x) => {
              const inner = (
                <>
                  <Cup />
                  <div className="grow col" style={{ gap: 0 }}><b style={{ fontSize: 15 }}>{x.name}</b><span className="sub">{recordWhat(x)}{x.metric === 'kg' && x.value ? ` · максимум ${kgText(x.value)}` : ''}</span></div>
                  <span className="sub">{shortDate(x.date)}</span>
                </>
              );
              return x.exerciseId != null ? <a key={`${x.workoutId}-${x.key}`} href={`#/progress/${x.exerciseId}`}>{inner}</a> : <div key={`${x.workoutId}-${x.key}`}>{inner}</div>;
            })}
          </div>
        </>
      ) : null}
    </>
  );
}

export interface ChartPoint { key: string; label: string; v: number; muted?: boolean }

/**
 * A chart whose numbers can be read: the picked bar or point (the latest at first) is named above it with its value,
 * a tap on another picks that one; the top of the scale is written on the chart. Bars start at 0, a line spans the
 * values' range.
 */
export function ValueChart({ title, note, points, fmt, kind, empty }: { title: string; note?: string; points: ChartPoint[]; fmt: (v: number) => string; kind: 'bar' | 'line'; empty?: string }) {
  const [sel, setSel] = useState<number | null>(null);
  const H = 120;
  if (!points.length) return null;
  const i = sel !== null && sel < points.length ? sel : points.length - 1;
  const vals = points.map((p) => p.v);
  const hi = Math.max(...vals), lo = kind === 'bar' ? 0 : Math.min(...vals);
  const y = (v: number) => (hi === lo ? 50 : 100 - ((v - lo) / (hi - lo)) * (kind === 'bar' ? 100 : 84) - (kind === 'bar' ? 0 : 8));
  const x = (k: number) => (points.length === 1 ? 50 : (k + 0.5) * (100 / points.length));
  const cur = points[i];
  return (
    <section className="card col a-in" style={{ gap: 10 }}>
      <div className="between" style={{ alignItems: 'flex-start' }}>
        <div className="col" style={{ gap: 0 }}><b style={{ fontSize: 17 }}>{title}</b>{note ? <span className="sub">{note}</span> : null}</div>
        <div className="col" style={{ gap: 0, alignItems: 'flex-end', flex: 'none', whiteSpace: 'nowrap' }} aria-live="polite">
          <b className="num" style={{ fontSize: 17 }}>{fmt(cur.v)}</b><span className="sub">{cur.label}</span>
        </div>
      </div>
      {points.length < 2 && empty ? <span className="sub">{empty}</span> : (
        <div style={{ position: 'relative', height: H }}>
          <span className="sub" style={{ position: 'absolute', left: 0, top: -2, fontSize: 11 }}>{fmt(hi)}</span>
          {kind === 'line' ? <span className="sub" style={{ position: 'absolute', left: 0, bottom: -2, fontSize: 11 }}>{fmt(lo)}</span> : null}
          <div style={{ position: 'absolute', left: 0, right: 0, top: 14, height: 1, background: 'var(--line)' }} />
          <div style={{ position: 'absolute', inset: '18px 0 0 0' }}>
            {kind === 'line' ? (
              <>
                <svg viewBox="0 0 100 100" preserveAspectRatio="none" width="100%" height="100%" aria-hidden="true" style={{ position: 'absolute', inset: 0, overflow: 'visible' }}>
                  <polyline points={points.map((p, k) => `${x(k)},${y(p.v)}`).join(' ')} fill="none" stroke="var(--chart)" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                </svg>
                {points.map((p, k) => (
                  <span key={p.key} aria-hidden="true" style={{ position: 'absolute', left: `${x(k)}%`, top: `${y(p.v)}%`, width: k === i ? 12 : 6, height: k === i ? 12 : 6, borderRadius: '50%', transform: 'translate(-50%, -50%)', background: k === i ? 'var(--ink)' : 'var(--chart)', border: k === i ? '2px solid var(--card)' : 0 }} />
                ))}
              </>
            ) : (
              <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'flex-end', gap: points.length > 20 ? 2 : 6 }}>
                {points.map((p, k) => (
                  <div key={p.key} className="a-bar" style={{ flex: 1, minWidth: 0, borderRadius: 4, height: p.v ? `${Math.max(3, 100 - y(p.v))}%` : 3, background: k === i ? 'var(--chart)' : !p.v || p.muted ? 'var(--track)' : 'var(--dig)' }} />
                ))}
              </div>
            )}
            {/* tap targets: a column per bar or point */}
            <div style={{ position: 'absolute', inset: 0, display: 'flex' }}>
              {points.map((p, k) => <button key={p.key} aria-label={`${p.label}: ${fmt(p.v)}`} aria-pressed={k === i} onClick={() => setSel(k)} style={{ flex: 1, minWidth: 0, height: '100%', transform: 'none', filter: 'none' }} />)}
            </div>
          </div>
        </div>
      )}
      {points.length >= 2 ? <div className="between sub"><span>{points[0].label}</span><span>{points[points.length - 1].label}</span></div> : null}
    </section>
  );
}

const kgFull = (v: number) => `${Math.round(v).toLocaleString('ru-RU')} кг`;

/** One exercise: the best number with its trend, records, working weights from the max. */
export function ExerciseProgressScreen({ id }: { id: number }) {
  const { exById } = useApp();
  const q = useAllWorkouts();
  const ex = exById.get(id);
  const period = PERIODS[periodIdx];
  const r = periodRange(period.days, today());
  const list = useMemo(() => (q.data ? sessions(q.data.workouts).filter((s) => s.exerciseId === id) : null), [q.data, id]);
  const back = <a className="link" href="#/log/progress" onClick={onBackClick}>‹ Назад</a>;
  if (q.error) return <Screen className="modal">{back}<ErrorBox error={q.error} retry={q.reload} /></Screen>;
  if (!list) return <Screen className="modal">{back}<Skeleton n={4} /></Screen>;
  const name = ex?.name ?? list[list.length - 1]?.name ?? 'Упражнение';
  if (!list.length) return <Screen className="modal">{back}<h1 className="display a-h" style={{ fontSize: 26 }}>{name}</h1><div className="empty">Это упражнение ещё не делали</div></Screen>;

  const metric = list[list.length - 1].metric;
  const vals = list.map((s) => ({ s, v: mainValue(s) })).filter((x): x is { s: Session; v: number } => x.v !== null);
  const best = vals.reduce<{ s: Session; v: number } | null>((a, x) => (!a || x.v > a.v ? x : a), null);
  const inPeriod = vals.filter((x) => inRange(x.s.date, r.from, r.to));
  const delta = inPeriod.length >= 2 ? Math.max(...inPeriod.map((x) => x.v)) - inPeriod[0].v : null;
  // the chart: the period, or everything when the period has too little
  const ofPeriod = list.filter((s) => inRange(s.date, r.from, r.to));
  const scope = ofPeriod.length >= 2 ? ofPeriod : list;
  const pts = (f: (s: Session) => number | null) => scope.map((s) => ({ key: `${s.workoutId}`, label: shortDate(s.date), v: f(s) })).filter((p): p is ChartPoint => p.v !== null && p.v > 0);
  const scopeNote = scope === ofPeriod ? period.text : 'все тренировки';
  const heroLabel = metric === 'kg' ? 'Расчётный максимум' : metric === 'time' ? 'Лучшее время' : 'Больше всего повторов';
  const withMax = list.filter((s) => s.e1rm !== null);
  const maxS = withMax.reduce<Session | null>((a, s) => (!a || s.e1rm! > a.e1rm! ? s : a), null);
  const topS = list.filter((s) => s.top).reduce<Session | null>((a, s) => (!a || s.top!.weight! > a.top!.weight! || (s.top!.weight === a.top!.weight && s.top!.reps > a.top!.reps) ? s : a), null);
  const mostS = list.reduce<Session | null>((a, s) => (!a || s.most!.reps > a.most!.reps || (s.most!.reps === a.most!.reps && (s.most!.weight ?? 0) > (a.most!.weight ?? 0)) ? s : a), null);
  const volS = list.reduce<Session | null>((a, s) => (!a || s.volume > a.volume ? s : a), null);
  const tiles: { label: string; value: string; note: string }[] = metric === 'kg' ? [
    ...(maxS ? [{ label: 'Максимум (расчёт)', value: kgText(maxS.e1rm!), note: `из ${setText('kg', maxS.e1rmSet!)}` }] : []),
    ...(topS ? [{ label: 'Лучший вес', value: kgText(topS.top!.weight!), note: `× ${topS.top!.reps} · ${shortDate(topS.date)}` }] : []),
    ...(mostS ? [{ label: 'Больше всего повторов', value: setText('kg', mostS.most!), note: shortDate(mostS.date) }] : []),
    ...(volS && volS.volume ? [{ label: 'Объём за тренировку', value: `${Math.round(volS.volume).toLocaleString('ru-RU')} кг`, note: `${volS.sets.length} ${plural(volS.sets.length, ['подход', 'подхода', 'подходов'])} · ${shortDate(volS.date)}` }] : []),
  ] : [
    ...(mostS ? [{ label: metric === 'time' ? 'Лучшее время' : 'Больше всего повторов', value: valueText(metric, mostS.most!.reps), note: shortDate(mostS.date) }] : []),
    { label: 'Тренировок', value: String(list.length), note: `с ${shortDate(list[0].date)}` },
  ];

  return (
    <Screen className="modal">
      {back}
      <h1 className="display a-h" style={{ fontSize: 26 }}>{name}</h1>
      {best ? (
        <section className="col a-in" style={{ background: 'var(--hero)', color: '#fff', borderRadius: 22, padding: 16, gap: 10 }}>
          <div className="between" style={{ alignItems: 'flex-start' }}>
            <div className="col" style={{ gap: 0 }}>
              <span style={{ fontSize: 14, fontWeight: 700, opacity: 0.9 }}>{heroLabel}</span>
              <b className="display num" style={{ fontSize: 40, lineHeight: 1.1 }}>{valueText(metric, best.v)}</b>
              {delta !== null ? <span style={{ fontSize: 14, fontWeight: 700 }}>{deltaText(metric, delta)} {period.text}</span> : null}
            </div>
            <span style={{ background: 'rgba(255,255,255,.2)', borderRadius: 10, padding: '4px 9px', fontSize: 13, fontWeight: 800, whiteSpace: 'nowrap' }}>рекорд · {shortDate(best.s.date)}</span>
          </div>
        </section>
      ) : null}
      {scope.length < 2 ? <div className="card sub a-in" style={{ fontWeight: 600 }}>Графики появятся после второй тренировки</div> : metric === 'kg' ? (
        <>
          <ValueChart title="Вес" note={`самый тяжёлый подход · ${scopeNote}`} kind="line" fmt={kgText} points={pts((x) => x.top?.weight ?? null)} />
          <ValueChart title="Объём" note={`поднято за тренировку · ${scopeNote}`} kind="bar" fmt={kgFull} points={pts((x) => x.volume)} />
        </>
      ) : (
        <ValueChart title={metric === 'time' ? 'Время' : 'Повторы'} note={`лучший подход · ${scopeNote}`} kind="line" fmt={(v) => valueText(metric, v)} points={pts((x) => x.most?.reps ?? null)} />
      )}

      <b style={{ fontSize: 17, padding: '4px 2px 0' }}>Рекорды</b>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
        {tiles.map((x) => <div key={x.label} className="card col a-in" style={{ borderRadius: 20, padding: '12px 14px', gap: 2 }}><span className="sub">{x.label}</span><b className="display num" style={{ fontSize: 20 }}>{x.value}</b><span className="sub">{x.note}</span></div>)}
      </div>

      {maxS ? (
        <section className="card col a-in" style={{ gap: 4 }}>
          <b style={{ fontSize: 17, paddingBottom: 4 }}>Рабочие веса от максимума</b>
          <div className="sub" style={{ display: 'grid', gridTemplateColumns: '72px minmax(0, 1fr) 80px', padding: '0 4px' }}><span>% от макс.</span><span style={{ textAlign: 'center' }}>повторов</span><span style={{ textAlign: 'right' }}>вес</span></div>
          {PCT_TABLE.map(([p, reps]) => (
            <div key={p} style={{ display: 'grid', gridTemplateColumns: '72px minmax(0, 1fr) 80px', alignItems: 'center', minHeight: 40, padding: '0 4px', borderTop: '1px solid var(--line)' }}>
              <span style={{ fontWeight: 700 }}>{p}%</span><span style={{ textAlign: 'center', fontWeight: 600 }}>{reps}</span><b className="num" style={{ textAlign: 'right' }}>{kgText(pctOf(maxS.e1rm!, p))}</b>
            </div>
          ))}
          <span className="sub" style={{ fontWeight: 600, paddingTop: 4 }}>Округлено до 2,5 кг</span>
        </section>
      ) : null}
    </Screen>
  );
}

/** «Новые рекорды» in a workout's summary: what this workout did better than every one before it. */
export function WorkoutRecords({ w }: { w: Workout }) {
  const q = useAllWorkouts();
  const recs = useMemo(() => (q.data ? workoutRecords(w, q.data.workouts) : []), [q.data, w]);
  if (!recs.length) return null;
  return (
    <section className="card col a-in" style={{ gap: 0, paddingBottom: 6 }}>
      <div className="row" style={{ paddingBottom: 8 }}><Cup /><b style={{ fontSize: 17 }}>{recs.length === 1 ? 'Новый рекорд' : 'Новые рекорды'}</b></div>
      {recs.map((x) => {
        const up = x.value !== null && x.before !== null && x.value > x.before;
        const inner = (
          <>
            <div className="grow col" style={{ gap: 0 }}><b style={{ fontSize: 15 }}>{x.name}</b><span className="sub">{setText(x.metric, x.set)} — {RECORD_RU[x.kind]}</span></div>
            {x.value !== null ? (
              <div className="col" style={{ gap: 0, alignItems: 'flex-end' }}>
                <b className="num" style={{ fontSize: 15 }}>{valueText(x.metric, x.value)}</b>
                {up ? <span className="sub" style={{ color: GOOD }}>{x.metric === 'kg' ? 'максимум ' : ''}{deltaText(x.metric, x.value! - x.before!)}</span> : null}
              </div>
            ) : null}
            {x.exerciseId != null ? <span className="muted">›</span> : null}
          </>
        );
        const st: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 10, minHeight: 58, borderTop: '1px solid var(--line)' };
        return x.exerciseId != null ? <a key={x.key} href={`#/progress/${x.exerciseId}`} style={st}>{inner}</a> : <div key={x.key} style={st}>{inner}</div>;
      })}
    </section>
  );
}

/** A program's «Итоги»: workouts done so far, sets done, and how the max of each lift moved since the start. */
export function ProgramResults({ p }: { p: Program }) {
  const q = useQuery<{ workouts: Workout[] }>(`/workouts?from=${p.startDate}&to=${programEnd(p)}`);
  const t = today();
  if (q.error) return <ErrorBox error={q.error} retry={q.reload} />;
  if (!q.data) return <Skeleton n={2} />;
  const ws = q.data.workouts.filter((w) => w.programId === p.id && w.status === 'finished');
  const pr = programProgress(p, t);
  // of the whole program, as on «Идёт сейчас»: program days with a finished workout out of all its training days
  const slots = programSlots(p);
  const done = slots.filter((s) => ws.some((w) => w.week === s.week && w.weekday === s.weekday)).length;
  if (!ws.length) return <div className="empty">{pr.started ? 'Итоги появятся после первой тренировки' : 'Программа ещё не началась'}</div>;
  let sd = 0, st = 0;
  for (const w of ws) { const s = workoutStats(w); sd += s.done; st += s.total; }
  const pct = slots.length ? Math.min(100, Math.round((done / slots.length) * 100)) : 0;
  const C = 2 * Math.PI * 40;
  // the five lifts that grew most since the start (by %); ones done once, with nothing to compare, go last
  const lifts = trends(sessions(ws)).filter((x) => x.metric === 'kg').map((l) => {
    const first = l.values[0], now = Math.max(...l.values);
    return { ...l, first, now, g: l.values.length >= 2 ? Math.round(((now - first) / first) * 100) : null };
  }).sort((a, b) => (b.g ?? -Infinity) - (a.g ?? -Infinity)).slice(0, 5);
  return (
    <>
      <section className="card row a-in" style={{ gap: 16, padding: 16 }}>
        <svg width="96" height="96" viewBox="0 0 96 96" role="img" aria-label={`Сделано ${done} из ${slots.length} тренировок программы, ${pct}%`} style={{ flex: 'none' }}>
          <circle cx="48" cy="48" r="40" fill="none" stroke="var(--track)" strokeWidth="10" />
          <circle cx="48" cy="48" r="40" fill="none" stroke="var(--chart)" strokeWidth="10" strokeLinecap="round" strokeDasharray={`${(C * pct) / 100} ${C}`} transform="rotate(-90 48 48)" />
          <text x="48" y="54" textAnchor="middle" fontSize="20" fontWeight="800" fill="var(--ink)" fontFamily="var(--display)">{pct}%</text>
        </svg>
        <div className="grow col" style={{ gap: 4 }}>
          <b style={{ fontSize: 17 }}>{pr.finished ? `Программа пройдена · ${p.weeks} нед.` : `Неделя ${pr.currentWeek} из ${p.weeks}`}</b>
          <span style={{ fontSize: 14, fontWeight: 600 }}>{done} из {slots.length} {plural(slots.length, ['тренировки', 'тренировок', 'тренировок'])}</span>
          {st ? <span style={{ fontSize: 14, fontWeight: 700, color: GOOD }}>Подходы выполнены на {Math.round((sd / st) * 100)}%</span> : null}
        </div>
      </section>
      {lifts.length ? (
        <section className="card col a-in" style={{ gap: 0, paddingBottom: 6 }}>
          <div className="between" style={{ paddingBottom: 6 }}><b style={{ fontSize: 17 }}>Топ-5 по прибавке</b><span className="sub">старт → сейчас</span></div>
          {lifts.map((l) => {
            const { first, now, g } = l;
            const inner = (
              <>
                <div className="grow col" style={{ gap: 0 }}>
                  <b className="ell" style={{ fontSize: 15 }}>{l.name}</b>
                  <span className="sub" style={{ fontWeight: 600 }}>{g === null ? `максимум ${kgText(first)}` : `максимум ${kgText(first).replace(' кг', '')} → ${kgText(now)}`}</span>
                </div>
                {g !== null ? <span style={{ borderRadius: 10, padding: '4px 9px', fontSize: 14, fontWeight: 800, whiteSpace: 'nowrap', background: g > 0 ? 'color-mix(in srgb, var(--good) 16%, transparent)' : 'var(--btn)', color: g > 0 ? GOOD : 'var(--muted)' }}>{g > 0 ? '+' : g < 0 ? '−' : ''}{Math.abs(g)}%</span> : null}
                {l.exerciseId != null ? <span className="muted">›</span> : null}
              </>
            );
            const s: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 10, minHeight: 56, borderTop: '1px solid var(--line)' };
            return l.exerciseId != null ? <a key={l.key} href={`#/progress/${l.exerciseId}`} style={s}>{inner}</a> : <div key={l.key} style={s}>{inner}</div>;
          })}
        </section>
      ) : null}
    </>
  );
}
