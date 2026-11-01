import { useCallback, useRef, useState } from 'react';
import type { BridgeResult } from '../../shared/bridge';
import { failureOf, type Failure } from './failure';

/**
 * One write per confirm press (Review Focus 2). A press while a write is pending does nothing and resolves
 * `undefined`. The same body sent again after a `network` failure reuses the Idempotency-Key, so one write results;
 * any other body, or a retry after a problem answer, gets a new key. The phone's `useSubmit` has the same rule.
 */
export function useSubmit<B, R>(send: (body: B, m: { idempotencyKey: string }) => Promise<BridgeResult<R>>) {
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const busy = useRef(false);
  const sendRef = useRef(send);
  sendRef.current = send;
  const last = useRef<{ json: string; key: string; network: boolean } | null>(null);

  const submit = useCallback(async (body: B): Promise<BridgeResult<R> | undefined> => {
    if (busy.current) return undefined;
    busy.current = true;
    setPending(true);
    setFailure(null);
    const json = JSON.stringify(body);
    const prev = last.current;
    const key = prev && prev.network && prev.json === json ? prev.key : crypto.randomUUID();
    last.current = { json, key, network: false };
    try {
      const result = await sendRef.current(body, { idempotencyKey: key });
      const f = failureOf(result);
      last.current = f?.kind === 'network' ? { json, key, network: true } : null;
      setFailure(f);
      return result;
    } catch {
      // The bridge never rejects; if something below it did, the answer is unknown and the retry is a new write.
      last.current = null;
      setFailure({ kind: 'other' });
      return undefined;
    } finally {
      busy.current = false;
      setPending(false);
    }
  }, []);

  const reset = useCallback(() => setFailure(null), []);
  return { submit, pending, failure, reset };
}
