import { useCallback, useRef, useState } from 'react';
import { errorMessage } from '@omni/strings';
import { PHONE_E164 } from '@omni/api-contract';
import type { BridgeResult } from '../../shared/bridge';
import { useLocale } from '../app/Providers';

type Failure = Exclude<BridgeResult<unknown>, { ok: true }>;

export const isFailure = (r: BridgeResult<unknown>): r is Failure => !r.ok;
export const problemCode = (r: Failure): string | null => ('problem' in r ? r.problem.code : null);
export const isNetwork = (r: Failure): boolean => 'network' in r;

/** Seconds a rate-limited caller must wait: the server's value, otherwise 60. */
export function retryAfter(r: Failure): number {
  const s = 'problem' in r ? r.problem.retryAfterSeconds : undefined;
  return s !== undefined && s > 0 ? Math.ceil(s) : 60;
}

/** Whole seconds until an ISO instant, or `fallback` when it is missing, unreadable, past or implausibly far. */
export function secondsUntil(iso: string | undefined, fallback = 60): number {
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
    const retryable =
      !result.ok && ('network' in result || ('problem' in result && (result.problem.status >= 500 || result.problem.code === 'OPERATION_IN_PROGRESS') && result.problem.code !== 'CODE_UNAVAILABLE'));
    if (!retryable) current.current = null;
    return result;
  }, []);
}
