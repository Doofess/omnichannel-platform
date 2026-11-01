import type { ActingRole } from '@omni/api-client';
import type { Member } from '@omni/api-contract';
import { isApiProblem } from '../auth/errors';
import { useQuery, type QueryClient } from '@tanstack/react-query';
import { useMyCard } from '../cards/queries';
import { pilotBranchId } from '../env';
import { apptKeys, invalidateBooking, useProviders } from '../appointments/queries';
import { useApi } from '../session/api';
import { useActingRole } from '../session/SessionProvider';

const STALE = 60_000;

// The role is part of every key. `one` and `upcoming` share the `member` and `appointments` prefixes, so every
// booking write refreshes them; couple and standing keys have their own prefixes.
export const memberKeys = {
  one: apptKeys.member,
  upcoming: (branchId: string, id: string, role: ActingRole | null) =>
    ['appointments', branchId, role, 'member', id, 'upcoming'] as const,
  couple: (branchId: string, coupleId: string, role: ActingRole | null) => ['couple', branchId, coupleId, role] as const,
  series: (branchId: string, profileId: string, role: ActingRole | null) =>
    ['standing', branchId, profileId, role] as const,
};

/** A reassignment can change the partner too, and both trainers' lists: refresh every member key and list. */
export async function invalidateMembers(qc: QueryClient): Promise<void> {
  await Promise.all([
    invalidateBooking(qc),
    qc.invalidateQueries({ queryKey: ['members'] }),
    qc.invalidateQueries({ queryKey: ['couple'] }),
    qc.invalidateQueries({ queryKey: ['standing'] }),
  ]);
}

export function useMember(id: string, enabled = true) {
  const api = useApi();
  const { role } = useActingRole();
  const branchId = pilotBranchId();
  return useQuery({
    queryKey: memberKeys.one(branchId, id, role),
    enabled: enabled && role !== null,
    queryFn: () => api.member(branchId, id, role!),
    staleTime: STALE,
  });
}

export function useMemberUpcoming(id: string) {
  const api = useApi();
  const { role } = useActingRole();
  const branchId = pilotBranchId();
  return useQuery({
    queryKey: memberKeys.upcoming(branchId, id, role),
    enabled: role !== null,
    queryFn: () => api.appointments(branchId, role!, { member_id: id, view: 'upcoming', limit: 20 }),
    staleTime: STALE,
  });
}

export function useCouple(coupleId: string | null) {
  const api = useApi();
  const { role } = useActingRole();
  const branchId = pilotBranchId();
  return useQuery({
    queryKey: memberKeys.couple(branchId, coupleId ?? '', role),
    enabled: role !== null && coupleId !== null,
    queryFn: () => api.couple(branchId, coupleId!, role!),
    staleTime: STALE,
  });
}

/** Every provider with an enabled trainer profile, from the provider list. */
export function useTrainers() {
  const providers = useProviders();
  return {
    ...providers,
    trainers: (providers.data ?? []).filter((p) => p.provider_profiles.some((x) => x.kind === 'trainer' && x.enabled)),
  };
}

/** The enabled `trainer` provider profile id of a staff member; null when none (or none given). */
export function useTrainerProfile(staffId: string | null): string | null {
  const providers = useProviders().data;
  if (!staffId || !providers) return null;
  const p = providers.find((x) => x.id === staffId);
  return p?.provider_profiles.find((x) => x.kind === 'trainer' && x.enabled)?.id ?? null;
}

/** The standing series of a trainer profile; off unless `enabled` (the caller decides by role and ownership). */
export function useStandingSeries(profileId: string | null, enabled: boolean) {
  const api = useApi();
  const { role } = useActingRole();
  const branchId = pilotBranchId();
  return useQuery({
    queryKey: memberKeys.series(branchId, profileId ?? '', role),
    enabled: enabled && role !== null && profileId !== null,
    queryFn: () => api.standingSeries(branchId, profileId!, role!),
    staleTime: STALE,
  });
}

/**
 * Who may manage a member's standing times (D188): a manager, or the trainer the member is assigned to. Anyone else
 * (a consultant, a receptionist, another trainer) never calls `/standing-series`. `profileId` is the member's current
 * trainer's enabled trainer profile.
 */
export function useStandingAccess(member: Member | undefined): { allowed: boolean; profileId: string | null } {
  const { role } = useActingRole();
  const branchId = pilotBranchId();
  const own = useMyCard(branchId, role === 'trainer' ? role : null).data?.staff_id ?? null;
  const trainerId = member?.assigned_trainer?.staff_id ?? null;
  const profileId = useTrainerProfile(trainerId);
  const allowed = trainerId !== null && (role === 'manager' || (role === 'trainer' && own === trainerId));
  return { allowed, profileId };
}

/** Every provider with an enabled consultant profile, from the provider list. */
export function useConsultants() {
  const providers = useProviders();
  return {
    ...providers,
    consultants: (providers.data ?? []).filter((p) => p.provider_profiles.some((x) => x.kind === 'consultant' && x.enabled)),
  };
}

/** After a VERSION_CONFLICT the member is refetched, so the next press sends the new version; the sheet keeps its input. */
export async function refetchMemberOnConflict(
  qc: QueryClient,
  api: ReturnType<typeof useApi>,
  branchId: string,
  memberId: string,
  role: ActingRole,
  e: unknown,
): Promise<void> {
  if (!isApiProblem(e) || e.code !== 'VERSION_CONFLICT') return;
  await qc
    .fetchQuery({
      queryKey: memberKeys.one(branchId, memberId, role),
      queryFn: () => api.member(branchId, memberId, role),
      staleTime: 0,
    })
    .catch(() => undefined);
}
