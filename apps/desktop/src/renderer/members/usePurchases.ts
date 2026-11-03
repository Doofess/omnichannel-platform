import { useQuery } from '@tanstack/react-query';
import type { PurchaseHistory } from '@omni/api-contract';
import { failureOf, type Failure } from '../app/failure';
import { purchases, type ActingRole, type BridgeResult } from './api';

/**
 * A member's purchase totals and history (D329). `enabled` is the role's `history.read_counts`: without it no call is
 * made. `forbidden` is a trainer opening a member who is not their trainee: the page then shows nothing at all. A write
 * on the page invalidates the `['purchases', branchId, memberId]` prefix (every role's copy); the role is in the key so a
 * role switch never shows another role's cached reply.
 */
export function usePurchases(branchId: string, role: ActingRole, memberId: string, enabled: boolean) {
  const q = useQuery({
    queryKey: ['purchases', branchId, memberId, role],
    enabled,
    retry: false,
    queryFn: async (): Promise<PurchaseHistory> => {
      const r = await purchases(branchId, memberId, role);
      if (!r.ok) throw r;
      return r.data;
    },
  });
  const failure: Failure | null = q.isError ? (failureOf(q.error as unknown as BridgeResult<unknown>) ?? { kind: 'other' }) : null;
  const forbidden = failure?.kind === 'problem' && failure.code === 'FORBIDDEN';
  return { data: enabled ? q.data : undefined, failure: enabled ? failure : null, forbidden: enabled && forbidden, refetch: q.refetch };
}
