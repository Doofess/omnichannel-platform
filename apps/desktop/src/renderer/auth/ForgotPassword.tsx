import { useState, type FormEvent } from 'react';
import { useBridge, useLocale } from '../app/Providers';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { TextField } from '../ui/TextField';
import { AuthCard } from './AuthCard';
import { isNetwork, useSingleFlight } from './support';

/** Sends the reset link. The answer is the same whether or not the address is registered. */
export function ForgotPassword({ initialEmail, onBack }: { initialEmail: string; onBack: () => void }) {
  const { t } = useLocale();
  const bridge = useBridge();
  const { pending, run } = useSingleFlight();
  const [email, setEmail] = useState(initialEmail);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      setError(null);
      const address = email.trim();
      if (!address) {
        setError(t('signIn.enterEmail'));
        return;
      }
      const r = await bridge.auth.resetPassword(address);
      if (!r.ok && isNetwork(r)) {
        setError(t('common.networkError'));
        return;
      }
      setSent(true);
    });
  };

  return (
    <AuthCard title={t('signIn.forgotPassword')}>
      <form className="auth-form" onSubmit={submit}>
        <TextField
          label={t('signIn.email')}
          type="email"
          autoComplete="email"
          dir="ltr"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        {error ? <Banner tone="danger">{error}</Banner> : null}
        {sent ? <Banner tone="info">{t('signIn.resetSent')}</Banner> : null}
        <div className="auth-actions">
          <Button variant="primary" type="submit" busy={pending}>
            {t('common.continue')}
          </Button>
          <Button variant="quiet" disabled={pending} onClick={onBack}>
            {t('common.back')}
          </Button>
        </div>
      </form>
    </AuthCard>
  );
}
