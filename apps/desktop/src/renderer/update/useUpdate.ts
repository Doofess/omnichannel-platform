import { useCallback, useEffect, useRef, useState } from 'react';
import type { BridgeResult, UpdateStatus } from '../../shared/bridge';
import { useBridge } from '../app/Providers';

export interface UpdateHandle {
  /** `null` until main has answered the first time. */
  status: UpdateStatus | null;
  install: () => Promise<BridgeResult<null>>;
  /** Reads the state again; the bridge has no separate "check now". */
  refresh: () => Promise<void>;
}

/**
 * Reads `status()` once, follows `onChanged`, and runs the start-up step on mount. A change event that arrives
 * before a read answers wins over that read: it is newer.
 */
export function useUpdate(): UpdateHandle {
  const { update } = useBridge();
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const newer = useRef(false);

  useEffect(() => {
    let alive = true;
    const unsubscribe = update.onChanged((s) => {
      newer.current = true;
      if (alive) setStatus(s);
    });
    void update.status().then((s) => {
      if (alive && !newer.current) setStatus(s);
    });
    void update.startup().then((s) => {
      newer.current = true;
      if (alive) setStatus(s);
    });
    return () => {
      alive = false;
      unsubscribe();
    };
  }, [update]);

  const install = useCallback(() => update.install(), [update]);
  const refresh = useCallback(async () => {
    setStatus(await update.status());
  }, [update]);
  return { status, install, refresh };
}
