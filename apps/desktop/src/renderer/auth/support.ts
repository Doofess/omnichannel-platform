import { useCallback, useRef, useState } from 'react';
import { errorMessage } from '@omni/strings';
import { PHONE_E164 } from '@omni/api-contract';
import type { BridgeResult } from '../../shared/bridge';
import { useLocale } from '../app/Providers';
import { answerMayBeLost } from '../app/failure';

type Failure = Exclude<BridgeResult<unknown>, { ok: true }>;

export const isFailure = (r: BridgeResult<unknown>): r is Failure => !r.ok;
export const problemCode = (r: Failure): string | null => ('problem' in r ? r.problem.code : null);
export const isNetwork = (r: Failure): boolean => 'network' in r;

/** The server's resend wait for a phone code (`RESEND_AFTER_MS`, 60 s); also the default wait when none is given. */
export const RESEND_WAIT_SECONDS = 60;

/** The server's own retry-after, or undefined when the problem has none (or an unusable one). */
export function givenRetryAfter(r: Failure): number | undefined {
  const s = 'problem' in r ? r.problem.retryAfterSeconds : undefined;
  return s !== undefined && s > 0 ? Math.ceil(s) : undefined;
}

/** Seconds a rate-limited caller must wait: the server's value, otherwise 60. */
export function retryAfter(r: Failure): number {
  return givenRetryAfter(r) ?? RESEND_WAIT_SECONDS;
}

/** Whole seconds until an ISO instant, or `fallback` when it is missing, unreadable, past or implausibly far. */
export function secondsUntil(iso: string | undefined, fallback = RESEND_WAIT_SECONDS): number {
  const s = Math.ceil((Date.parse(iso ?? '') - Date.now()) / 1000);
  return Number.isFinite(s) && s >= 1 && s <= 600 ? s : fallback;
}

/** Text for a failed bridge result in the user's language and form. Never includes server text. */
export function useFailureText(): (r: Failure) => string {
  const { lang, form, t } = useLocale();
  return (r) => {
    if (isNetwork(r)) return t('common.networkError');
    const code = 'auth' in r ? 'AUTH_FLOW_FAILED' : problemCode(r);
    if (code) {
      try {
        const text = errorMessage(code as Parameters<typeof errorMessage>[0], { lang, form });
        if (typeof text === 'string' && text.length > 0) return text;
      } catch {
        // A code this build has no copy for falls through to the generic message.
      }
    }
    return t('common.unexpectedError');
  };
}

/** Israeli local numbers become +972; other + numbers are kept. Same rules as the phone app. */
export function normalizePhone(input: string): string | null {
  const compact = input.replace(/[\s\-().]/g, '');
  let e164: string;
  if (compact.startsWith('+972')) e164 = `+972${compact.slice(4).replace(/^0/, '')}`;
  else if (compact.startsWith('+')) e164 = compact;
  else if (compact.startsWith('972')) e164 = `+972${compact.slice(3).replace(/^0/, '')}`;
  else if (compact.startsWith('0')) e164 = `+972${compact.slice(1)}`;
  else return null;
  return PHONE_E164.test(e164) ? e164 : null;
}

/** Runs one handler at a time: a second press while the first is pending does nothing. */
export function useSingleFlight(): { pending: boolean; run: (fn: () => Promise<void>) => Promise<void> } {
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const run = useCallback(async (fn: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    try {
      await fn();
    } finally {
      busy.current = false;
      setPending(false);
    }
  }, []);
  return { pending, run };
}

/**
 * One idempotency key per user action. The key is reused while the same action (same signature) is retried after a
 * lost answer and replaced after a decided result.
 */
export function useIdempotentCall(): <T>(
  signature: string,
  run: (key: string) => Promise<BridgeResult<T>>,
) => Promise<BridgeResult<T>> {
  const current = useRef<{ key: string; signature: string } | null>(null);
  return useCallback(async <T,>(signature: string, run: (key: string) => Promise<BridgeResult<T>>) => {
    if (current.current?.signature !== signature) current.current = { key: crypto.randomUUID(), signature };
    const result = await run(current.current.key);
    if (!answerMayBeLost(result)) current.current = null;
    return result;
  }, []);
}

/**
 * D461: "send again" until two codes went to the number; then reception once the wait is over. Without a reception
 * option (SetPin) "send again" always stays.
 */
export function codeScreenActions(o: { sends: number; waitLeft: number; deskAvailable: boolean }): { resend: boolean; desk: boolean } {
  return { resend: !o.deskAvailable || o.sends < 2, desk: o.deskAvailable && o.sends >= 2 && o.waitLeft <= 0 };
}

/**
 * D461: codes sent per key on this sign-in attempt. `SignIn` owns the one instance, so the count outlives remounts of
 * PhoneSignIn and CodeEntry. Keys: `phone:${e164}` (PhoneSignIn), `account:${accountId}` (the quick code).
 */
export type SendCounts = {
  sendsTo: (key: string) => number;
  sent: (key: string) => void;
  /** A further send refused for too many attempts counts as the second try (D474). */
  refused: (key: string) => void;
};
export function useSendCounts(): SendCounts {
  const [counts, setCounts] = useState<Record<string, number>>({});
  const sent = useCallback((key: string) => setCounts((c) => ({ ...c, [key]: (c[key] ?? 0) + 1 })), []);
  const refused = useCallback((key: string) => setCounts((c) => ({ ...c, [key]: Math.max((c[key] ?? 0) + 1, 2) })), []);
  return { sendsTo: (key) => counts[key] ?? 0, sent, refused };
}
