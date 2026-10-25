import type { ActingRole } from '@omni/api-client';
import type { BranchGalleryBody, BranchInfo, BranchInfoBody, BranchLocationBody } from '@omni/api-contract';
import { useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { isApiProblem } from '../auth/errors';
import { useIdempotentCall } from '../auth/useActions';
import { useApi } from '../session/api';

/**
 * The branch page writes. A success puts the returned page in the branch query. A `VERSION_CONFLICT` refetches it, so
 * the form shows the new version while keeping what was typed, and rethrows for the form to show the message.
 */
export function useBranchSave(branchId: string, role: ActingRole | null) {
  const api = useApi();
  const qc = useQueryClient();
  const idempotent = useIdempotentCall();

  return useMemo(() => {
    const key = ['branch-info', branchId] as const;
    const run = async (signature: string, call: (idempotencyKey: string) => Promise<BranchInfo>) => {
      try {
        const info = await idempotent(signature, call);
        qc.setQueryData(key, info);
        return info;
      } catch (e) {
        if (isApiProblem(e) && e.code === 'VERSION_CONFLICT') {
          await qc.fetchQuery({ queryKey: key, queryFn: () => api.publicBranch(branchId), staleTime: 0 }).catch(() => undefined);
        }
        throw e;
      }
    };
    return {
      saveInfo: (body: BranchInfoBody) =>
        run(`info:${JSON.stringify(body)}`, (k) => api.saveBranchInfo(branchId, body, role!, { idempotencyKey: k })),
      saveGallery: (body: BranchGalleryBody) =>
        run(`gallery:${JSON.stringify(body)}`, (k) => api.saveBranchGallery(branchId, body, role!, { idempotencyKey: k })),
      saveLocation: (body: BranchLocationBody) =>
        run(`location:${JSON.stringify(body)}`, (k) => api.saveBranchLocation(branchId, body, role!, { idempotencyKey: k })),
    };
  }, [api, qc, idempotent, branchId, role]);
}
