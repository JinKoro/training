/**
 * New Year snow: light flakes drift down over the whole app in the holiday season. Pure CSS animation of a few
 * dozen spans (composited transforms, no JS per frame), `pointer-events: none`, so nothing under it stops working.
 * Off for «reduce motion» and outside 20 December – 14 January.
 */
import { useEffect, useState } from 'react';

export type Flake = { x: number; size: number; fall: number; delay: number; sway: number; drift: number; alpha: number };

/** Same flakes every time (a seeded random), so the design and the app look alike. */
export function makeFlakes(n: number, seed = 7): Flake[] {
  let s = seed;
  const rnd = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
  return Array.from({ length: n }, () => {
    const size = 3 + Math.round(rnd() * 5); // 3–8 px
    const fall = Math.round(11 + rnd() * 13 + (8 - size) * 1.2); // small flakes are further away: slower
    return {
      x: Math.round(rnd() * 1000) / 10,
      size,
      fall,
      delay: -Math.round(rnd() * fall * 10) / 10,
      sway: Math.round((3 + rnd() * 4) * 10) / 10,
      drift: Math.round(8 + rnd() * 18),
      alpha: Math.round((0.45 + rnd() * 0.45) * 100) / 100,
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
          <i style={{ width: f.size, height: f.size, opacity: f.alpha, animationDuration: `${f.sway}s`, ['--drift' as string]: `${f.drift}px` }} />
        </span>
      ))}
    </div>
  );
}
