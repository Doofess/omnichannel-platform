import type { ApiNetworkError, ApiProblem, Mutation } from '@omni/api-client';
import { useCallback, useRef, useState } from 'react';
import { isNetworkError } from '../auth/errors';
import { newIdempotencyKey } from '../session/api';

/**
 * One write per confirm press (Review Focus 2). A press while a write is pending does nothing. The same body sent
 * again after a network error or timeout reuses the Idempotency-Key, so one write results; any other body, or a retry
 * after a problem answer, gets a new key.
 */
export function useSubmit<B, R>(send: (body: B, m: Mutation) => Promise<R>) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiProblem | ApiNetworkError | null>(null);
  const busy = useRef(false);
  const sendRef = useRef(send);
  sendRef.current = send;
  const last = useRef<{ json: string; key: string; network: boolean } | null>(null);

  const submit = useCallback(async (body: B): Promise<R | undefined> => {
    if (busy.current) return undefined;
    busy.current = true;
    setPending(true);
    setError(null);
    const json = JSON.stringify(body);
    const prev = last.current;
    const key = prev && prev.network && prev.json === json ? prev.key : newIdempotencyKey();
    last.current = { json, key, network: false };
    try {
      const result = await sendRef.current(body, { idempotencyKey: key });
      last.current = null;
      return result;
    } catch (e) {
      last.current = { json, key, network: isNetworkError(e) };
      setError(e as ApiProblem | ApiNetworkError);
      return undefined;
    } finally {
      busy.current = false;
      setPending(false);
    }
  }, []);

  const reset = useCallback(() => setError(null), []);
  return { submit, pending, error, reset };
}
