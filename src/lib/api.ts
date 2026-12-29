import { today } from './dates';

const API_URL: string =
  import.meta.env.VITE_API_URL ?? 'https://training-timer.dskorotin.workers.dev';
const TOKEN_KEY = 'podhod-token';

export class ApiError extends Error {
  constructor(public status: number, public code: string, public field?: string) {
    super(code);
  }
}

export function getToken(): string | null {
  try { return localStorage.getItem(TOKEN_KEY); } catch { return null; }
}
export function setToken(token: string | null) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch { /* storage unavailable */ }
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
let onUnauthorized: () => void = () => {};
export const setUnauthorizedHandler = (fn: () => void) => { onUnauthorized = fn; };

/** iOS can leave a request hanging forever (a weak signal, back from the background): no answer in this long = no connection. */
const TIMEOUTS = [10_000, 15_000];
const LABEL_TIMEOUT = 60_000; // a photo is uploaded and read by the model
let running = 0;
/** Requests waiting for an answer right now. */
export const inFlight = () => running;

const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
/** Writes that got no answer (they may have landed): the same write sent again soon goes with the same key, so it is never doubled. */
const unanswered = new Map<string, { key: string; at: number }>();
const KEY_TTL = 10 * 60_000;

async function send(url: string, init: RequestInit, ms: number): Promise<{ res: Response; data: any }> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), ms);
  try {
    const res = await fetch(url, { ...init, signal: stop.signal });
    // a body cut off half-way is a lost answer, not an empty one
    const data = await res.json().catch((e) => { if (stop.signal.aborted || res.ok) throw e; return {}; });
    return { res, data };
  } finally { clearTimeout(timer); }
}

export async function api<T = unknown>(method: Method, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  // The server dates norms, profile changes and program starts by the user's day, not by UTC.
  headers['X-Local-Date'] = today();
  const init: RequestInit = { method, headers, body: body === undefined ? undefined : JSON.stringify(body) };
  const label = path === '/products/label', auth = path.startsWith('/auth/');
  // A POST carries a key: the server runs it once however many times it arrives (worker/src/once.js).
  const sig = method === 'POST' && !label && !auth ? `${path} ${init.body ?? ''}` : null;
  const old = sig ? unanswered.get(sig) : undefined;
  const key = sig ? (old && Date.now() - old.at < KEY_TTL ? old.key : newKey()) : null;
  const url = `${API_URL}/api${path}${key ? `${path.includes('?') ? '&' : '?'}rk=${key}` : ''}`;
  const tries = label ? [LABEL_TIMEOUT] : auth ? [TIMEOUTS[1]] : TIMEOUTS;
  let got: { res: Response; data: any } | null = null; // eslint-disable-line @typescript-eslint/no-explicit-any
  let sent = 0;
  running++;
  try {
    for (const ms of tries) {
      if (sent) await new Promise((f) => setTimeout(f, 500));
      sent++;
      try { got = await send(url, init, ms); break; } catch { if (navigator.onLine === false) break; }
    }
  } finally { running--; }
  if (!got) {
    if (sig && key) unanswered.set(sig, { key, at: Date.now() });
    throw new ApiError(0, 'network');
  }
  const { res, data } = got;
  if (sig && res.status < 500) unanswered.delete(sig);
  // a repeated delete finds nothing: the first one did it
  if (method === 'DELETE' && res.status === 404 && sent > 1) return {} as T;
  if (!res.ok) {
    if (res.status === 401 && token) { setToken(null); onUnauthorized(); }
    throw new ApiError(res.status, data.error ?? 'unknown', data.field);
  }
  return data as T;
}

export const TIMER_URL = API_URL;
