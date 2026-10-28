import { useState, type FormEvent } from 'react';
import { useBridge, useLocale } from '../app/Providers';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { TextField } from '../ui/TextField';
import { AuthCard } from './AuthCard';
import { isFailure, useFailureText, useSingleFlight } from './support';

/** Email sign-up (D255). The next step is the confirmation email; the form of address comes after the first sign-in. */
export function SignUp({
  onBack,
  onSignedIn,
}: {
  onBack: () => void;
  onSignedIn: (accountId: string) => void;
}) {
  const { t } = useLocale();
  const bridge = useBridge();
  const failureText = useFailureText();
  const { pending, run } = useSingleFlight();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [checkEmail, setCheckEmail] = useState<string | null>(null);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      setError(null);
      const address = email.trim();
      const r = await bridge.auth.signUp(address, password);
      if (isFailure(r)) {
        setError(failureText(r));
        return;
      }
      if (r.data.checkEmail) {
        setCheckEmail(address);
        return;
      }
      // No confirmation needed: the account can sign in at once.
      const s = await bridge.auth.signIn(address, password);
      if (isFailure(s)) setError(failureText(s));
      else onSignedIn(s.data.accountId);
    });
  };

  return (
    <AuthCard title={t('signIn.signUp')}>
      {checkEmail ? (
        <div className="auth-form">
          <Banner tone="info">{t('signIn.checkEmail', { email: checkEmail })}</Banner>
          <div className="auth-actions">
            <Button variant="primary" onClick={onBack}>
              {t('signIn.title')}
            </Button>
          </div>
        </div>
      ) : (
        <form className="auth-form" onSubmit={submit}>
          <TextField
            label={t('signIn.email')}
            type="email"
            autoComplete="email"
            dir="ltr"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <TextField
            label={t('signIn.password')}
            type="password"
            autoComplete="new-password"
            dir="ltr"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          {error ? <Banner tone="danger">{error}</Banner> : null}
          <div className="auth-actions">
            <Button variant="primary" type="submit" busy={pending} disabled={!email.trim() || !password}>
              {t('signIn.signUp')}
            </Button>
            <Button variant="quiet" disabled={pending} onClick={onBack}>
              {t('common.back')}
            </Button>
          </div>
        </form>
      )}
    </AuthCard>
  );
}
