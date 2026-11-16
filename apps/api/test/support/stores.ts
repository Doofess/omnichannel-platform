import { DomainError } from '@omni/booking-domain';
import type { MemoryObjectStore, ObjectStore } from '../../src/media/store.js';

/**
 * `inner` with `signReads` failing STORAGE_UNAVAILABLE (signed links down), everything else working. `onSign` runs at
 * the start of every signReads call, so a test can look at what the database holds at that moment.
 */
export function signFailingStore(
  inner: MemoryObjectStore,
  onSign?: () => Promise<void>,
): ObjectStore & { signCalls: () => number } {
  let calls = 0;
  return {
    signUpload: (p) => inner.signUpload(p),
    stat: (p) => inner.stat(p),
    read: (p, max) => inner.read(p, max),
    remove: (p) => inner.remove(p),
    async signReads() {
      calls += 1;
      await onSign?.();
      throw new DomainError('STORAGE_UNAVAILABLE');
    },
    signCalls: () => calls,
  };
}
