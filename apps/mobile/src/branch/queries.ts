import { useQuery } from '@tanstack/react-query';
import { useApi } from '../session/api';

/** The branch page (readable before sign-in). Links live 900 s, so the data goes stale after 5 minutes (plan 17, ruling 7). */
export function useBranchInfo(branchId: string) {
  const api = useApi();
  return useQuery({
    queryKey: ['branch-info', branchId],
    queryFn: () => api.publicBranch(branchId),
    staleTime: 300_000,
  });
}
