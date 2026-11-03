import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CreditRequest } from '@omni/api-contract';
import { mayDecide, recentDecisions, seesRequests, type RequestPowers } from '@omni/client-core/requests';
import { failureOf, type Failure } from '../app/failure';
import { creditRequests, type ActingRole } from './api';

/** How often the open list (and so the sidebar badge) is re-read. */
const REFRESH_MS = 60_000;

/**
 * The open requests the acting role may see: the rows it can decide plus its own. One query per branch and role, so the
 * sidebar badge and the Requests page share it. Off for a role with no request permission (no call is made).
 */
export function useOpenRequests(branchId: string, role: ActingRole | null, powers: RequestPowers, ownStaffId: string | undefined) {
  const enabled = role !== null && seesRequests(powers);
  const q = useQuery({
    queryKey: ['credit-requests', branchId, role, 'open'],
    enabled,
    refetchOnWindowFocus: true,
    refetchInterval: REFRESH_MS,
    retry: false,
    queryFn: () => creditRequests(branchId, role!, { state: 'open' }),
  });
  const result = q.data;
  const open: CreditRequest[] = result?.ok ? result.data : [];
  const failure: Failure | null = result ? failureOf(result) : q.isError ? { kind: 'other' } : null;
  const decidable = open.filter((r) => mayDecide(r, powers, ownStaffId)).length;
  const refetch = q.refetch;
  const reload = useCallback(async () => {
    await refetch();
  }, [refetch]);
  return { open, decidable, failure, loaded: result !== undefined, reload };
}

/** Approved and rejected rows, read when the page mounts and after each decision (no polling). */
export function useRecentDecisions(branchId: string, role: ActingRole | null, enabled: boolean) {
  const [recent, setRecent] = useState<CreditRequest[]>([]);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const reload = useCallback(async () => {
    if (!enabled || role === null) return;
    const [a, r] = await Promise.all([
      creditRequests(branchId, role, { state: 'approved' }),
      creditRequests(branchId, role, { state: 'rejected' }),
    ]);
    if (live.current && a.ok && r.ok) setRecent(recentDecisions(a.data, r.data));
  }, [branchId, role, enabled]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { recent, reload };
}
