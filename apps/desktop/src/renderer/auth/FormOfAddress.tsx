import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { Me } from '@omni/api-contract';
import { useBridge, useLocale } from '../app/Providers';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { AuthCard } from './AuthCard';
import { isFailure, problemCode, useFailureText, useIdempotentCall, useSingleFlight } from './support';

type Choice = 'masculine' | 'feminine' | 'prefer_not_to_say';

/** S-08. The person picks a Hebrew form of address; it is saved against the account version. */
export function FormOfAddress({ me }: { me: Me }) {
  const { t } = useLocale();
  const bridge = useBridge();
  const queryClient = useQueryClient();
  const failureText = useFailureText();
  const call = useIdempotentCall();
  const { pending, run } = useSingleFlight();
  const [error, setError] = useState<string | null>(null);

  const save = (choice: Choice) =>
    run(async () => {
      setError(null);
      let version = me.account_version;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const expected = version;
        const r = await call(`profile:${choice}:${expected}`, (key) =>
          bridge.api.call('putSignupProfile', { form_of_address: choice, expected_version: expected }, { idempotencyKey: key }),
        );
        if (!isFailure(r)) {
          await queryClient.invalidateQueries({ queryKey: ['me'] });
          return;
        }
        // Someone changed the account since it was read: read it again and retry once with the new version.
        if (attempt === 0 && problemCode(r) === 'VERSION_CONFLICT') {
          const fresh = await bridge.api.call('me');
          if (!isFailure(fresh)) {
            version = fresh.data.account_version;
            continue;
          }
        }
        setError(failureText(r));
        return;
      }
    });

  return (
    <AuthCard title={t('formOfAddress.title')} lead={t('formOfAddress.subtitle')}>
      <div className="auth-form">
        {error ? <Banner tone="danger">{error}</Banner> : null}
        <div className="auth-actions">
          <Button disabled={pending} onClick={() => void save('masculine')}>
            {t('formOfAddress.masculine')}
          </Button>
          <Button disabled={pending} onClick={() => void save('feminine')}>
            {t('formOfAddress.feminine')}
          </Button>
          <Button disabled={pending} onClick={() => void save('prefer_not_to_say')}>
            {t('formOfAddress.preferNotToSay')}
          </Button>
        </div>
        <div className="auth-actions">
          <Button variant="quiet" disabled={pending} onClick={() => void bridge.auth.signOut()}>
            {t('account.signOut')}
          </Button>
        </div>
      </div>
    </AuthCard>
  );
}
