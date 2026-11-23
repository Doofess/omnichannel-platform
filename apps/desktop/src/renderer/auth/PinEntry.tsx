import { useState } from 'react';
import type { RememberedUser } from '../../shared/bridge';
import { useBridge, useLocale } from '../app/Providers';
import { Avatar } from '../ui/Avatar';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { AuthCard } from './AuthCard';
import { CodeBoxes } from './CodeBoxes';
import { isFailure, problemCode, retryAfter, useFailureText, useSingleFlight } from './support';

const PIN_LENGTH = 4;

export type CodeWhy = 'locked' | 'forgot' | 'not_set';

/**
 * A remembered person's four-digit PIN (D379). The digits leave this component's state the moment they are sent,
 * so a wrong PIN never stays on screen or in memory. The fifth wrong try answers `PIN_INVALID` with no tries left,
 * and that is the lock just like `DESKTOP_CODE_REQUIRED`: both lead to a WhatsApp code.
 */
export function PinEntry({
  user,
  onSignedIn,
  onCodeInstead,
  onUnknownDevice,
  onAccessOff,
  onBack,
}: {
  user: RememberedUser;
  onSignedIn: () => void;
  onCodeInstead: (why: CodeWhy) => void;
  onUnknownDevice: () => void;
  /** D499: every branch of this person is off; the PC keeps the tile and the PIN. */
  onAccessOff: () => void;
  onBack: () => void;
}) {
  const { t } = useLocale();
  const bridge = useBridge();
  const failureText = useFailureText();
  const { pending, run } = useSingleFlight();
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [locked, setLocked] = useState(false);
  // S03: signed out of the branch. Like the lock, the way on is a WhatsApp code; the line is the error text of the code.
  const [signedOut, setSignedOut] = useState<string | null>(null);

  const submit = (pin: string) => {
    setValue('');
    void run(async () => {
      setError(null);
      const r = await bridge.auth.pinSignIn(user.accountId, pin);
      if (!isFailure(r)) {
        onSignedIn();
        return;
      }
      const code = problemCode(r);
      const left = 'problem' in r ? r.problem.attemptsLeft : undefined;
      if (code === 'DESKTOP_DEVICE_UNKNOWN') onUnknownDevice();
      else if (code === 'STAFF_ACCESS_OFF') onAccessOff();
      else if (code === 'BRANCH_SIGNED_OUT') setSignedOut(failureText(r));
      else if (code === 'PIN_NOT_SET') onCodeInstead('not_set');
      else if (code === 'DESKTOP_CODE_REQUIRED' || (code === 'PIN_INVALID' && left === 0)) setLocked(true);
      else if (code === 'PIN_INVALID' && left === 1) setError(t('auth.pin.wrongOne'));
      else if (code === 'PIN_INVALID' && left !== undefined && left > 1) setError(t('auth.pin.wrongMany', { count: left }));
      else if (code === 'RATE_LIMITED') setError(t('auth.code.rateLimited', { count: Math.max(1, Math.ceil(retryAfter(r) / 60)) }));
      else setError(failureText(r));
    });
  };

  return (
    <AuthCard title={t('auth.pin.title')}>
      <div className="auth-form">
        <div className="pin-who">
          {user.photoDataUrl ? (
            <img className="remembered-photo" src={user.photoDataUrl} alt="" />
          ) : (
            <Avatar name={user.displayName} size={72} />
          )}
          <span className="pin-name" dir="auto">
            {user.displayName}
          </span>
        </div>
        {locked || signedOut ? (
          <Banner tone="danger">{locked ? t('auth.pin.locked') : signedOut}</Banner>
        ) : (
          <>
            <CodeBoxes length={PIN_LENGTH} value={value} masked label="auth.pin.box" disabled={pending} onChange={setValue} onComplete={submit} />
            {error ? <Banner tone="danger">{error}</Banner> : null}
          </>
        )}
        <div className="auth-actions">
          {locked || signedOut ? (
            <Button variant="primary" mark="whatsapp" onClick={() => onCodeInstead('locked')}>
              {t('phone.send')}
            </Button>
          ) : (
            <Button disabled={pending} onClick={() => onCodeInstead('forgot')}>
              {t('auth.pin.forgot')}
            </Button>
          )}
          <Button variant="quiet" disabled={pending} onClick={onBack}>
            {t('common.back')}
          </Button>
        </div>
      </div>
    </AuthCard>
  );
}
