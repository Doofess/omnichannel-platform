import { Image } from 'expo-image';
import { newIdempotencyKey, useApi } from '../session/api';
import { useSession } from '../session/SessionProvider';
import { useSingleFlight } from './useActions';

/**
 * Signs this device out: tells the server (best effort, under a fresh idempotency key), then ends the local
 * session. Shared by Account and the screens a user can reach before they are admitted, where it is the only exit.
 */
export function useSignOutAction(): { pending: boolean; signOut: () => Promise<void> } {
  const api = useApi();
  const { signOut } = useSession();
  const { pending, run } = useSingleFlight();
  return {
    pending,
    signOut: () =>
      run(async () => {
        try {
          await api.signOut({}, { idempotencyKey: newIdempotencyKey() });
        } catch {
          // The server may be unreachable or already have ended the session; this device signs out either way.
        }
        // Pictures of staff cards and the branch page must not outlive the session on a shared device.
        await Promise.allSettled([Image.clearDiskCache(), Image.clearMemoryCache()]);
        await signOut();
      }),
  };
}
