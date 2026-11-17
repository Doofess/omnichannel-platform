import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useBridge, useLocale } from '../app/Providers';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { AuthCard } from './AuthCard';
import { isFailure, problemCode, retryAfter, useFailureText, useIdempotentCall, useSingleFlight } from './support';
import { useBranchWhatsApp } from './useBranchWhatsApp';

/** S-03. The verified phone is not registered at the branch yet: wait, message the branch, or check again. */
export function Pending() {
  const { t } = useLocale();
  const bridge = useBridge();
  const queryClient = useQueryClient();
  const failureText = useFailureText();
  const call = useIdempotentCall();
  const { pending, run } = useSingleFlight();
  const [error, setError] = useState<string | null>(null);
  const [stillPending, setStillPending] = useState(false);

  // Only a web link to the branch is offered; it comes from the public branch page.
  const whatsapp = useBranchWhatsApp(bridge.branch.pilotBranchId);

  const checkAgain = () =>
    run(async () => {
      setError(null);
      setStillPending(false);
      const branchId = bridge.branch.pilotBranchId;
      const r = await call(`admission:${branchId}`, (key) =>
        bridge.api.call('checkAdmission', { branch_id: branchId }, { idempotencyKey: key }),
      );
      if (isFailure(r)) {
        if (problemCode(r) === 'RATE_LIMITED') {
          setError(t('auth.code.rateLimited', { count: Math.max(1, Math.ceil(retryAfter(r) / 60)) }));
        } else {
          setError(failureText(r));
        }
      } else if (r.data.state !== 'admitted') {
        setStillPending(true);
      }
      await queryClient.invalidateQueries({ queryKey: ['me'] });
    });

  return (
    <AuthCard title={t('pending.title')} lead={t('pending.body')}>
      <div className="auth-form">
        {stillPending ? <Banner tone="info">{t('pending.stillPending')}</Banner> : null}
        {error ? <Banner tone="danger">{error}</Banner> : null}
        <div className="auth-actions">
          <Button variant="primary" busy={pending} onClick={() => void checkAgain()}>
            {t('pending.checkAgain')}
          </Button>
          {whatsapp ? (
            <a className="btn btn-secondary" href={whatsapp} target="_blank" rel="noreferrer">
              {t('pending.whatsapp')}
            </a>
          ) : null}
          <Button variant="quiet" disabled={pending} onClick={() => void bridge.auth.signOut()}>
            {t('account.signOut')}
          </Button>
        </div>
      </div>
    </AuthCard>
  );
}
