import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { inFlight } from './lib/api';
import '@fontsource-variable/onest';
import './styles.css';

/**
 * Height of the phone shell. Launched from the home screen, iOS reports a viewport shorter by the status bar
 * until something scrolls, which left a band under the tab bar. The installed app always covers the whole
 * screen, so there the screen height is right; in the browser the window height is.
 */
function syncAppHeight() {
  const standalone = (navigator as Navigator & { standalone?: boolean }).standalone === true || matchMedia('(display-mode: standalone)').matches;
  // The installed app on this iPhone does not get the bottom strip of the screen: sizing to the screen pushed the
  // tab bar under it. Use the real window height; `standalone` is kept for the debug readout.
  void standalone;
  // With the keyboard up iOS shrinks the window AND pans it up to show the field, which left the shell short and
  // shifted (cut off under the focused field, empty below). While a field has focus, pin the shell to the part of
  // the screen that is actually visible above the keyboard; otherwise keep the window height.
  const vv = window.visualViewport;
  const el = document.activeElement as HTMLElement | null;
  const typing = !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
  const kb = typing && !!vv && Math.abs(vv.scale - 1) < 0.01;
  const root = document.documentElement.style;
  const h = Math.round(kb ? vv!.height : window.innerHeight);
  root.setProperty('--app-h', `${h}px`);
  root.setProperty('--app-top', `${kb ? vv!.offsetTop : 0}px`);
  // The tab bar would ride on top of the keyboard: hide it while typing.
  // iOS keeps screen.height the portrait one on its side, which hid the menu there with no keyboard up.
  const { width: sw, height: sh } = window.screen;
  const screenH = matchMedia('(orientation: landscape)').matches ? Math.min(sw, sh) : Math.max(sw, sh);
  document.documentElement.toggleAttribute('data-kb', kb && vv!.height < screenH * (sw > sh || screenH < 500 ? 0.7 : 0.8));
  // The phone shell never scrolls the page itself. A scroll left over from a rotation or the keyboard shifts where
  // iOS takes taps against what is drawn: the menu is seen but does not react.
  if (!kb && document.querySelector('.shell-m') && (window.scrollY !== 0 || window.scrollX !== 0)) window.scrollTo(0, 0);
  // The shell just got shorter: bring the field back into view inside the scrolling area (only on a change, so
  // scrolling the form with the keyboard up is left alone).
  if (kb && h !== lastH) requestAnimationFrame(() => el!.scrollIntoView({ block: 'nearest' }));
  lastH = h;
}
let lastH = 0;
syncAppHeight();
// After a rotation iOS (home-screen app) keeps reporting the old height for a while, and the events can fire before it
// settles, which left the shell at landscape height (menu in the middle of the screen). Re-check for a second.
function syncSoon() {
  syncAppHeight();
  for (const ms of [100, 300, 600, 1000, 1500]) setTimeout(syncAppHeight, ms);
}
for (const ev of ['resize', 'orientationchange', 'pageshow']) window.addEventListener(ev, syncSoon);
window.visualViewport?.addEventListener('resize', syncSoon);
window.visualViewport?.addEventListener('scroll', syncAppHeight);
// Keyboard opens/closes with focus; its height animates in, so re-check over the next second too.
// Only for fields: on Android a tapped button takes the focus in the middle of the tap. Laying the page out anew right
// then moved the button from under the finger and the tap was lost (the first one only closed the keyboard).
document.addEventListener('focusin', (e) => { if (/^(INPUT|TEXTAREA)$/.test((e.target as Element).tagName)) syncSoon(); });
document.addEventListener('focusout', () => setTimeout(syncSoon, 50));
screen.orientation?.addEventListener?.('change', syncSoon);
/**
 * After a rotation iOS can keep the old tap areas of fixed elements although they are drawn in the new place. Laying
 * the shell out anew once the turn has settled (a pixel shorter for one frame) makes it take them again.
 */
function relayout() {
  document.documentElement.style.setProperty('--app-h', `${Math.max(1, lastH - 1)}px`);
  requestAnimationFrame(() => requestAnimationFrame(syncAppHeight));
}
let turned = 0;
matchMedia('(orientation: portrait)').addEventListener('change', () => {
  syncSoon();
  clearTimeout(turned);
  turned = window.setTimeout(() => { relayout(); turned = window.setTimeout(relayout, 700); }, 400);
});
// No zooming the app: iOS ignores user-scalable=no for pinch, so the pinch gesture itself is cancelled (Safari's
// gesture events), and two fingers on the screen never scale the page; double-tap zoom is off via touch-action.
for (const ev of ['gesturestart', 'gesturechange']) document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
document.addEventListener('touchmove', (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
document.addEventListener('visibilitychange', () => { if (!document.hidden) syncAppHeight(); });


/**
 * iOS still rubber-bands the whole page (dragging the tab bar up with it) when a swipe lands on something that
 * cannot scroll. On the phone, let a touch move only inside an element that really scrolls; block the rest.
 */
function canScroll(el: Element | null): boolean {
  for (let n = el; n && n !== document.body; n = n.parentElement) {
    const st = getComputedStyle(n);
    if (/(auto|scroll)/.test(st.overflowY) && n.scrollHeight > n.clientHeight + 1) return true;
    if (/(auto|scroll)/.test(st.overflowX) && n.scrollWidth > n.clientWidth + 1) return true;
  }
  return false;
}
document.addEventListener('touchmove', (e) => {
  if (!document.querySelector('.shell-m')) return;
  if (e.touches.length > 1) return; // pinch zoom stays possible
  if ((e.target as Element).closest?.('.sheet')) return; // sheets scroll on their own (long lists, e.g. categories)
  if (!canScroll(e.target as Element)) e.preventDefault();
}, { passive: false });

/**
 * Every text field: a length limit when the field has none of its own (numbers 16 — barcodes are up to 14 —, passwords 128, text 200,
 * textareas 1000 — the server checks again), and on focus the caret goes to the end, so a long name is edited
 * from where it ends instead of wherever the tap landed.
 */
const TEXTLIKE = new Set(['text', 'search', 'email', 'password', 'tel', 'url', '']);
document.addEventListener('focusin', (e) => {
  const el = e.target as HTMLInputElement | HTMLTextAreaElement;
  const isArea = el instanceof HTMLTextAreaElement;
  if (!isArea && !(el instanceof HTMLInputElement && TEXTLIKE.has(el.type))) return;
  if (el.maxLength < 0) {
    const mode = el.getAttribute('inputmode');
    el.maxLength = isArea ? 1000 : mode === 'numeric' || mode === 'decimal' ? 16 : el.type === 'password' ? 128 : 200;
  }
  if (el.type === 'email' || el.type === 'password') return; // no selection API there
  // Only a plain caret moves: a selection (select-all to replace, a double tap on a word) stays as it is.
  const end = () => { try { if (document.activeElement === el && el.selectionStart === el.selectionEnd) el.setSelectionRange(el.value.length, el.value.length); } catch { /* */ } };
  // iOS places the caret at the tap point a moment after focus (and again on the click): move it after both.
  for (const ms of [0, 60, 150, 300]) setTimeout(end, ms);
  el.addEventListener('click', () => setTimeout(end, 0), { once: true });
});

// iOS applies :active (the press-scale on buttons) only when a touchstart listener exists.
document.addEventListener('touchstart', () => {}, { passive: true });

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);

let started = false; // at launch nothing is lost by a reload
/** In the middle of something: a form being filled (the camera for a label photo also leaves the app and returns) or a request on its way. */
const busyNow = () => started && (inFlight() > 0
  || /new-product|product-edit|\/dish\/|\/item\/|\/scan|\/edit|\/new|workout|recalc|measure|password|register|start/.test(location.hash));
/**
 * The installed app keeps showing an old build for a while (Pages caches index.html for 10 minutes and iOS holds
 * on to the page). On launch and on return to the app, look for a newer build and reload into it.
 */
async function checkForUpdate() {
  try {
    const html = await (await fetch(`${import.meta.env.BASE_URL}index.html`, { cache: 'no-store' })).text();
    const latest = html.match(/assets\/index-[\w-]+\.js/)?.[0];
    const current = [...document.scripts].map((x) => x.src).find((src) => /assets\/index-[\w-]+\.js/.test(src));
    if (latest && current && !current.includes(latest) && !busyNow()) location.reload();
  } catch { /* offline: keep the current build */ }
}
if (import.meta.env.PROD) {
  void checkForUpdate().finally(() => { started = true; });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void checkForUpdate(); });
}

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`);
}
