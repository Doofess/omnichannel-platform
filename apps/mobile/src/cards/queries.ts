import type { ActingRole } from '@omni/api-client';
import { useQuery } from '@tanstack/react-query';
import { isApiProblem } from '../auth/errors';
import { useApi } from '../session/api';

// Signed links live 900 s, so these go stale after 5 minutes (plan 17, ruling 7).
const STALE = 5 * 60_000;

export function useTeam(branchId: string, role: ActingRole | null) {
  const api = useApi();
  return useQuery({
    queryKey: ['team', branchId],
    enabled: role !== null,
    queryFn: () => api.team(branchId, role!),
    staleTime: STALE,
  });
}

export function useCard(branchId: string, staffId: string, role: ActingRole | null) {
  const api = useApi();
  return useQuery({
    queryKey: ['card', branchId, staffId],
    enabled: role !== null,
    queryFn: () => api.card(branchId, staffId, role!),
    staleTime: STALE,
  });
}

/** The caller's own card; `NOT_FOUND` means they have none (not a trainer or consultant here), so the data is null. */
export function useMyCard(branchId: string, role: ActingRole | null) {
  const api = useApi();
  return useQuery({
    queryKey: ['my-card', branchId],
    enabled: role !== null,
    retry: false,
    queryFn: async () => {
      try {
        return await api.myCard(branchId, role!);
      } catch (e) {
        if (isApiProblem(e) && e.code === 'NOT_FOUND') return null;
        throw e;
      }
    },
    staleTime: STALE,
  });
}
