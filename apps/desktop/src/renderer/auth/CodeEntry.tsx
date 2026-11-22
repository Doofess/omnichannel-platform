import { useCallback, useEffect, useRef, useState } from 'react';
import type { BridgeResult, DesktopChallenge } from '../../shared/bridge';
import { answerMayBeLost } from '../app/failure';
import { useLocale } from '../app/Providers';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { AuthCard } from './AuthCard';
import { CodeBoxes } from './CodeBoxes';
import { codeScreenActions, isFailure, problemCode, RESEND_WAIT_SECONDS, retryAfter, secondsUntil, useFailureText } from './support';

const LENGTH = 6;

export type Refusal = 'DESK_SIGN_IN_REQUIRED' | 'ACCOUNT_DISABLED' | 'RECOVERY_IN_PROGRESS';
const isRefusal = (c: string | null): c is Refusal =>
  c === 'DESK_SIGN_IN_REQUIRED' || c === 'ACCOUNT_DISABLED' || c === 'RECOVERY_IN_PROGRESS';

/**
 * The six-digit WhatsApp code, shared by the desktop code and the quick sign-in. A paste fills every box and submits.
 * The code itself is never stored or logged: it lives in this component's state until the answer comes back.
 */
export function CodeEntry({
  initial,
  start,
  verify,
  onVerified,
  onUnknownDevice,
  onRefused,
  onDesk,
  sends = 0,
  onSent,
  onRefusedSend,
  onBack,
  backLabel,
  knownNumber = false,
  resumed = false,
}: {
  /** A challenge that was already started (quick sign-in). Without it the screen starts one on mount. */
  initial?: DesktopChallenge | undefined;
  start: () => Promise<BridgeResult<DesktopChallenge>>;
  verify: (challengeId: string, code: string) => Promise<BridgeResult<unknown>>;
  onVerified: () => void;
  /** 401 DESKTOP_DEVICE_UNKNOWN: main already dropped the remembered user. */
  onUnknownDevice?: (() => void) | undefined;
  /** The server refused this sign-in for good (the code is spent); the caller decides where the person goes. */
  onRefused?: ((code: Refusal) => void) | undefined;
  /** Reception instead of a code, offered once the second code's wait is over, or at once after a further send refused for too many attempts (D461, D474). */
  onDesk?: (() => void) | undefined;
  /** Codes sent so far to this number on this sign-in attempt, including the one this screen opened with (D461). */
  sends?: number;
  /** Called after each code this screen itself starts successfully (mount and "send again"). */
  onSent?: (() => void) | undefined;
  /** Called when a further send (`sends >= 1`) is refused for too many attempts: it counts as the second try (D474). */
  onRefusedSend?: (() => void) | undefined;
  /** Gets the challenge this screen holds, which may be a later one than `initial` after "send again" (D498). */
  onBack?: ((current: DesktopChallenge | null) => void) | undefined;
  /** `initial` is an earlier code the person returned to: its resend wait is what is left, none when it is past (D498). */
  resumed?: boolean;
  backLabel?: string | undefined;
  /** The number is known to be registered (D463): a wrong code reads "the code is wrong", not the one hint. */
  knownNumber?: boolean;
}) {
  const { t } = useLocale();
  const failureText = useFailureText();
  const [challenge, setChallenge] = useState<DesktopChallenge | null>(initial ?? null);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resendLeft, setResendLeft] = useState(() => (initial ? secondsUntil(initial.resendAfter, resumed ? 0 : RESEND_WAIT_SECONDS) : 0));
  const started = useRef(Boolean(initial));
  const working = useRef(false);

  const begin = useCallback(async () => {
    setError(null);
    setBusy(true);
    const r = await start();
    setBusy(false);
    if (isFailure(r)) {
      const c = problemCode(r);
      if (c === 'RATE_LIMITED') {
        setError(t('auth.code.rateLimited', { count: Math.max(1, Math.ceil(retryAfter(r) / 60)) }));
        if (sends >= 1) {
          setResendLeft(0); // no code can arrive during the server's wait, so reception shows at once (D474)
          onRefusedSend?.();
        }
      } else if (c === 'DESKTOP_DEVICE_UNKNOWN' && onUnknownDevice) {
        onUnknownDevice();
      } else if (isRefusal(c) && onRefused) {
        onRefused(c);
      } else {
        setError(failureText(r));
      }
      return;
    }
    setChallenge(r.data);
    setValue('');
    setResendLeft(secondsUntil(r.data.resendAfter));
    onSent?.();
  }, [start, t, failureText, onUnknownDevice, onRefused, onSent, sends, onRefusedSend]);

  useEffect(() => {
    if (started.current) return;
    started.current = true; // a second effect run (React StrictMode) must not send a second code
    void begin();
  }, [begin]);

  useEffect(() => {
    if (resendLeft <= 0) return;
    const id = setInterval(() => setResendLeft((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(id);
  }, [resendLeft > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async (code: string) => {
    if (!challenge || working.current) return;
    working.current = true;
    setBusy(true);
    setError(null);
    const r = await verify(challenge.challengeId, code);
    working.current = false;
    setBusy(false);
    if (!isFailure(r)) {
      onVerified();
      return;
    }
    const c = problemCode(r);
    if (c === 'DESKTOP_DEVICE_UNKNOWN' && onUnknownDevice) {
      onUnknownDevice();
      return;
    }
    if (c === 'TEMPORARILY_UNAVAILABLE') {
      // Same challenge, same digits: the verify button tries again.
      setError(failureText(r));
      return;
    }
    setValue('');
    if (isRefusal(c) && onRefused) {
      onRefused(c);
      return;
    }
    if (answerMayBeLost(r)) {
      // The server may have spent the challenge before the answer was lost: only a new code can be trusted.
      setResendLeft(0);
      setError(t('phone.checkFailed'));
      return;
    }
    if (c === 'RATE_LIMITED') {
      setError(t('auth.code.rateLimited', { count: Math.max(1, Math.ceil(retryAfter(r) / 60)) }));
    } else if (c === 'CHALLENGE_EXPIRED') {
      setResendLeft(0);
      setError(failureText(r));
    } else if (c === 'CODE_UNAVAILABLE') {
      setResendLeft(0);
      setError(t('phone.checkFailed'));
    } else if (c === 'CHALLENGE_INVALID' && knownNumber) {
      setError(t('phone.wrongCode'));
    } else {
      setError(failureText(r));
    }
  };

  const actions = codeScreenActions({ sends, waitLeft: resendLeft, deskAvailable: Boolean(onDesk) });

  return (
    <AuthCard title={t('auth.code.title')} lead={t('auth.code.sent')}>
      <div className="auth-form">
        <CodeBoxes length={LENGTH} value={value} disabled={busy || !challenge} onChange={setValue} onComplete={(v) => void submit(v)} />
        {error ? <Banner tone="danger">{error}</Banner> : null}
        {resendLeft > 0 ? (
          <p className="auth-text">{t(actions.resend ? 'auth.code.resendIn' : 'common.tryAgainIn', { seconds: resendLeft })}</p>
        ) : null}
        <div className="auth-actions">
          <Button variant="primary" busy={busy} disabled={value.length < LENGTH} onClick={() => void submit(value)}>
            {t('phone.verify')}
          </Button>
          {actions.resend ? (
            <Button mark="whatsapp" disabled={busy || resendLeft > 0} onClick={() => void begin()}>
              {t('phone.resend')}
            </Button>
          ) : null}
          {onDesk && actions.desk ? (
            <Button variant="quiet" disabled={busy} onClick={onDesk}>
              {t('phone.deskInstead')}
            </Button>
          ) : null}
          {onBack ? (
            <Button variant="quiet" disabled={busy} onClick={() => onBack(challenge)}>
              {backLabel ?? t('common.back')}
            </Button>
          ) : null}
        </div>
      </div>
    </AuthCard>
  );
}
