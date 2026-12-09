import { useEffect, useState } from 'react';

/** Tiny hash router: "#/food/2026-11-12" -> ["food", "2026-11-12"]. Works on GitHub Pages without rewrites. */
export function parseHash(hash = location.hash): string[] {
  return hash.replace(/^#\/?/, '').split('?')[0].split('/').filter(Boolean).map(decodeURIComponent);
}

export function useRoute(): string[] {
  const [route, setRoute] = useState(parseHash);
  useEffect(() => {
    // a step back returns to where that screen was scrolled; any other move starts at the top
    const onChange = () => { setRoute(parseHash()); restoreScroll(backScroll ?? 0); };
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}

export const href = (...parts: (string | number)[]) => `#/${parts.map((p) => encodeURIComponent(String(p))).join('/')}`;

export function go(...parts: (string | number)[]) {
  location.hash = href(...parts);
}

export function replace(...parts: (string | number)[]) {
  history.replaceState(null, '', href(...parts));
  stack[stack.length - 1] = location.hash;
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}

/**
 * In-app history: the hashes visited in this tab, so «‹ Назад» / «Отмена» can return to the screen the user
 * actually came from. A hash equal to the one before the last is a step back.
 */
const stack: string[] = [location.hash];
/** How far each screen in `stack` was scrolled when it was left (same indexes). */
const scrolls: number[] = [0];
/** Set by a step back: the scroll to return to. Read by useRoute right after (this listener runs first). */
let backScroll: number | null = null;
window.addEventListener('hashchange', () => {
  const h = location.hash;
  backScroll = null;
  // the screen being left is still on the page here: remember its scroll
  scrolls[stack.length - 1] = getScroll();
  if (stack.length > 1 && stack[stack.length - 2] === h) { stack.pop(); scrolls.pop(); backScroll = scrolls[stack.length - 1] ?? 0; }
  else if (stack[stack.length - 1] !== h) { stack.push(h); scrolls.push(0); }
});

/** Back to the previous in-app screen; `fallback` when the app was opened right here. */
export function back(...fallback: (string | number)[]) {
  if (stack.length > 1) history.back();
  else go(...fallback);
}

/** Same as back(), for a fallback written as a ready href ("#/week"). */
export function backTo(fallbackHref: string) {
  if (stack.length > 1) history.back();
  else location.hash = fallbackHref;
}

/** An <a> click handler that goes back in history instead of following the link (the link stays the fallback). */
export const onBackClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
  if (stack.length > 1) { e.preventDefault(); history.back(); }
};

export function scrollTop() {
  restoreScroll(0);
}

/** The scroll of the page area: the phone shell's scroller, or the window on desktop. */
export function getScroll(): number {
  const el = document.querySelector('.scroller');
  return el ? el.scrollTop : window.scrollY;
}

let restoreRun = 0;
const STOP_EVENTS = ['wheel', 'touchstart', 'keydown'];
/**
 * Scroll the page area to `y`. The screen may still be filling in (data from the network, lists growing), so keep
 * trying each frame for a moment until the page is tall enough; a touch, wheel or key by the user stops it.
 */
export function restoreScroll(y: number) {
  const run = ++restoreRun;
  const set = () => { const el = document.querySelector('.scroller'); if (el) el.scrollTo(0, y); else window.scrollTo(0, y); };
  set();
  if (y <= 0) return;
  const t0 = performance.now();
  const off = () => { for (const ev of STOP_EVENTS) window.removeEventListener(ev, stop, true); };
  const stop = () => { if (run === restoreRun) restoreRun++; off(); };
  for (const ev of STOP_EVENTS) window.addEventListener(ev, stop, { capture: true, passive: true });
  const tick = () => {
    if (run !== restoreRun) { off(); return; }
    set();
    if (Math.abs(getScroll() - y) < 2 || performance.now() - t0 > 1500) { off(); return; }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
