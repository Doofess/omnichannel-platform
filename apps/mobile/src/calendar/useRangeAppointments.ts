import { useQuery } from '@tanstack/react-query';
import { apptKeys } from '../appointments/queries';
import { pilotBranchId } from '../env';
import { useApi } from '../session/api';
import { useActingRole } from '../session/SessionProvider';

const STALE = 60_000;

/**
 * Confirmed appointments in one period (ruling 7). Staff read the chosen provider's calendar and wait until there is
 * one; a member reads their own (the server limits them to their rows). `range.key` names the period in the cache.
 */
export function useRangeAppointments(range: { from: string; to: string; key: string }, providerId: string | null) {
  const api = useApi();
  const { role } = useActingRole();
  const branchId = pilotBranchId();
  const member = role === 'member';
  return useQuery({
    queryKey: apptKeys.range(branchId, role, member ? null : providerId, range.key, range.to),
    enabled: role !== null && (member || providerId !== null),
    queryFn: () =>
      member
        ? api.appointmentsInRange(branchId, role!, { from: range.from, to: range.to })
        : api.calendar(branchId, role!, { from: range.from, to: range.to, provider_staff_id: providerId! }),
    staleTime: STALE,
  });
}
