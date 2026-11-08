import { useRef, useState } from 'react';
import type { StringKey } from '@omni/strings';
import { useBridge, useLocale } from '../app/Providers';
import { CodeBoxes } from '../auth/CodeBoxes';
import { isFailure, problemCode, retryAfter, useFailureText, useSingleFlight } from '../auth/support';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';

const PIN_LENGTH = 4;

type Step = 'current' | 'new' | 'repeat';
const LABEL: Record<Step, StringKey> = { current: 'account.pin.current', new: 'account.pin.new', repeat: 'auth.setPin.repeat' };

/**
 * Change the PIN: the current one, the new one, the new one again, then "Save PIN" sends them once (D391: no code).
 * The entries live in refs and in the boxes only until the send, and all of them are emptied the moment it leaves, so
 * whatever the answer the person types them afresh. A locked PIN (`DESKTOP_CODE_REQUIRED`, or the fifth wrong try with
 * no tries left) only explains that the next sign-in on a computer needs a code; the person stays signed in.
 */
export function ChangePin() {
  const { t } = useLocale();
  const bridge = useBridge();
  const failureText = useFailureText();
  const { pending, run } = useSingleFlight();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>('current');
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [locked, setLocked] = useState(false);
  const [changed, setChanged] = useState(false);
  const current = useRef('');
  const next = useRef('');

  const clear = () => {
    current.current = '';
    next.current = '';
    setValue('');
  };

  const begin = () => {
    clear();
    setStep('current');
    setError(null);
    setLocked(false);
    setChanged(false);
    setOpen(true);
  };

  const close = () => {
    clear();
    setOpen(false);
  };

  const complete = (entered: string) => {
    setValue('');
    if (step === 'current') {
      current.current = entered;
      setStep('new');
    } else if (step === 'new') {
      next.current = entered;
      setStep('repeat');
    } else if (entered === next.current) {
      setValue(entered); // held until "Save PIN"
    } else {
      next.current = '';
      setError(t('auth.setPin.mismatch'));
      setStep('new');
    }
  };

  const save = () =>
    run(async () => {
      const [from, to] = [current.current, next.current];
      clear();
      setError(null);
      const r = await bridge.auth.changePin(from, to);
      if (!isFailure(r)) {
        setChanged(true);
        setOpen(false);
        return;
      }
      const code = problemCode(r);
      const left = 'problem' in r ? r.problem.attemptsLeft : undefined;
      setStep('current');
      if (code === 'DESKTOP_CODE_REQUIRED' || (code === 'PIN_INVALID' && left === 0)) {
        setLocked(true);
        setOpen(false);
      } else if (code === 'PIN_INVALID' && left === 1) setError(t('auth.pin.wrongOne'));
      else if (code === 'PIN_INVALID' && left !== undefined && left > 1) setError(t('auth.pin.wrongMany', { count: left }));
      else if (code === 'RATE_LIMITED') setError(t('auth.code.rateLimited', { count: Math.max(1, Math.ceil(retryAfter(r) / 60)) }));
      else setError(failureText(r));
    });

  return (
    <div className="account-group" role="group" aria-labelledby="account-pin">
      <span id="account-pin" className="account-label">
        {t('account.pin.label')}
      </span>
      {locked ? <Banner tone="danger">{t('account.pin.locked')}</Banner> : null}
      {changed ? (
        <span className="account-saved" role="status">
          {t('account.pin.changed')}
        </span>
      ) : null}
      {open ? (
        <div className="account-pin">
          <span>{t(LABEL[step])}</span>
          <CodeBoxes length={PIN_LENGTH} value={value} masked label="auth.pin.box" disabled={pending} onChange={setValue} onComplete={complete} />
          {error ? <Banner tone="danger">{error}</Banner> : null}
          <div className="account-actions">
            <Button variant="primary" busy={pending} disabled={step !== 'repeat' || value.length < PIN_LENGTH} onClick={() => void save()}>
              {t('auth.setPin.save')}
            </Button>
            <Button variant="quiet" disabled={pending} onClick={close}>
              {t('common.cancel')}
            </Button>
          </div>
        </div>
      ) : (
        <Button onClick={begin}>{t('account.pin.change')}</Button>
      )}
    </div>
  );
}
