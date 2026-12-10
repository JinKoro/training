import { useEffect, useState } from 'react';
import { api } from './api';

/** What the trip to Google is for: signing in, or a check before setting a password / deleting the account. */
export type GoogleGoal = 'login' | 'password' | 'delete';
const KEY = 'podhod-google';

/** Goes to Google. The verifier stays in this browser: without it the code Google's answer brings is useless. */
export async function goToGoogle(goal: GoogleGoal) {
  const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  const verifier = hex(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  const { url } = await api<{ url: string }>('POST', '/auth/google/start', { challenge, purpose: goal === 'login' ? 'login' : 'confirm' });
  localStorage.setItem(KEY, JSON.stringify({ verifier, goal }));
  location.assign(url);
}

export function googleTrip(): { verifier: string; goal: GoogleGoal } | null {
  try { return JSON.parse(localStorage.getItem(KEY) ?? 'null'); } catch { return null; }
}
export function endGoogleTrip() {
  try { localStorage.removeItem(KEY); } catch { /* storage unavailable */ }
}

/** The address carries a one-time code (64 hex), or why there is none: cancelled / failed. */
export const isGoogleCode = (s: string | undefined): s is string => /^[0-9a-f]{64}$/.test(s ?? '');
export const googleProof = (code: string) => ({ code, verifier: googleTrip()?.verifier ?? '' });

/** Busy flag of a button that leaves for Google; cleared when «Назад» brings the frozen page back. */
export function useLeaving() {
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const on = (e: PageTransitionEvent) => { if (e.persisted) setBusy(false); };
    window.addEventListener('pageshow', on);
    return () => window.removeEventListener('pageshow', on);
  }, []);
  return [busy, setBusy] as const;
}
