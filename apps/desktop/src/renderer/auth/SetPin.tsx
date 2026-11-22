import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { errorMessage } from '@omni/strings';
import { useBridge, useLocale } from '../app/Providers';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { AuthCard } from './AuthCard';
import { CodeBoxes } from './CodeBoxes';
import { CodeEntry } from './CodeEntry';
import { isFailure, problemCode, useFailureText, useSingleFlight } from './support';

const PIN_LENGTH = 4;

type Phase = 'first' | 'repeat' | 'expired' | 'code' | 'unknown';

/**
 * Choosing the PIN for this computer (D379): four masked digits, then the same four again. The first entry lives in
 * a ref only until the repeat is typed; both are dropped the moment the repeat is complete, whatever the answer, so a
 * PIN is never kept after it is sent. When the 10-minute window has passed (`DESKTOP_CODE_REQUIRED`) a new WhatsApp
 * code for this tile is needed, and the person types the PIN again afterwards. There is no way to skip this screen.
 */
export function SetPin({ accountId, onDone, onSignOut }: { accountId: string; onDone: () => void; onSignOut: () => void }) {
  const { t, lang, form } = useLocale();
  const bridge = useBridge();
  const queryClient = useQueryClient();
  const failureText = useFailureText();
  const { pending, run } = useSingleFlight();
  const [phase, setPhase] = useState<Phase>('first');
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const first = useRef('');

  const signOut = (
    <Button variant="quiet" disabled={pending} onClick={onSignOut}>
      {t('account.signOut')}
    </Button>
  );

  const save = (pin: string) =>
    run(async () => {
      const r = await bridge.auth.setPin(pin);
      if (!isFailure(r)) {
        await queryClient.invalidateQueries({ queryKey: ['me', accountId] });
        onDone();
        return;
      }
      const code = problemCode(r);
      if (code === 'DESKTOP_CODE_REQUIRED') {
        setError(null);
        setPhase('expired');
      } else if (code === 'DESKTOP_DEVICE_UNKNOWN') {
        setError(failureText(r));
        setPhase('unknown');
      } else {
        setError(failureText(r));
        setPhase('first');
      }
    });

  const complete = (entered: string) => {
    setValue('');
    if (phase === 'first') {
      first.current = entered;
      setError(null);
      setPhase('repeat');
      return;
    }
    const wanted = first.current;
    first.current = '';
    if (entered !== wanted) {
      setError(t('auth.setPin.mismatch'));
      setPhase('first');
      return;
    }
    setError(null);
    void save(entered);
  };

  if (phase === 'code') {
    return (
      <CodeEntry
        knownNumber
        start={() => bridge.auth.quickStart(accountId, lang)}
        verify={(challengeId, code) => bridge.auth.quickVerify(accountId, challengeId, code)}
        onVerified={() => {
          setError(null);
          setPhase('first');
        }}
        onUnknownDevice={() => {
          setError(errorMessage('DESKTOP_DEVICE_UNKNOWN', { lang, form }));
          setPhase('unknown');
        }}
        onBack={onSignOut}
        backLabel={t('account.signOut')}
      />
    );
  }

  if (phase === 'expired') {
    return (
      <AuthCard title={t('auth.setPin.title')}>
        <div className="auth-form">
          <Banner tone="info">{t('auth.setPin.expired')}</Banner>
          <div className="auth-actions">
            <Button variant="primary" mark="whatsapp" onClick={() => setPhase('code')}>
              {t('phone.send')}
            </Button>
            {signOut}
          </div>
        </div>
      </AuthCard>
    );
  }

  if (phase === 'unknown') {
    return (
      <AuthCard title={t('auth.setPin.title')}>
        <div className="auth-form">
          {error ? <Banner tone="danger">{error}</Banner> : null}
          <div className="auth-actions">{signOut}</div>
        </div>
      </AuthCard>
    );
  }

  return (
    <AuthCard title={t('auth.setPin.title')} lead={phase === 'first' ? t('auth.setPin.body') : t('auth.setPin.repeat')}>
      <div className="auth-form">
        <CodeBoxes length={PIN_LENGTH} value={value} masked label="auth.pin.box" disabled={pending} onChange={setValue} onComplete={complete} />
        {error ? <Banner tone="danger">{error}</Banner> : null}
        <div className="auth-actions">{signOut}</div>
      </div>
    </AuthCard>
  );
}
