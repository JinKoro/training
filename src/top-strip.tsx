import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { useTheme } from './lib/theme';

const PAGE = 'var(--bg)';
let color = PAGE;
const subs = new Set<() => void>();
const set = (c: string) => { color = c; subs.forEach((f) => f()); };

/** The screen is of its own colour to the very top: the status bar takes it while the screen is open. */
export function useTopColor(c: string) {
  useLayoutEffect(() => { set(c); return () => set(PAGE); }, [c]);
}

/**
 * The strip that iOS 26 colours the status bar / notch from. It is a new element for each colour: iOS remembers the
 * colour it once took from an element at the top edge, so after the orange workout the notch stayed orange.
 * `theme-color` is kept the same for the browsers that still use it.
 */
export function TopStrip({ color: own }: { color?: string }) {
  const shared = useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => color);
  const c = own ?? shared, theme = useTheme();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (ref.current) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', getComputedStyle(ref.current).backgroundColor);
  }, [c, theme]);
  return <div key={`${theme} ${c}`} ref={ref} className="status-bg" style={{ background: c }} aria-hidden />;
}
