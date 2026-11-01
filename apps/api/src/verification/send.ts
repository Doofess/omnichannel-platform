import { DomainError } from '@omni/booking-domain';

/**
 * Waits for a code send for at most `deadlineMs`. A failure or a timeout is logged, never answered (D181): an error
 * only a registered number can produce would tell the caller that the number is registered. The user resends.
 */
export async function sendQuietly(send: Promise<void>, deadlineMs: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<'late'>((resolve) => {
    timer = setTimeout(() => resolve('late'), Math.max(0, deadlineMs));
  });
  const outcome = send.then(
    () => 'sent' as const,
    (err: unknown) => {
      const code = err instanceof DomainError ? err.code : 'UNEXPECTED';
      console.error(JSON.stringify({ level: 'error', event: 'code_send_failed', code }));
      return 'failed' as const;
    },
  );
  try {
    if ((await Promise.race([outcome, late])) === 'late') {
      console.error(JSON.stringify({ level: 'error', event: 'code_send_slow', deadline_ms: deadlineMs }));
    }
  } finally {
    clearTimeout(timer);
  }
}

/** Runs `fn`, then waits until `ms` have passed since `started`, whether it returned or threw. The wait comes after the
 * transaction has finished, so no connection is held while waiting. */
export async function atLeast<T>(started: number, ms: number, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } finally {
    const rest = ms - (performance.now() - started);
    if (rest > 0) await new Promise((resolve) => setTimeout(resolve, rest));
  }
}
