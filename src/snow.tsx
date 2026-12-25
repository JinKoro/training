/**
 * New Year snow: light snowflakes drift down in the top part of the app in the holiday season and melt away
 * about a third of the way down. Pure CSS animation of a few
 * dozen spans (composited transforms, no JS per frame), `pointer-events: none`, so nothing under it stops working.
 * Off for «reduce motion» and outside 20 December – 14 January.
 */
import { useEffect, useState } from 'react';

export type Flake = { x: number; size: number; fall: number; delay: number; sway: number; drift: number; alpha: number; spin: number };

/** Same flakes every time (a seeded random), so the design and the app look alike. */
export function makeFlakes(n: number, seed = 7): Flake[] {
  let s = seed;
  const rnd = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
  return Array.from({ length: n }, () => {
    const size = 8 + Math.round(rnd() * 8); // 8–16 px
    const fall = Math.round(7 + rnd() * 6 + (16 - size) * 0.5); // small flakes are further away: slower
    return {
      x: Math.round(rnd() * 1000) / 10,
      size,
      fall,
      delay: -Math.round(rnd() * fall * 10) / 10,
      sway: Math.round((3 + rnd() * 4) * 10) / 10,
      drift: Math.round(8 + rnd() * 18),
      alpha: Math.round((0.55 + rnd() * 0.4) * 100) / 100,
      spin: Math.round((rnd() < 0.5 ? -1 : 1) * (6 + rnd() * 10)), // seconds a turn, either way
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
          <i style={{ opacity: f.alpha, animationDuration: `${f.sway}s`, ['--drift' as string]: `${f.drift}px` }}>
            <SnowflakeIcon size={f.size} spin={f.spin} />
          </i>
        </span>
      ))}
    </div>
  );
}

const ARMS = [0, 60, 120, 180, 240, 300];

/** A six-armed snowflake, each arm with a pair of little branches; turns slowly as it falls. */
function SnowflakeIcon({ size, spin }: { size: number; spin: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={size < 11 ? 2.4 : 1.8} strokeLinecap="round" strokeLinejoin="round"
      style={{ animationDuration: `${Math.abs(spin)}s`, animationDirection: spin < 0 ? 'reverse' : 'normal' }}>
      {ARMS.map((a) => <path key={a} transform={`rotate(${a} 12 12)`} d="M12 12V2.5M9.4 4.6 12 7.2l2.6-2.6" />)}
    </svg>
  );
}
