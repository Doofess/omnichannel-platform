import { useQuery } from '@tanstack/react-query';
import { apptKeys } from '../appointments/queries';
import { capRange } from '../appointments/time';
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
    queryFn: async () => {
      if (member) return api.appointmentsInRange(branchId, role!, { from: range.from, to: range.to });
      // The calendar endpoint caps one request at 744 hours: a long month goes in two and is joined here.
      const parts = await Promise.all(
        capRange(range).map((r) => api.calendar(branchId, role!, { ...r, provider_staff_id: providerId! })),
      );
      if (parts.length === 1) return parts[0]!;
      const byId = new Map(parts.flat().map((a) => [a.id, a]));
      return [...byId.values()].sort(
        (a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
      );
    },
    staleTime: STALE,
  });
}
