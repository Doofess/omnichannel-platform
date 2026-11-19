import type { QueryClient } from '@tanstack/react-query';
import { clearMemberLists } from '../members/listCache';

/** Every way a session ends (sign-out, idle, revoked) drops what the last session held in memory. */
export function endSessionInMemory(queryClient: QueryClient): void {
  queryClient.clear();
  clearMemberLists();
}
