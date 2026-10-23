import { useCallback, useRef, useState } from 'react';
import { newIdempotencyKey } from '../session/api';
import { isApiProblem } from './errors';

/**
 * A request that may have reached the server (a timeout, a 5xx, "still running") is retried under its own key.
 * CODE_UNAVAILABLE is the exception: the server pins it to the key so a code send is never repeated by a replay,
 * and pressing send again must start a new attempt.
 */
function isRetryable(error: unknown): boolean {
  if (error instanceof Error && error.name === 'ApiNetworkError') return true;
  if (!isApiProblem(error) || error.code === 'CODE_UNAVAILABLE') return false;
  return error.status >= 500 || error.code === 'OPERATION_IN_PROGRESS';
}

/**
 * One idempotency key per user action. `call` reuses the key while the same action (same `signature`) is being
 * retried after a lost answer, and mints a new one after a success, a decided problem, or a different action.
 */
export function useIdempotentCall(): <T>(signature: string, run: (key: string) => Promise<T>) => Promise<T> {
  const current = useRef<{ key: string; signature: string } | null>(null);
  return useCallback(async <T,>(signature: string, run: (key: string) => Promise<T>): Promise<T> => {
    if (current.current?.signature !== signature) current.current = { key: newIdempotencyKey(), signature };
    const { key } = current.current;
    try {
      const value = await run(key);
      current.current = null;
      return value;
    } catch (error) {
      if (!isRetryable(error)) current.current = null;
      throw error;
    }
  }, []);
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
