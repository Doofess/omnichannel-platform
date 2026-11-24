import type { Locality } from '@omni/api-contract';
import { useQuery } from '@tanstack/react-query';
import { useBridge } from '../app/Providers';
import { isFailure, useFailureText } from '../auth/support';

/**
 * The government's list of localities for the home address (D507), read once and kept for the session. `localities` is null
 * while it loads or when loading failed; `failure` is then the existing failure text (network or unexpected) and `retry`
 * reads the list again. `enabled` false reads nothing (members have no address).
 */
export function useLocalities(enabled = true): { localities: Locality[] | null; failure: string | null; retry: () => void } {
  const bridge = useBridge();
  const failureText = useFailureText();
  const q = useQuery({
    queryKey: ['localities'],
    enabled,
    staleTime: Infinity,
    retry: false,
    queryFn: async (): Promise<Locality[]> => {
      const r = await bridge.api.call('localities');
      if (isFailure(r)) throw r;
      const list = r.data?.localities;
      if (!Array.isArray(list)) throw { ok: false, problem: { status: 500, code: 'INTERNAL', fieldErrors: [] } };
      return list;
    },
  });
  const error = q.error as Parameters<typeof failureText>[0] | null;
  return {
    localities: q.data ?? null,
    failure: error ? failureText(error) : null,
    retry: () => void q.refetch(),
  };
}
