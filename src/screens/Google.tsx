import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError } from '../lib/api';
import { endGoogleTrip, goToGoogle, googleProof, googleTrip, isGoogleCode, useLeaving, type GoogleGoal } from '../lib/google';
import { replace } from '../lib/router';
import { Field, PasswordInput, Spinner, toast } from '../ui';

const GoogleLogo = () => (
  <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true" style={{ flex: 'none' }}>
    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
  </svg>
);

export function GoogleButton({ goal, children }: { goal: GoogleGoal; children: string }) {
  const [busy, setBusy] = useLeaving();
  const leave = async () => {
    if (busy) return;
    setBusy(true);
    try { await goToGoogle(goal); }
    catch (e) { setBusy(false); toast(e instanceof ApiError && e.code === 'network' ? 'Нет связи с сервером' : 'Не получилось открыть Google'); }
  };
  return (
    <button type="button" className="btn outline" onClick={() => void leave()} aria-busy={busy}>
      {busy ? <Spinner /> : <GoogleLogo />}{children}
    </button>
  );
}

export const Or = () => (
  <div className="row muted" style={{ gap: 12, fontSize: 14 }}>
    <i style={{ flex: 1, height: 1, background: 'var(--line)' }} />или<i style={{ flex: 1, height: 1, background: 'var(--line)' }} />
  </div>
);

const LOST = 'Вход через Google не получился. Попробуйте ещё раз';

/** The way back from Google when signed out: signs in, or asks for the password of an account with this e-mail. */
export function GoogleFinish({ result, onAuthed, onNew }: { result: string; onAuthed: (t: string) => void; onNew: (t: string) => void }) {
  const [link, setLink] = useState<string | null>(null); // the e-mail of the account to link
  const [password, setPassword] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const started = useRef(false);

  const finish = async (pass?: string) => {
    setBusy(true); setErr(null);
    try {
      const r = await api<{ token?: string; isNew?: boolean; needPassword?: boolean; email?: string }>('POST', '/auth/google', { ...googleProof(result), password: pass });
      if (r.needPassword) { setLink(r.email!); return; }
      endGoogleTrip();
      if (r.isNew) onNew(r.token!); else onAuthed(r.token!);
    } catch (e) {
      const code = e instanceof ApiError ? e.code : '';
      setErr(code === 'network' ? 'Нет связи с сервером'
        : code === 'bad_credentials' ? 'Неверный пароль'
        : code === 'too_many_attempts' ? 'Слишком много попыток. Попробуйте через 15 минут'
        : code === 'email_taken' ? 'Эта почта уже занята другим аккаунтом Google'
        : LOST);
      if (code === 'google_expired') setLink(null);
    } finally { setBusy(false); }
  };
  useEffect(() => {
    if (started.current) return; // the code works once
    started.current = true;
    if (isGoogleCode(result)) void finish();
    else if (result === 'cancelled') setTimeout(() => replace('login'), 0); // after useRoute above starts listening
    else setErr(LOST);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (link) {
    const submit = (e: FormEvent) => { e.preventDefault(); if (password && !busy) void finish(password); };
    return (
      <form className="col" style={{ gap: 14, flex: 1 }} onSubmit={submit}>
        <a className="link" href="#/login">‹ Вход</a>
        <h1 className="h1" style={{ fontSize: 30 }}>Аккаунт уже есть</h1>
        <span className="muted" style={{ lineHeight: 1.45 }}>Почта {link} уже зарегистрирована. Введите пароль от аккаунта один раз, дальше можно входить через Google.</span>
        <input type="hidden" autoComplete="username" value={link} readOnly />
        <Field label="Пароль" id="g-pass" error={err}>
          <PasswordInput id="g-pass" autoComplete="current-password" value={password} onChange={(v) => { setPassword(v); setErr(null); }} invalid={!!err} />
        </Field>
        <button className="btn big" disabled={!password || busy}>Войти и связать с Google</button>
      </form>
    );
  }
  if (!err) return <div className="col" style={{ flex: 1, alignItems: 'center', justifyContent: 'center', color: 'var(--acc)' }}><Spinner size={32} /></div>;
  return (
    <div className="col" style={{ gap: 14, flex: 1, justifyContent: 'center' }}>
      <span className="err" role="alert" style={{ textAlign: 'center' }}>{err}</span>
      <GoogleButton goal="login">Войти через Google</GoogleButton>
      <a className="btn sec" href="#/login">Войти по паролю</a>
    </div>
  );
}

/** The way back from Google when signed in: on to the screen that asked for the check. */
export function GoogleConfirmed({ result }: { result: string }) {
  useEffect(() => {
    // Effects of children run first: wait until useRoute above listens, or the move is lost.
    const t = setTimeout(leave, 0);
    return () => clearTimeout(t);
  }, [result]); // eslint-disable-line react-hooks/exhaustive-deps
  const leave = () => {
    const goal = googleTrip()?.goal;
    if (goal !== 'password' && goal !== 'delete') { replace('week'); return; }
    if (isGoogleCode(result)) { replace('profile', goal, result); return; }
    if (result !== 'cancelled') toast('Google не подтвердил вход');
    replace('profile', goal);
  };
  return null;
}

export const googleErrText = (e: unknown) => {
  const code = e instanceof ApiError ? e.code : '';
  if (code === 'google_expired') return 'Подтверждение устарело. Подтвердите ещё раз';
  if (code === 'google_other_account') return 'Это другой аккаунт Google. Выберите тот, через который входите';
  return null;
};
