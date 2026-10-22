import type { AdmissionResult } from '@omni/api-contract';
import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { pilotBranchId } from '../env';
import { useApi } from '../session/api';
import { useIdempotentCall } from './useActions';

export const admissionKey = (branchId: string) => ['admission', branchId] as const;

/** The last admission answer, kept so the pending screen can offer the branch's WhatsApp link. Never fetches. */
export function useLastAdmission(): AdmissionResult | undefined {
  return useQuery<AdmissionResult>({
    queryKey: admissionKey(pilotBranchId()),
    queryFn: skipToken,
    staleTime: Infinity,
  }).data;
}

/**
 * Asks the server whether the account's verified phone is registered at the pilot branch. Whatever happens, `me` is
 * invalidated afterwards, so the gate re-reads the branch entry. The caller gets the answer or the error.
 */
export function useAdmissionCheck(): () => Promise<{ result: AdmissionResult } | { error: unknown }> {
  const api = useApi();
  const queryClient = useQueryClient();
  const call = useIdempotentCall();
  return useCallback(async () => {
    const branchId = pilotBranchId();
    try {
      const result = await call(`admission:${branchId}`, (key) =>
        api.checkAdmission({ branch_id: branchId }, { idempotencyKey: key }),
      );
      queryClient.setQueryData(admissionKey(branchId), result);
      return { result };
    } catch (error) {
      return { error };
    } finally {
      await queryClient.invalidateQueries({ queryKey: ['me'] });
    }
  }, [api, call, queryClient]);
}
