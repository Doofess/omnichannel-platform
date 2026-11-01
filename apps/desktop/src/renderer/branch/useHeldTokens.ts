import { useCallback, useEffect, useRef } from 'react';
import { useBridge } from '../app/Providers';

/**
 * Prepared files this dialog chose and has not used up. Main holds their bytes behind a token; a token still held when
 * the dialog goes away, or one that was replaced or removed, is told to main so the bytes do not wait for the 30 minute
 * expiry.
 */
export function useHeldTokens(): { hold(token: string): void; release(token: string): void } {
  const bridge = useBridge();
  const held = useRef(new Set<string>());
  useEffect(
    () => () => {
      for (const token of held.current) void bridge.media.discard(token);
      held.current.clear();
    },
    [bridge],
  );
  const hold = useCallback((token: string) => void held.current.add(token), []);
  const release = useCallback(
    (token: string) => {
      if (held.current.delete(token)) void bridge.media.discard(token);
    },
    [bridge],
  );
  return { hold, release };
}
