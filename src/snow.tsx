/**
 * New Year snow: small uneven grains drift down in the top part of the app in the holiday season and melt away
 * about a third of the way down. Pure CSS animation of a few
 * dozen spans (composited transforms, no JS per frame), `pointer-events: none`, so nothing under it stops working.
 * Off for «reduce motion» and outside 20 December – 14 January.
 */
import { useEffect, useState } from 'react';

export type Flake = { x: number; size: number; fall: number; delay: number; sway: number; drift: number; alpha: number; tilt: number; shape: number };

/** Five uneven grains: bean, egg, rice, bent bean, pebble (24 × 24). */
export const GRAINS = [
  'M4 13C3 8 7 5 12 6c4 .8 6-.6 8 2 2.4 3.2 0 8-4 8.5-2.5.3-3.5-1-6-.5C7 16.6 4.6 16.5 4 13z',
  'M3 12.5C3 8 8 5.5 13 6c5 .5 8.5 3 8 6.5-.5 3.6-5 5.5-9.5 5.5S3 16.5 3 12.5z',
  'M2.5 13c.3-3 4.5-5 9.5-5.2 5-.2 9.3 1 9.5 3.7.2 3-4 4.7-9 5-5.5.3-10.3-.5-10-3.5z',
  'M3.5 16C2 12 5 6.5 11 6c5-.4 10 2 10 6 0 3-3 3.8-5.5 3-2.5-.8-4-.6-6 1.2-2 1.9-5 2.3-6-.2z',
  'M4.5 9C6.5 5 12 5.5 16 7.5c4 2 5.5 5 3.5 8-2 2.8-6.5 2-10 1C5.5 15.4 2.8 12.5 4.5 9z',
];

/** Same flakes every time (a seeded random), so the design and the app look alike. */
export function makeFlakes(n: number, seed = 7): Flake[] {
  let s = seed;
  const rnd = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
  return Array.from({ length: n }, (_, i) => {
    const size = 5 + Math.round(rnd() * 4); // 5–9 px
    const fall = Math.round((8 + rnd() * 6 + (9 - size)) * 10) / 10; // small grains are further away: slower
    return {
      size,
      fall,
      x: Math.round(rnd() * 1000) / 10,
      delay: -Math.round(rnd() * fall * 10) / 10,
      sway: Math.round((3 + rnd() * 4) * 10) / 10,
      drift: Math.round(8 + rnd() * 18),
      alpha: Math.round((0.55 + rnd() * 0.4) * 100) / 100,
      tilt: Math.round(rnd() * 360),
      shape: i % GRAINS.length,
    };
  });
}

export function isSnowSeason(d = new Date()) {
  const m = d.getMonth(), day = d.getDate();
  return (m === 11 && day >= 20) || (m === 0 && day <= 14);
}

function useReducedMotion() {
  const q = '(prefers-reduced-motion: reduce)';
  const [on, setOn] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const f = () => setOn(m.matches);
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, []);
  return on;
}

export function Snow({ count }: { count: number }) {
  const reduce = useReducedMotion();
  const [flakes] = useState(() => makeFlakes(count));
  if (reduce || !isSnowSeason()) return null;
  return (
    <div className="snow" aria-hidden="true">
      {flakes.map((f, i) => (
        <span key={i} style={{ left: `${f.x}%`, animationDuration: `${f.fall}s`, animationDelay: `${f.delay}s` }}>
          <i style={{ opacity: f.alpha, animationDuration: `${f.sway}s`, ['--drift' as string]: `${f.drift}px`, ['--tilt' as string]: `${f.tilt}deg` }}>
            <svg width={f.size} height={f.size} viewBox="0 0 24 24" fill="currentColor"><path d={GRAINS[f.shape]} /></svg>
          </i>
        </span>
      ))}
    </div>
  );
}
