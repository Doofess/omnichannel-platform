import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useBridge, useLocale } from '../app/Providers';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { TextField } from '../ui/TextField';
import { AuthCard } from './AuthCard';
import { CodeBoxes } from './CodeBoxes';
import { isFailure, normalizePhone, problemCode, retryAfter, secondsUntil, useFailureText, useIdempotentCall, useSingleFlight } from './support';

const CODE_LENGTH = 6;

/**
 * S-02 on the desktop. The person enters a phone number, receives a six-digit WhatsApp code and verifies it. The
 * phone step counts as this session's desktop code, so `onVerified` lets the App skip the code screen.
 * Same API calls as the phone app: startPhoneChallenge, verifyPhoneChallenge, checkAdmission, openDeskRequest.
 */
export function PhoneStep({ onVerified }: { onVerified: () => void }) {
  const { t } = useLocale();
  const bridge = useBridge();
  const queryClient = useQueryClient();
  const failureText = useFailureText();
  const call = useIdempotentCall();
  const { pending, run } = useSingleFlight();
  const [step, setStep] = useState<'phone' | 'code'>('phone');
  const [input, setInput] = useState('+972');
  const [phone, setPhone] = useState('');
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [wait, setWait] = useState(0);
  const verified = useRef(false);

  const rate = (r: Parameters<typeof retryAfter>[0]) =>
    setError(t('auth.code.rateLimited', { count: Math.max(1, Math.ceil(retryAfter(r) / 60)) }));

  const send = () =>
    run(async () => {
      setError(null);
      const e164 = normalizePhone(input);
      if (!e164) {
        setError(failureText({ ok: false, problem: { status: 400, code: 'PHONE_INVALID', fieldErrors: [] } }));
        return;
      }
      const r = await call(`start:${e164}`, (key) => bridge.api.call('startPhoneChallenge', { phone_e164: e164 }, { idempotencyKey: key }));
      if (isFailure(r)) {
        if (problemCode(r) === 'RATE_LIMITED') rate(r);
        else setError(failureText(r));
        return;
      }
      verified.current = false;
      setPhone(e164);
      setChallengeId(r.data.challenge_id);
      setCode('');
      setStep('code');
      setWait(secondsUntil(r.data.resend_after));
    });

  // D201: no code arrived. A desk request lets reception verify the person; the gate then moves to desk pending.
  const openDesk = () =>
    run(async () => {
      setError(null);
      const r = await call(`desk:${phone}`, (key) =>
        bridge.api.call('openDeskRequest', { branch_id: bridge.branch.pilotBranchId, phone_e164: phone }, { idempotencyKey: key }),
      );
      if (isFailure(r)) setError(failureText(r));
      await queryClient.invalidateQueries({ queryKey: ['me'] });
    });

  const verify = (value: string) =>
    run(async () => {
      setError(null);
      if (!challengeId) return;
      if (!verified.current) {
        const r = await call(`verify:${challengeId}:${value}`, (key) =>
          bridge.api.call('verifyPhoneChallenge', challengeId, { code: value }, { idempotencyKey: key }),
        );
        if (isFailure(r)) {
          setCode('');
          if (problemCode(r) === 'CODE_UNAVAILABLE') setError(t('phone.checkFailed'));
          else if (problemCode(r) === 'RATE_LIMITED') rate(r);
          else setError(failureText(r));
          return;
        }
        // Only `verified` matters here. The answer may carry session tokens; they are never kept or shown.
        verified.current = true;
      }
      const a = await call(`admission:${bridge.branch.pilotBranchId}`, (key) =>
        bridge.api.call('checkAdmission', { branch_id: bridge.branch.pilotBranchId }, { idempotencyKey: key }),
      );
      if (isFailure(a)) {
        if (problemCode(a) === 'RATE_LIMITED') rate(a);
        else setError(failureText(a));
        return;
      }
      onVerified();
      await queryClient.invalidateQueries({ queryKey: ['me'] });
    });

  const changeNumber = () => {
    verified.current = false;
    setStep('phone');
    setChallengeId(null);
    setCode('');
    setError(null);
    setWait(0);
  };

  return (
    <AuthCard title={t('phone.title')} lead={t('phone.neutral')}>
      <div className="auth-form">
        {step === 'phone' ? (
          <TextField
            label={t('phone.field')}
            type="tel"
            dir="ltr"
            autoComplete="tel"
            value={input}
            onChange={(e) => setInput(e.target.value)}
          />
        ) : (
          <>
            <p className="auth-text">{t('phone.codeSentTo', { phone })}</p>
            <CodeBoxes length={CODE_LENGTH} value={code} disabled={pending} onChange={setCode} onComplete={(v) => void verify(v)} />
          </>
        )}
        {error ? <Banner tone="danger">{error}</Banner> : null}
        <div className="auth-actions">
          {step === 'phone' ? (
            <Button variant="primary" busy={pending} onClick={() => void send()}>
              {t('phone.send')}
            </Button>
          ) : (
            <>
              <Button variant="primary" busy={pending} disabled={code.length < CODE_LENGTH} onClick={() => void verify(code)}>
                {t('phone.verify')}
              </Button>
              <Button disabled={pending} onClick={() => void send()}>
                {t('phone.resend')}
              </Button>
              <Button variant="quiet" onClick={changeNumber}>
                {t('phone.changeNumber')}
              </Button>
              <Button variant="quiet" disabled={pending} onClick={() => void openDesk()}>
                {t('phone.deskInstead')}
              </Button>
            </>
          )}
          <Button variant="quiet" disabled={pending} onClick={() => void bridge.auth.signOut()}>
            {t('account.signOut')}
          </Button>
        </div>
        {wait > 0 && step === 'code' ? <p className="auth-text">{t('auth.code.resendIn', { seconds: wait })}</p> : null}
      </div>
    </AuthCard>
  );
}
