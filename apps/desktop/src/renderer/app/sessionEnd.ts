import type { QueryClient } from '@tanstack/react-query';
import { clearMemberLists } from '../members/listCache';

/** Every way a session ends (sign-out, idle, revoked) drops what the last session held in memory. */
export function endSessionInMemory(queryClient: QueryClient): void {
  queryClient.clear();
  clearMemberLists();
}

/**
 * A branch ends or the person switches: nothing the last branch loaded may show in the next one. Every query goes but
 * the account's (`me`), and so does the kept members list. A late answer for a removed query reaches no screen.
 */
export function clearBranchQueries(queryClient: QueryClient): void {
  queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' });
  clearMemberLists();
}
