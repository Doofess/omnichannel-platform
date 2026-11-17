import { useCallback, useEffect, useRef, useState } from 'react';
import { formatPhone } from '@omni/client-core';
import { errorMessage } from '@omni/strings';
import type { DeskTicket } from '../../shared/bridge';
import { useBridge, useLocale } from '../app/Providers';
import { Banner } from '../ui/Banner';
import { Button } from '../ui/Button';
import { AuthCard } from './AuthCard';
import { isFailure, problemCode, retryAfter, useFailureText, useSingleFlight } from './support';

export const DESK_POLL_MS = 5000;

type Phase =
  | { kind: 'opening' }
  | { kind: 'open'; ticket: DeskTicket }
  /** Nothing more will happen on this request; `again` says whether asking reception again makes sense. */
  | { kind: 'ended'; text: string; again: boolean };

/**
 * Sign-in by reception (D378): this PC opens a request, the person tells the desk the reference, and a receptionist
 * approves it. The status is polled only while the window is visible, and once more when it becomes visible again.
 * The request itself lives in main; this screen only holds the reference to show.
 */
export function DeskSignIn({
  phoneE164,
  why,
  onSignedIn,
  onUseCode,
}: {
  phoneE164: string;
  why: 'asked' | 'required';
  onSignedIn: (accountId: string) => void;
  onUseCode: () => void;
}) {
  const { t, lang, form } = useLocale();
  const bridge = useBridge();
  const failureText = useFailureText();
  const { pending, run } = useSingleFlight();
  const [phase, setPhase] = useState<Phase>({ kind: 'opening' });
  const started = useRef(false);
  const polling = useRef(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const open = useCallback(async () => {
    setPhase({ kind: 'opening' });
    const r = await bridge.auth.deskOpen(phoneE164);
    if (!alive.current) return;
    if (!isFailure(r)) {
      setPhase({ kind: 'open', ticket: r.data });
      return;
    }
    const text =
      problemCode(r) === 'RATE_LIMITED'
        ? t('auth.code.rateLimited', { count: Math.max(1, Math.ceil(retryAfter(r) / 60)) })
        : failureText(r);
    setPhase({ kind: 'ended', text, again: true });
  }, [bridge, phoneE164, t, failureText]);

  useEffect(() => {
    if (started.current) return;
    started.current = true; // a second effect run (React StrictMode) must not open a second request
    void open();
  }, [open]);

  const ticketOpen = phase.kind === 'open';

  const poll = useCallback(async () => {
    if (polling.current || document.visibilityState !== 'visible') return;
    polling.current = true;
    try {
      const r = await bridge.auth.deskStatus();
      if (!alive.current) return;
      if (isFailure(r)) {
        const code = problemCode(r);
        if (code === 'STAFF_GRANT_REQUIRED') setPhase({ kind: 'ended', text: failureText(r), again: false });
        else if (code === 'DESK_REQUEST_CLOSED') setPhase({ kind: 'ended', text: failureText(r), again: true });
        return; // anything else (a lost answer) is tried again at the next tick
      }
      const s = r.data;
      if (s.state === 'signed_in') onSignedIn(s.accountId);
      else if (s.state === 'declined') setPhase({ kind: 'ended', text: t('deskPending.declined'), again: true });
      else if (s.state === 'expired') setPhase({ kind: 'ended', text: t('deskSignIn.expired'), again: true });
      else if (s.state !== 'open') {
        setPhase({ kind: 'ended', text: errorMessage('DESK_REQUEST_CLOSED', { lang, form }), again: true });
      }
    } finally {
      polling.current = false;
    }
  }, [bridge, failureText, onSignedIn, t, lang, form]);

  useEffect(() => {
    if (!ticketOpen) return;
    const id = setInterval(() => void poll(), DESK_POLL_MS);
    const visible = () => {
      if (document.visibilityState === 'visible') void poll();
    };
    document.addEventListener('visibilitychange', visible);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [ticketOpen, poll]);

  const withCode = () =>
    run(async () => {
      // A request that is still open is withdrawn first, so reception no longer sees it.
      if (phase.kind === 'open') await bridge.auth.deskWithdraw();
      onUseCode();
    });

  return (
    <AuthCard title={t('deskPending.title')} lead={t('deskPending.body')}>
      <div className="auth-form">
        {why === 'required' ? <Banner tone="info">{errorMessage('DESK_SIGN_IN_REQUIRED', { lang, form })}</Banner> : null}
        {phase.kind === 'open' ? (
          <>
            <p className="auth-text">{t('deskPending.reference')}</p>
            <p className="auth-ref" data-testid="desk-reference">
              {phase.ticket.reference}
            </p>
            <p className="auth-text auth-ltr">{formatPhone(phoneE164)}</p>
          </>
        ) : null}
        {phase.kind === 'ended' ? <Banner tone="danger">{phase.text}</Banner> : null}
        <div className="auth-actions">
          {phase.kind === 'ended' && phase.again ? (
            <Button variant="primary" disabled={pending} onClick={() => void run(open)}>
              {t('common.retry')}
            </Button>
          ) : null}
          <Button disabled={pending} onClick={() => void withCode()}>
            {t('deskPending.useCode')}
          </Button>
        </div>
      </div>
    </AuthCard>
  );
}
