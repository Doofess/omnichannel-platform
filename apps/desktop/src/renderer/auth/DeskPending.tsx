import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { Me } from '@omni/api-contract';
import { useBridge, useLocale } from '../app/Providers';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { AuthCard } from './AuthCard';
import { isFailure, useFailureText, useIdempotentCall, useSingleFlight } from './support';

/** D201. The person asked to be verified at reception: show this screen there, then check again. */
export function DeskPending({ desk }: { desk: NonNullable<Me['desk_verification']> }) {
  const { t, lang } = useLocale();
  const bridge = useBridge();
  const queryClient = useQueryClient();
  const failureText = useFailureText();
  const call = useIdempotentCall();
  const { pending, run } = useSingleFlight();
  const [error, setError] = useState<string | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['me'] });
  const open = desk.state === 'open' ? desk : null;

  const checkAgain = () =>
    run(async () => {
      setError(null);
      await refresh();
    });

  const useCode = () =>
    run(async () => {
      setError(null);
      const r = await call('desk-withdraw', (key) => bridge.api.call('withdrawDeskRequest', { idempotencyKey: key }));
      if (isFailure(r)) setError(failureText(r));
      // A closed request (approved or declined meanwhile) is also settled by re-reading the account.
      await refresh();
    });

  return (
    <AuthCard title={t('deskPending.title')} lead={t('deskPending.body')}>
      <div className="auth-form">
        {open ? (
          <>
            <p className="auth-text">{t('deskPending.reference')}</p>
            <p className="auth-ref">{open.reference}</p>
            <p className="auth-text auth-ltr">{open.phone_e164}</p>
            <p className="auth-text">{new Intl.DateTimeFormat(lang === 'he' ? 'he-IL' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Jerusalem' }).format(new Date(open.requested_at))}</p>
          </>
        ) : null}
        {error ? <Banner tone="danger">{error}</Banner> : null}
        <div className="auth-actions">
          <Button variant="primary" busy={pending} onClick={() => void checkAgain()}>
            {t('deskPending.checkAgain')}
          </Button>
          <Button disabled={pending} onClick={() => void useCode()}>
            {t('deskPending.useCode')}
          </Button>
          <Button variant="quiet" disabled={pending} onClick={() => void bridge.auth.signOut()}>
            {t('account.signOut')}
          </Button>
        </div>
      </div>
    </AuthCard>
  );
}
