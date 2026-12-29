/**
 * iOS opens the keyboard only for a field focused during the tap itself, and the weight screen is drawn after it.
 * So the tap focuses a hidden field (the keyboard starts to open), and the screen moves the focus to its own one.
 */
let holder: HTMLInputElement | null = null;
let timer = 0;
export function holdKeyboard() {
  if (!matchMedia('(pointer: coarse)').matches) return;
  dropHolder();
  holder = document.createElement('input');
  holder.inputMode = 'decimal';
  holder.tabIndex = -1;
  holder.setAttribute('aria-hidden', 'true');
  holder.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;font-size:16px;border:0;padding:0;pointer-events:none';
  document.body.appendChild(holder);
  holder.focus({ preventScroll: true });
  timer = window.setTimeout(dropHolder, 5000);
}
/** For onMouseDown of buttons used while typing: the field keeps the focus, so the keyboard stays and nothing moves. */
export const keepFocus = (e: { preventDefault: () => void }) => e.preventDefault();
export function dropHolder() { clearTimeout(timer); holder?.remove(); holder = null; }
export function takeKeyboard(el: HTMLInputElement | null) {
  el?.focus({ preventScroll: true });
  if (el?.value) el.select();
  dropHolder();
}
