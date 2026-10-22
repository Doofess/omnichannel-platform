import { useCallback, useEffect, useState } from 'react';

/**
 * A whole-second countdown for resend and retry buttons. It is computed from the wall clock, so it stays right when
 * timers pause while the app is in the background. `seconds` is the initial run; 0 starts idle.
 */
export function useCountdown(seconds: number): { remaining: number; running: boolean; start: (s: number) => void } {
  const [state, setState] = useState(() => {
    const now = Date.now();
    return { endsAt: seconds > 0 ? now + seconds * 1000 : 0, now };
  });

  const active = state.endsAt > state.now;
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setState((s) => ({ ...s, now: Date.now() })), 1000);
    return () => clearInterval(id);
  }, [active, state.endsAt]);

  const start = useCallback((s: number) => {
    const now = Date.now();
    setState({ endsAt: s > 0 ? now + s * 1000 : 0, now });
  }, []);

  const remaining = Math.max(0, Math.ceil((state.endsAt - state.now) / 1000));
  return { remaining, running: remaining > 0, start };
}
