import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { BridgeResult, DesktopChallenge } from '../../shared/bridge';
import { useBridge, useLocale } from '../app/Providers';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { TextField } from '../ui/TextField';
import { AuthCard } from './AuthCard';
import { LegalLine } from './LegalLine';
import { CodeEntry, type Refusal } from './CodeEntry';
import { isFailure, normalizePhone, problemCode, retryAfter, useFailureText, useSingleFlight, type SendCounts } from './support';

/**
 * Phone number plus WhatsApp code, the one way in for a person this PC does not remember (D376). The code screen is
 * `CodeEntry`; reception is offered there once the second code's wait is over, or at once after a further send refused for too many attempts (D461, D474), and opens at once when the server asks for it.
 * `deskOnly`: the person already waited for a code that did not come, so the number goes straight to reception.
 */
export function PhoneSignIn({
  onSignedIn,
  onDesk,
  notice,
  onBack,
  deskOnly = false,
  counts,
}: {
  onSignedIn: (accountId: string) => void;
  onDesk: (phoneE164: string, why: 'asked' | 'required') => void;
  /** Banners shown above the form (why the person is back here). */
  notice?: ReactNode;
  /** Back to the remembered photos, when there are any. */
  onBack?: (() => void) | undefined;
  deskOnly?: boolean;
  /** D461: codes sent per number on this attempt; `SignIn` owns it so it survives this screen remounting. */
  counts: SendCounts;
}) {
  const { t, lang } = useLocale();
  const bridge = useBridge();
  const failureText = useFailureText();
  const { pending, run } = useSingleFlight();
  const [input, setInput] = useState('+972');
  const [phone, setPhone] = useState('');
  const [challenge, setChallenge] = useState<DesktopChallenge | null>(null);
  const [error, setError] = useState<string | null>(null);
  const accountId = useRef<string | null>(null);
  // D497: seconds left of the wait after a send refused for a number a code already went to.
  const [waitLeft, setWaitLeft] = useState(0);

  useEffect(() => {
    if (waitLeft <= 0) return;
    const id = setInterval(() => setWaitLeft((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(id);
  }, [waitLeft > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  const problemText = (code: string) => failureText({ ok: false, problem: { status: 400, code, fieldErrors: [] } });

  const send = (e: FormEvent) => {
    e.preventDefault();
    if (waitLeft > 0) return;
    void run(async () => {
      setError(null);
      const e164 = normalizePhone(input);
      if (!e164) {
        setError(problemText('PHONE_INVALID'));
        return;
      }
      if (deskOnly) {
        onDesk(e164, 'asked');
        return;
      }
      const r = await bridge.auth.signInStart(e164, lang);
      if (!isFailure(r)) {
        counts.sent(`phone:${e164}`);
        setWaitLeft(0);
        setPhone(e164);
        setChallenge(r.data);
        return;
      }
      const code = problemCode(r);
      if (code === 'DESK_SIGN_IN_REQUIRED') onDesk(e164, 'required');
      // D497: a number a code already went to says so while the server's wait runs.
      else if (code === 'RATE_LIMITED' && counts.sendsTo(`phone:${e164}`) > 0) setWaitLeft(retryAfter(r));
      else if (code === 'RATE_LIMITED') setError(t('auth.code.rateLimited', { count: Math.max(1, Math.ceil(retryAfter(r) / 60)) }));
      else setError(failureText(r));
    });
  };

  const verify = async (challengeId: string, code: string): Promise<BridgeResult<unknown>> => {
    const r = await bridge.auth.signInVerify(challengeId, code);
    if (r.ok) accountId.current = r.data.accountId;
    return r;
  };

  const refused = (code: Refusal) => {
    if (code === 'DESK_SIGN_IN_REQUIRED') {
      onDesk(phone, 'required');
      return;
    }
    // The code is spent: start over from the number.
    setChallenge(null);
    setError(problemText(code));
  };

  if (challenge) {
    return (
      <CodeEntry
        initial={challenge}
        sends={counts.sendsTo(`phone:${phone}`)}
        onSent={() => counts.sent(`phone:${phone}`)}
        onRefusedSend={() => counts.refused(`phone:${phone}`)}
        start={() => bridge.auth.signInStart(phone, lang)}
        verify={verify}
        onVerified={() => {
          if (accountId.current) onSignedIn(accountId.current);
        }}
        onRefused={refused}
        onDesk={() => onDesk(phone, 'asked')}
        onBack={() => {
          setChallenge(null);
          setError(null);
        }}
        backLabel={t('phone.changeNumber')}
      />
    );
  }

  return (
    <AuthCard title={t('signIn.title')} lead={deskOnly ? undefined : t('phone.neutral')}>
      <form className="auth-form" onSubmit={send}>
        {notice}
        <TextField label={t('phone.field')} type="tel" dir="ltr" autoComplete="tel" value={input} onChange={(e) => setInput(e.target.value)} />
        {error ? <Banner tone="danger">{error}</Banner> : null}
        {waitLeft > 0 ? (
          <div data-testid="already-sent">
            <Banner tone="info">{t('phone.alreadySent', { seconds: waitLeft })}</Banner>
          </div>
        ) : null}
        <div className="auth-actions">
          <Button variant="primary" type="submit" busy={pending} disabled={waitLeft > 0} {...(deskOnly ? {} : { mark: 'whatsapp' as const })}>
            {deskOnly ? t('deskPending.title') : t('phone.send')}
          </Button>
          {onBack ? (
            <Button variant="quiet" disabled={pending} onClick={onBack}>
              {t('common.back')}
            </Button>
          ) : null}
        </div>
        <LegalLine />
      </form>
    </AuthCard>
  );
}
