import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../app-context';
import { api } from '../lib/api';
import { MEALS, MEAL_RU, entryKcal, entryMacros, fmt, fmt1, fmtG, gramsIn, fmtKcal, kcal, kcal100, kcalTenths, macroLine, sumKcal, sumMacros, weekRange, dayState } from '../lib/calc';
import { addDays, dayMonth, diffDays, fromDay, isDayStr, plural, today, WD_SHORT, weekDays, weekStart } from '../lib/dates';
import { useDays } from '../lib/hooks';
import { go } from '../lib/router';
import { invalidate } from '../lib/query';
import { entryChanged, entryGone, mealGone } from '../lib/added';
import type { Entry, Meal } from '../lib/types';
import { FoodArt, Icon } from '../art';
import { AmountInput, ErrorBox, Screen, Sheet, Skeleton, errText, toast, NoNormCard } from '../ui';
import { OwnMacros, ownCheck, ownOf, resetAdded, type OwnVals } from './FoodAdd';

const COLORS = ['var(--chart)', 'var(--warn)', 'var(--good)'];
const NAMES = ['Белки', 'Жиры', 'Углеводы'];
const amount = (e: Entry) => (e.portions && e.portionName ? `${fmtG(e.portions)} ${e.portionName}` : `${fmtG(e.grams)} г`);
const COPY_ICON = 'M8 8h11v11H8zM5 16V5h11';
const RATIO_ICON = 'M4 8h15M15 4l4 4-4 4M20 16H5M9 12l-4 4 4 4';
const TRASH_ICON = 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3';

async function deleteEntry(e: Entry): Promise<boolean> {
  try { await api('DELETE', `/diary/${e.id}`); entryGone(e.id); invalidate('/diary'); toast(`Удалено: ${e.name}`); return true; } catch (err) { toast(errText(err)); return false; }
}

const OPEN = 72; // width of the revealed trash button
const GAP = 12; // air between the kcal number and the button

const EASE = 'cubic-bezier(.22,.9,.24,1)';

/**
 * Row that slides left: a short swipe reveals a trash button (it fades and grows in with the swipe), a long one
 * (past half the row) deletes at once; the row then slides out and its space collapses.
 * While the finger moves, styles are written straight to the DOM (no React re-render per frame) for smoothness.
 * A tap opens the entry, or closes the row when the button is showing.
 */
export function SwipeToDelete({ children, onDelete, onTap }: { children: React.ReactNode; /** Resolves to false when it could not be deleted: the row comes back. */ onDelete: () => void | Promise<boolean>; onTap: () => void }) {
  const wrap = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLButtonElement>(null);
  const bin = useRef<HTMLButtonElement>(null);
  const icon = useRef<HTMLSpanElement>(null);
  const pos = useRef(0); // current offset, px (<= 0)
  const start = useRef<{ x: number; y: number; base: number; dir: 'h' | 'v' | null; w: number } | null>(null);
  const moved = useRef(false);
  const frame = useRef(0);
  const target = useRef(0); // latest finger position, applied on the next animation frame
  const busy = useRef(false);

  const paint = (x: number, animate: boolean) => {
    pos.current = x;
    const p = Math.min(1, -x / OPEN);
    const t = animate ? `.38s ${EASE}` : '0s';
    if (row.current) { row.current.style.transition = `transform ${t}`; row.current.style.transform = `translate3d(${x}px,0,0)`; }
    if (bin.current) {
      bin.current.style.transition = `opacity ${t}, transform ${t}, width ${t}`;
      bin.current.style.opacity = String(p);
      bin.current.style.transform = `scale(${0.75 + 0.25 * p})`;
      bin.current.style.width = `${Math.max(OPEN, -x - GAP)}px`;
      bin.current.tabIndex = x < 0 ? 0 : -1;
    }
    if (icon.current) { icon.current.style.transition = `transform ${t}`; icon.current.style.transform = `scale(${0.5 + 0.5 * p}) rotate(${(1 - p) * -25}deg)`; }
  };
  const remove = () => {
    if (busy.current) return;
    busy.current = true;
    const el = wrap.current; if (!el) return;
    paint(-el.offsetWidth, true);
    if (bin.current) bin.current.style.opacity = '1';
    setTimeout(() => {
      el.style.height = `${el.offsetHeight}px`;
      requestAnimationFrame(() => { el.style.transition = `height .32s ${EASE}, opacity .32s ${EASE}, margin .32s ${EASE}`; el.style.height = '0px'; el.style.opacity = '0'; });
    }, 260);
    setTimeout(() => {
      void Promise.resolve(onDelete()).then((ok) => {
        if (ok !== false) return;
        busy.current = false;
        el.style.height = ''; el.style.opacity = '';
        paint(0, true);
      });
    }, 600);
  };
  return (
    <div ref={wrap} style={{ position: 'relative', overflow: 'hidden', borderRadius: 12 }}>
      <button ref={bin} aria-label="Удалить" onClick={remove} tabIndex={-1}
        style={{ position: 'absolute', top: 4, right: 0, bottom: 4, width: OPEN, borderRadius: 12, background: 'var(--warn)', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: 0, transform: 'scale(.75)', transformOrigin: 'right center', willChange: 'opacity, transform' }}>
        <span ref={icon} style={{ display: 'inline-flex', transform: 'scale(.5)' }}><Icon d={TRASH_ICON} size={22} /></span>
      </button>
      <button ref={row} className="row" style={{ position: 'relative', width: '100%', minHeight: 48, textAlign: 'left', background: 'var(--card)', touchAction: 'pan-y', willChange: 'transform' }}
        onTouchStart={(ev) => { if (busy.current) return; const t = ev.touches[0]; start.current = { x: t.clientX, y: t.clientY, base: pos.current, dir: null, w: ev.currentTarget.offsetWidth }; target.current = pos.current; moved.current = false; }}
        onTouchMove={(ev) => {
          const s = start.current; if (!s) return;
          const t = ev.touches[0], dx = t.clientX - s.x, dy = t.clientY - s.y;
          if (!s.dir) { if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return; s.dir = Math.abs(dx) > Math.abs(dy) ? 'h' : 'v'; }
          if (s.dir !== 'h') return;
          moved.current = true;
          const raw = s.base + dx;
          const x = raw > 0 ? raw * 0.2 : Math.max(-s.w, raw); // a little rubber band to the right
          target.current = x;
          cancelAnimationFrame(frame.current);
          frame.current = requestAnimationFrame(() => paint(target.current, false));
        }}
        onTouchEnd={() => {
          const s = start.current; start.current = null;
          if (!s || s.dir !== 'h') return;
          cancelAnimationFrame(frame.current);
          const x = target.current;
          if (-x > s.w * 0.5) remove(); else paint(-x > OPEN / 2 ? -(OPEN + GAP) : 0, true);
        }}
        onTouchCancel={() => { start.current = null; moved.current = false; cancelAnimationFrame(frame.current); if (!busy.current) paint(0, true); }}
        onClick={() => { if (moved.current) { moved.current = false; return; } if (pos.current !== 0) paint(0, true); else onTap(); }}>
        {children}
      </button>
    </div>
  );
}

export function FoodScreen({ date }: { date?: string }) {
  const { wide } = useApp();
  const d = isDayStr(date) ? date : today();
  const start = weekStart(d);
  const days = useMemo(() => weekDays(start), [start]);
  const data = useDays(days);
  const [edit, setEdit] = useState<Entry | null>(null);
  const [copy, setCopy] = useState<Meal | null>(null);
  // Meals the person folded on this screen; every meal starts open.
  const [folded, setFolded] = useState<Meal[]>([]);
  useEffect(() => { resetAdded(); }, []);

  if (data.error) return <Screen title="Еда"><ErrorBox error={data.error} retry={data.reload} /></Screen>;
  if (!data.days) return <Screen title="Еда"><Skeleton n={4} /></Screen>;
  const info = data.days.find((x) => x.date === d)!;
  const entries = data.entries.filter((e) => e.date === d);
  const eaten = info.eaten ?? sumMacros(entries.map(entryMacros));
  const eatenK = info.kcal ?? Math.round(sumKcal(entries)), normK = kcal(info.norm);
  const nn = info.noNorm;
  const over = !nn && dayState(eatenK, normK) === 'over';
  const byMeal = (m: Meal) => entries.filter((e) => e.meal === m);

  const sheets = (
    <>
      <EntrySheet entry={edit} onClose={() => setEdit(null)} />
      <CopySheet date={d} meal={copy} entries={copy ? byMeal(copy) : []} onClose={() => setCopy(null)} />
    </>
  );

  const t = today();
  const rel = diffDays(d, t);
  const dayTitle = `${rel === 0 ? 'Сегодня' : rel === -1 ? 'Вчера' : rel === 1 ? 'Завтра' : WD_SHORT[diffDays(d, start)]}, ${dayMonth(d)}`;
  const head = (
    <>
      <div className="row" style={{ gap: 8 }}>
        <a className="icon-btn" aria-label="Предыдущая неделя" href={`#/food/${addDays(d, -7)}`}>‹</a>
        <b className="grow" style={{ textAlign: 'center', fontSize: 17, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}>{weekRange(start)}</b>
        <a className="icon-btn" aria-label="Следующая неделя" href={`#/food/${addDays(d, 7)}`}>›</a>
        <button className="icon-btn" aria-label="Календарь" onClick={() => go('food-calendar', d)}><Icon d="M4 6h16v14H4zM4 10h16M8 3v4M16 3v4" size={20} /></button>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 4 }}>
        {days.map((x, i) => {
          const isSel = x === d, future = x > t;
          return (
            <a key={x} href={`#/food/${x}`} aria-current={isSel ? 'date' : undefined} style={{
              height: 54, borderRadius: 12, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
              background: isSel ? 'var(--acc)' : 'var(--card)', color: isSel ? 'var(--onAcc)' : future ? '#8A857E' : 'var(--ink)',
              border: isSel ? 0 : x === t ? '2px solid #8A857E' : '1px solid var(--cardBorder)', fontWeight: 800,
            }}>
              <span style={{ fontSize: 13 }}>{WD_SHORT[i]}</span><span style={{ fontSize: 15 }}>{fromDay(x).getDate()}</span>
            </a>
          );
        })}
      </div>
      <div className="between" style={{ gap: 8, minHeight: 36 }}>
        <h1 className="display a-h ell" style={{ fontSize: 17, minWidth: 0 }}>{dayTitle}</h1>
        <span className="row" style={{ gap: 8, flex: 'none' }}>
          {rel !== 0 ? <a href={`#/food/${t}`} style={{ flex: 'none', border: '1.5px solid color-mix(in srgb, var(--acc) 45%, transparent)', background: 'var(--card)', color: 'var(--acc)', borderRadius: 999, padding: '6px 12px', fontWeight: 800, fontSize: 14 }}>К сегодня</a> : null}
          <a href="#/food-ratio" aria-label="Пересчёт сырого и готового веса" className="chip" style={{ gap: 6, height: 36, padding: '0 12px' }}><Icon d={RATIO_ICON} size={18} />Вес</a>
        </span>
      </div>
      {nn ? <NoNormCard /> : null}
      <div className="card row a-in" style={{ borderRadius: 22, padding: 14, gap: 16 }}>
        <Ring eaten={eatenK} norm={nn ? 0 : normK} over={over} />
        <div className="col grow" style={{ gap: 9 }}>
          <b style={{ fontSize: 15, color: over ? 'var(--warnT)' : 'var(--ink)' }}>{nn ? 'Съедено за день' : over ? `Больше плана на ${fmt(eatenK - normK)} ккал` : `Осталось ${fmt(normK - eatenK)} ккал`}</b>
          {nn ? null : <span className="sub" style={{ whiteSpace: 'nowrap' }}>{fmt(normK)} · {info.isTraining ? 'тренировка' : 'отдых'}</span>}
          {[0, 1, 2].map((i) => {
            const o = !nn && eaten[i] > info.norm[i] + 3;
            // What is left of the plan (grey «· ещё 44»), or by how much it is over (red «· +8»); nothing when about met.
            const left = info.norm[i] - Math.round(eaten[i]);
            const tail = nn ? null : o ? `· +${-left}` : left > 0 ? `· ещё ${left}` : null;
            return (
              <div key={i} className="col" style={{ gap: 4 }}>
                <div className="between" style={{ fontSize: 14, alignItems: 'baseline' }}><b>{NAMES[i]}</b><span className="num" style={{ color: o ? 'var(--warnT)' : 'var(--ink)', whiteSpace: 'nowrap' }}>{nn ? `${Math.round(eaten[i])} г` : `${Math.round(eaten[i])} / ${info.norm[i]}`}{tail ? <span style={{ fontSize: 12, fontWeight: 700, color: o ? undefined : 'var(--muted)' }}> {tail}</span> : null}</span></div>
                <div className="bar" style={{ height: 7, ...(nn ? { visibility: 'hidden' } : {}) }}><i className="a-fill" style={{ width: `${Math.min(100, (eaten[i] / (info.norm[i] || 1)) * 100)}%`, background: COLORS[i] }} /></div>
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
  const meals = MEALS.map((m) => {
        const list = byMeal(m);
        const mk = sumKcal(list);
        const open = !folded.includes(m);
        const [p, f, c] = sumMacros(list.map(entryMacros));
        return (
          <div key={m} className="card col a-in" style={{ borderRadius: 22, padding: '10px 12px', gap: 0 }}>
            <div className="row">
              <button aria-expanded={open} aria-label={`${MEAL_RU[m]}: ${open ? 'свернуть' : 'показать продукты'}`}
                onClick={() => setFolded(open ? [...folded, m] : folded.filter((x) => x !== m))}
                style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 40, minWidth: 0, textAlign: 'left' }}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--muted)" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
                  style={{ flex: 'none', transition: `transform ${FOLD_MS}ms ${FOLD_EASE}`, transform: `rotate(${open ? 90 : 0}deg)` }}><path d="M9 6l6 6-6 6" /></svg>
                <b style={{ fontSize: 17 }}>{MEAL_RU[m]}</b>
              </button>
              <span className="grow" />
              <span className="muted" style={{ fontWeight: 700 }}>{fmt(mk)} ккал</span>
              <button aria-label="Скопировать приём пищи" disabled={!list.length} onClick={() => setCopy(m)} style={{ width: 40, height: 40, borderRadius: 20, border: '1px solid var(--track)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', opacity: list.length ? 1 : 0.35 }}><Icon d={COPY_ICON} size={18} /></button>
              <a aria-label="Добавить" href={`#/food/${d}/add/${m}`} style={{ width: 40, height: 40, borderRadius: 20, background: 'var(--acc)', color: 'var(--onAcc)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 22, fontWeight: 800 }}>+</a>
            </div>
            <Fold show={!open && !!list.length} pad={14}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
                {([['Б', p, COLORS[0]], ['Ж', f, COLORS[1]], ['У', c, COLORS[2]]] as const).map(([l, g, col]) => (
                  <span key={l} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, fontSize: 14, whiteSpace: 'nowrap' }}>
                    <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: '50%', background: col, flex: 'none' }} />
                    <span className="muted" style={{ fontWeight: 700 }}>{l}</span>
                    <b className="num">{fmt(g)} г</b>
                  </span>
                ))}
              </div>
            </Fold>
            <Fold show={open && !!list.length} pad={8}>
            <div className="col" style={{ gap: 8 }}>
            {list.map((e) => {
              const mm = entryMacros(e);
              return (
                <SwipeToDelete key={e.id} onDelete={() => deleteEntry(e)} onTap={() => setEdit(e)}>
                  <FoodArt kind={e.icon} size={40} />
                  <div className="grow"><div style={{ fontWeight: 700, fontSize: 15 }}>{e.name}</div><div className="sub">{amount(e)} · {e.dishId ? 'своё блюдо' : macroLine(mm)}</div></div>
                  <b style={{ fontSize: 15 }}>{fmt(entryKcal(e))}</b>
                </SwipeToDelete>
              );
            })}
            {list.length ? <a className="btn ghost" href={`#/food/${d}/dish/${m}/from-meal`} style={{ height: 48, borderRadius: 18, fontSize: 15 }}>+ Создать блюдо</a> : null}
            </div>
            </Fold>
          </div>
        );
  });

  // Desktop: the phone day in a capped column, the meals in two columns, the week macros on the right.
  if (wide) {
    return (
      <Screen>
        <div style={{ display: 'flex', gap: 24, alignItems: 'flex-start' }}>
          <section className="col" style={{ flex: '1 1 0', minWidth: 0, maxWidth: 860, gap: 14 }}>
            {head}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 14, alignItems: 'start' }}>{meals}</div>
          </section>
          <aside className="col" style={{ flex: '0 0 320px', minWidth: 0, gap: 16 }}>
            <WeekMacroCard days={data.days} d={d} />
          </aside>
        </div>
        {sheets}
      </Screen>
    );
  }
  return (
    <Screen>
      {head}
      {meals}
      {sheets}
    </Screen>
  );
}

const FOLD_MS = 280;
const FOLD_EASE = 'cubic-bezier(.2,.8,.2,1)';
/** Opens and closes its content smoothly: the row grows from 0 to the content's height. Closed content is hidden once it has shut, and inert. */
function Fold({ show, pad, children }: { show: boolean; pad: number; children: React.ReactNode }) {
  return (
    <div aria-hidden={!show} {...(show ? {} : { inert: '' })}
      style={{ display: 'grid', gridTemplateRows: show ? '1fr' : '0fr', opacity: show ? 1 : 0, visibility: show ? 'visible' : 'hidden',
        transition: `grid-template-rows ${FOLD_MS}ms ${FOLD_EASE}, opacity ${FOLD_MS}ms ease, visibility ${FOLD_MS}ms` }}>
      <div style={{ overflow: 'hidden', minHeight: 0 }}><div style={{ paddingTop: pad }}>{children}</div></div>
    </div>
  );
}

function Ring({ eaten, norm, over }: { eaten: number; norm: number; over: boolean }) {
  const len = 2 * Math.PI * 48;
  const dash = Math.min(1, norm ? eaten / norm : 0) * len;
  return (
    <div style={{ position: 'relative', width: 116, height: 116, flex: 'none' }} aria-label={norm ? `Съедено ${eaten} из ${norm} ккал` : `Съедено ${eaten} ккал`} role="img">
      <svg width="116" height="116" viewBox="0 0 116 116" aria-hidden="true">
        <circle cx="58" cy="58" r="48" fill="none" stroke="var(--track)" strokeWidth="12" />
        {dash > 0 ? <circle cx="58" cy="58" r="48" fill="none" stroke={over ? 'var(--warn)' : 'var(--acc)'} strokeWidth="12" strokeLinecap="round"
          strokeDasharray={`${dash} ${len}`} transform="rotate(-90 58 58)" style={{ transition: 'stroke-dasharray 1.1s cubic-bezier(.2,.8,.2,1)' }} /> : null}
      </svg>
      <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
        <b className="display num" style={{ fontSize: 22 }}>{fmt(eaten)}</b><span className="sub" style={{ fontSize: 12 }}>съедено</span>
      </div>
    </div>
  );
}

function EntrySheet({ entry, onClose }: { entry: Entry | null; onClose: () => void }) {
  const [grams, setGrams] = useState('');
  // «Свои ккал и БЖУ» for this entry only (products, not dishes); an entry that already has own values opens filled in.
  const [ov, setOv] = useState<OwnVals | null>(null);
  useEffect(() => { if (entry) { setGrams(fmtG(entry.grams)); setOv(entry.custom ? ownOf(entry) : null); } }, [entry]);
  if (!entry) return null;
  const g = gramsIn(grams);
  const { vals } = ownCheck(ov);
  // Send `custom` only when it changes something: own values typed, or back to the product's («Как было»).
  const same = !!ov && (Object.keys(ov) as (keyof OwnVals)[]).every((k) => ov[k].trim() === ownOf(entry)[k]);
  const custom = vals ? (entry.custom || !same ? { custom: vals } : {}) : entry.custom ? { custom: null } : {};
  const save = async () => {
    onClose();
    try { entryChanged((await api<{ entry: Entry }>('PATCH', `/diary/${entry.id}`, { grams: g, ...custom })).entry); invalidate('/diary'); } catch (e) { toast(errText(e)); }
  };
  const remove = async () => {
    onClose();
    try { await api('DELETE', `/diary/${entry.id}`); entryGone(entry.id); invalidate('/diary'); } catch (e) { toast(errText(e)); }
  };
  return (
    <AmountSheet name={entry.name} icon={entry.icon} base={entry} dish={!!entry.dishId} grams={grams} setGrams={setGrams} step={50}
      canOwn={!entry.dishId && !!entry.productId /* «Как было» needs the product */} ov={ov} setOv={setOv} ownTag={!!vals && (entry.custom || !same)}
      onSave={() => void save()} onRemove={() => void remove()} removeLabel="Удалить из дневника" onClose={onClose} />
  );
}

/**
 * The sheet of one food with its weight: picture, name and kcal per 100 g, grams −/+, the four tiles for those grams,
 * «Свои ккал и БЖУ», «Сохранить» and a danger button. Used for a diary entry and for a dish ingredient.
 * `base` holds the per-100 g values shown while no (valid) own values are typed.
 */
export function AmountSheet({ name, icon, base, dish, grams, setGrams, step, canOwn, ov, setOv, ownTag, onSave, onRemove, removeLabel, onClose }: {
  name: string; icon: string; base: { protein: number; fat: number; carbs: number; kcal?: number | null }; dish?: boolean;
  grams: string; setGrams: (v: string) => void; step: number; canOwn: boolean; ov: OwnVals | null; setOv: (v: OwnVals | null) => void; ownTag: boolean;
  onSave: () => void; onRemove: () => void; removeLabel: string; onClose: () => void;
}) {
  const g = gramsIn(grams);
  const { ok: ovOk, vals } = ownCheck(ov);
  const eff = vals ? { ...base, ...vals } : base;
  const m = entryMacros({ ...eff, grams: g });
  const tenths = kcalTenths(eff);
  const ok = g >= 0.01 && g <= 5000 && ovOk;
  return (
    <Sheet open onClose={onClose} label={name}>
      <div className="row"><FoodArt kind={icon} size={60} /><div className="grow" style={{ minWidth: 0 }}><b style={{ fontSize: 19 }}>{name}</b><div className="muted" style={{ fontSize: 14 }}>{dish ? 'своё блюдо · ' : ''}{fmtKcal(kcal100(eff), tenths)} ккал на 100 г{ownTag ? ' · свои' : ''}</div></div></div>
      <div style={{ display: 'grid', gridTemplateColumns: '52px 1fr 52px', gap: 10, alignItems: 'center' }}>
        <button className="icon-btn" aria-label="Меньше" style={{ height: 52, width: 52, borderRadius: 18, border: '1px solid var(--track)' }} onClick={() => setGrams(fmtG(Math.max(0, g - step)))}>−</button>
        <div style={{ justifySelf: 'center', display: 'flex', alignItems: 'center', height: 56, padding: '0 18px', borderRadius: 18, background: 'var(--bg)' }}>
          <AmountInput label="Граммы" value={grams} onChange={setGrams} unit="г" size={28} decimal />
        </div>
        <button className="icon-btn" aria-label="Больше" style={{ height: 52, width: 52, borderRadius: 18, border: '1px solid var(--track)' }} onClick={() => setGrams(fmtG(Math.min(5000, g + step)))}>+</button>
      </div>
      <Tiles m={m} k={entryKcal({ ...eff, grams: g })} tenths={tenths} />
      {canOwn ? <OwnMacros value={ov} onChange={setOv} base={base} /> : null}
      <button className="btn" disabled={!ok} onClick={() => { if (ok) onSave(); }}>Сохранить</button>
      <button className="btn danger" onClick={onRemove}>{removeLabel}</button>
    </Sheet>
  );
}

export function Tiles({ m, k, big, tenths }: { m: [number, number, number]; k: number; big?: boolean; tenths?: boolean }) {
  const vals = [fmtKcal(k, tenths), ...m.map(fmt1)];
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
      {['ккал', 'белки', 'жиры', 'углев.'].map((l, i) => (
        <div key={l} style={{ background: big ? 'var(--card)' : 'var(--bg)', border: big ? '1px solid var(--cardBorder)' : 0, borderRadius: big ? 14 : 12, padding: big ? '10px 6px' : 8, borderTop: `${big ? 4 : 3}px solid ${['var(--acc)', ...COLORS][i]}`, textAlign: 'center' }}>
          <div className={big ? 'display num' : 'num'} style={{ fontWeight: 800, fontSize: big ? 19 : 16 }}>{vals[i]}</div>
          <div className="sub" style={{ fontSize: 12 }}>{l}</div>
        </div>
      ))}
    </div>
  );
}

const SHOW_ITEMS = 3; // copy sheet: more products than this fold under «ещё N»

/** Copy a meal into any meals of any days from today on: a grid of days × meals, the source cell marked. */
function CopySheet({ date, meal, entries, onClose }: { date: string; meal: Meal | null; entries: Entry[]; onClose: () => void }) {
  const [sel, setSel] = useState<string[]>([]); // `${date}|${meal}`
  const [mode, setMode] = useState<'append' | 'replace'>('append');
  const [busy, setBusy] = useState(false);
  const [all, setAll] = useState(false);
  const [off, setOff] = useState<number[]>([]); // entries left out of the copy; all are copied at first
  // Week shown in the grid; selected cells stay selected while switching weeks (e.g. copy Sunday into next week).
  const [wk, setWk] = useState(() => weekStart(date));
  useEffect(() => { setSel([]); setMode('append'); setAll(false); setOff([]); setWk(weekStart(date)); }, [meal, date]);
  if (!meal) return null;
  const t = today();
  const days = weekDays(wk);
  const canPrev = addDays(wk, -1) >= t;
  const picked = entries.filter((e) => !off.includes(e.id));
  const mk = sumKcal(picked);
  const shown = all ? entries : entries.slice(0, SHOW_ITEMS);
  const n = sel.length;
  const run = async () => {
    setBusy(true);
    try {
      await api('POST', '/diary/copy', { fromDate: date, meal, targets: sel.map((k) => { const [d, m] = k.split('|'); return { date: d, meal: m }; }), mode, entryIds: picked.map((e) => e.id) });
      if (mode === 'replace') for (const k of sel) { const [d, m] = k.split('|'); mealGone(d, m); }
      invalidate('/diary');
      toast('Скопировано');
      onClose();
    } catch (e) { toast(errText(e)); } finally { setBusy(false); }
  };
  return (
    <Sheet open onClose={onClose} label="Копирование">
      <div className="between" style={{ alignItems: 'baseline' }}>
        <b className="display" style={{ fontSize: 22 }}>Скопировать {MEAL_RU[meal].toLowerCase()}</b>
        <span className="muted" style={{ fontWeight: 700, whiteSpace: 'nowrap' }}>{fmt(mk)} ккал</span>
      </div>
      <div className="col" style={{ gap: 8 }}>
        {shown.map((e) => {
          const on = !off.includes(e.id);
          return (
            <button key={e.id} type="button" role="checkbox" aria-checked={on} aria-label={e.name} className="row"
              onClick={() => setOff((o) => (on ? [...o, e.id] : o.filter((x) => x !== e.id)))} style={{ minHeight: 48, gap: 12, textAlign: 'left', width: '100%' }}>
              <span aria-hidden="true" style={{ width: 26, height: 26, borderRadius: 8, boxSizing: 'border-box', border: `2px solid ${on ? 'var(--acc)' : 'var(--track)'}`, background: on ? 'var(--acc)' : 'transparent', color: 'var(--onAcc)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>
                {on ? <Icon d="M5 12l5 5 9-10" size={16} /> : null}
              </span>
              <span className="row grow" style={{ gap: 12, minWidth: 0, opacity: on ? 1 : 0.45, transition: 'opacity .2s' }}>
                <FoodArt kind={e.icon} size={40} />
                <span className="grow" style={{ minWidth: 0 }}><span style={{ display: 'block', fontWeight: 700, fontSize: 15 }}>{e.name}</span><span className="sub" style={{ display: 'block' }}>{amount(e)} · {e.dishId ? 'своё блюдо' : macroLine(entryMacros(e))}</span></span>
                <b style={{ fontSize: 15 }}>{fmt(entryKcal(e))}</b>
              </span>
            </button>
          );
        })}
        {entries.length > SHOW_ITEMS ? (
          <button className="muted" style={{ alignSelf: 'flex-start', fontWeight: 700, minHeight: 32 }} aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? 'Свернуть' : `ещё ${entries.length - SHOW_ITEMS}`}
          </button>
        ) : null}
      </div>
      <div className="between">
        <button className="icon-btn" aria-label="Прошлая неделя" disabled={!canPrev} onClick={() => setWk(addDays(wk, -7))} style={{ background: 'var(--bg)', opacity: canPrev ? 1 : 0.4 }}>‹</button>
        <b>{weekRange(wk)}</b>
        <button className="icon-btn" aria-label="Следующая неделя" onClick={() => setWk(addDays(wk, 7))} style={{ background: 'var(--bg)' }}>›</button>
      </div>
      <div role="group" aria-label="Куда скопировать" style={{ display: 'grid', gridTemplateColumns: '66px repeat(7, minmax(0, 1fr))', gap: 5 }}>
        <span />
        {days.map((x, i) => (
          <span key={x} style={{ textAlign: 'center', fontWeight: 800, fontSize: 12, lineHeight: 1.2, opacity: x < t ? 0.45 : 1 }}>
            <span className="muted">{WD_SHORT[i]}</span><br />{fromDay(x).getDate()}
          </span>
        ))}
        {MEALS.map((m) => (
          <Fragment key={m}>
            <span style={{ fontWeight: 800, fontSize: 13, alignSelf: 'center' }}>{MEAL_RU[m]}</span>
            {days.map((x, i) => {
              const label = `${MEAL_RU[m]}, ${WD_SHORT[i]} ${fromDay(x).getDate()}`;
              if (x === date && m === meal) {
                return (
                  <span key={x} role="img" aria-label={`${label}: копируем отсюда`} style={{ height: 44, borderRadius: 12, border: '2px dashed var(--acc)', color: 'var(--acc)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <Icon d={COPY_ICON} size={18} />
                  </span>
                );
              }
              const k = `${x}|${m}`;
              const on = sel.includes(k);
              const past = x < t;
              return (
                <button key={x} disabled={past} aria-pressed={on} aria-label={label} onClick={() => setSel((s) => (on ? s.filter((y) => y !== k) : [...s, k]))}
                  style={{ height: 44, borderRadius: 12, background: on ? 'var(--acc)' : 'var(--bg)', color: 'var(--onAcc)', opacity: past ? 0.4 : 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  {on ? <Icon d="M5 12l5 5 9-10" size={16} /> : null}
                </button>
              );
            })}
          </Fragment>
        ))}
      </div>
      <div className="seg" style={{ background: 'var(--bg)', padding: 3, borderRadius: 12 }}>
        <button aria-pressed={mode === 'append'} onClick={() => setMode('append')} style={{ height: 42, borderRadius: 9 }}>Добавить к еде</button>
        <button aria-pressed={mode === 'replace'} onClick={() => setMode('replace')} style={{ height: 42, borderRadius: 9 }}>Заменить</button>
      </div>
      <button className="btn big" style={{ height: 58 }} disabled={!n || !picked.length || busy} onClick={run}>
        {!picked.length ? 'Выберите продукты' : n ? `Скопировать в ${n} ${plural(n, ['приём', 'приёма', 'приёмов'])}` : 'Выберите, куда скопировать'}
      </button>
    </Sheet>
  );
}

function WeekMacroCard({ days, d }: { days: ReturnType<typeof useDays>['days']; d: string }) {
  if (!days) return null;
  const idx = days.findIndex((x) => x.date === d);
  const remaining = days.slice(idx + 1);
  return (
    <div className="card col" style={{ gap: 12 }}>
      <b style={{ fontSize: 18 }}>Неделя</b>
      {[0, 1, 2].map((j) => {
        const goal = days.reduce((a, x) => a + x.norm[j], 0);
        const eaten = days.slice(0, idx + 1).reduce((a, x) => a + (x.eaten?.[j] ?? 0), 0);
        const per = remaining.length && !days[0].noNorm ? Math.max(0, Math.round((goal - eaten) / remaining.length)) : null;
        const pre = j === 0 && remaining.length ? (remaining.length === 2 && remaining[0].date === days[5].date ? 'на выходные ' : `на ${remaining.length} дн. `) : '';
        return (
          <div key={j} className="col" style={{ gap: 6 }}>
            <div className="between"><b>{NAMES[j]}</b>{per !== null ? <span className="muted" style={{ fontSize: 13 }}>{pre}по {per} г</span> : days[0].noNorm ? <span className="num" style={{ fontWeight: 800 }}>{Math.round(eaten)} г</span> : null}</div>
            {days[0].noNorm ? null : <div className="bar" style={{ height: 10, borderRadius: 5 }}><i className="a-fill" style={{ width: `${Math.min(100, (eaten / (goal || 1)) * 100)}%`, background: COLORS[j] }} /></div>}
          </div>
        );
      })}
    </div>
  );
}

