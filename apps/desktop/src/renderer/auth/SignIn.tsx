import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { errorMessage } from '@omni/strings';
import type { RememberedUser, SessionEndReason } from '../../shared/bridge';
import { useBridge, useLocale } from '../app/Providers';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { TextField } from '../ui/TextField';
import { AuthCard } from './AuthCard';
import { CodeEntry } from './CodeEntry';
import { ForgotPassword } from './ForgotPassword';
import { Remembered } from './Remembered';
import { SignUp } from './SignUp';
import { isFailure, problemCode, retryAfter, useFailureText, useSingleFlight } from './support';

type View = 'sign-in' | 'sign-up' | 'forgot';
type Quick = { user: RememberedUser; challenge: { challengeId: string; resendAfter: string } };

/**
 * The window before anyone is signed in: remembered photos, then email and password. `onSignedIn` fires with
 * `codeDone: true` after a quick sign-in (its code already proved the phone) and `false` after a password sign-in,
 * which the gate then sends to the code screen.
 */
export function SignIn({
  onSignedIn,
  notice,
}: {
  onSignedIn: (accountId: string, opts: { codeDone: boolean }) => void;
  notice?: SessionEndReason | null | undefined;
}) {
  const { t, lang, form } = useLocale();
  const bridge = useBridge();
  const failureText = useFailureText();
  const { pending, run } = useSingleFlight();
  const [view, setView] = useState<View>('sign-in');
  const [users, setUsers] = useState<RememberedUser[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [quick, setQuick] = useState<Quick | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const r = await bridge.auth.remembered();
    setUsers(isFailure(r) ? [] : r.data);
  }, [bridge]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const unknownDevice = async () => {
    setQuick(null);
    setView('sign-in');
    await refresh();
    setError(errorMessage('DESKTOP_DEVICE_UNKNOWN', { lang, form }));
  };

  const pick = async (user: RememberedUser) => {
    setError(null);
    setBusyId(user.accountId);
    const r = await bridge.auth.quickStart(user.accountId, lang);
    setBusyId(null);
    if (!isFailure(r)) {
      setQuick({ user, challenge: r.data });
      return;
    }
    const code = problemCode(r);
    if (code === 'DESKTOP_DEVICE_UNKNOWN') await unknownDevice();
    else if (code === 'RATE_LIMITED') setError(t('auth.code.rateLimited', { count: Math.max(1, Math.ceil(retryAfter(r) / 60)) }));
    else setError(failureText(r));
  };

  const forget = async (user: RememberedUser) => {
    await bridge.auth.forget(user.accountId);
    await refresh();
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      setError(null);
      const r = await bridge.auth.signIn(email.trim(), password);
      if (!isFailure(r)) {
        onSignedIn(r.data.accountId, { codeDone: false });
        return;
      }
      if ('auth' in r && r.auth === 'invalid_credentials') setError(t('signIn.wrongCredentials'));
      else if ('auth' in r && r.auth === 'email_not_confirmed') setError(t('signIn.emailNotConfirmed'));
      else setError(failureText(r));
    });
  };

  if (quick) {
    return (
      <CodeEntry
        initial={quick.challenge}
        start={() => bridge.auth.quickStart(quick.user.accountId, lang)}
        verify={(challengeId, code) => bridge.auth.quickVerify(quick.user.accountId, challengeId, code)}
        onVerified={() => onSignedIn(quick.user.accountId, { codeDone: true })}
        onUnknownDevice={() => void unknownDevice()}
        onBack={() => setQuick(null)}
      />
    );
  }
  if (view === 'sign-up') {
    return <SignUp onBack={() => setView('sign-in')} onSignedIn={(id) => onSignedIn(id, { codeDone: false })} />;
  }
  if (view === 'forgot') return <ForgotPassword initialEmail={email} onBack={() => setView('sign-in')} />;

  return (
    <AuthCard title={t('signIn.title')} wide={users.length > 2}>
      {notice === 'idle' ? <Banner tone="info">{t('auth.sessionEnded.idle')}</Banner> : null}
      {notice === 'revoked' ? <Banner tone="info">{t('auth.sessionEnded.revoked')}</Banner> : null}
      <Remembered users={users} busyId={busyId} onPick={(u) => void pick(u)} onForget={forget} />
      {users.length > 0 ? <hr className="auth-divider" /> : null}
      <form className="auth-form" onSubmit={submit}>
        {users.length > 0 ? <p className="auth-text">{t('signIn.emailPassword')}</p> : null}
        <TextField
          label={t('signIn.email')}
          type="email"
          autoComplete="username"
          dir="ltr"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <TextField
          label={t('signIn.password')}
          type="password"
          autoComplete="current-password"
          dir="ltr"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {error ? <Banner tone="danger">{error}</Banner> : null}
        <div className="auth-actions">
          <Button variant="primary" type="submit" busy={pending} disabled={!email.trim() || !password}>
            {t('signIn.submit')}
          </Button>
        </div>
        <div className="auth-links">
          <Button variant="quiet" onClick={() => setView('forgot')}>
            {t('signIn.forgotPassword')}
          </Button>
          <Button variant="quiet" data-testid="to-sign-up" onClick={() => setView('sign-up')}>
            {t('signIn.signUp')}
          </Button>
        </div>
      </form>
    </AuthCard>
  );
}
