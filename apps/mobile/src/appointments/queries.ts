import type { ActingRole } from '@omni/api-client';
import { useInfiniteQuery, useQuery, type QueryClient } from '@tanstack/react-query';
import { useMyCard } from '../cards/queries';
import { pilotBranchId } from '../env';
import { useApi } from '../session/api';
import { useActingRole, useMe } from '../session/SessionProvider';

const STALE = 60_000;
const PAGE = 50;

export type ListView = 'upcoming' | 'history';

// The role is part of every key (as in plan 17): the answers differ by what the acting role may see.
export const apptKeys = {
  list: (branchId: string, role: ActingRole | null, view: ListView, providerId: string | null = null) =>
    ['appointments', branchId, role, view, providerId] as const,
  next: (branchId: string, role: ActingRole | null, ownStaffId: string | null) =>
    ['appointments', branchId, role, 'next', ownStaffId] as const,
  one: (branchId: string, id: string, role: ActingRole | null) => ['appointment', branchId, id, role] as const,
  calendar: (branchId: string, role: ActingRole | null, providerId: string | null, weekStart: string) =>
    ['calendar', branchId, role, providerId, weekStart] as const,
  // Under 'calendar', so every booking write refreshes it (invalidateBooking).
  range: (branchId: string, role: ActingRole | null, providerId: string | null, from: string, to: string) =>
    ['calendar', 'range', branchId, role, providerId, from, to] as const,
  availability: (
    branchId: string,
    role: ActingRole | null,
    providerId: string,
    typeId: string,
    memberId: string | null,
    from: string,
    durationMinutes: number | null,
  ) => ['availability', branchId, role, providerId, typeId, memberId, from, durationMinutes] as const,
  types: (branchId: string, role: ActingRole | null) => ['appointment-types', branchId, role] as const,
  providers: (branchId: string, role: ActingRole | null, typeId: string | null) =>
    ['providers', branchId, role, typeId] as const,
  member: (branchId: string, memberId: string, role: ActingRole | null) => ['member', branchId, memberId, role] as const,
  members: (branchId: string, role: ActingRole | null, search: string, trainerId: string | null) =>
    ['members', branchId, role, search, trainerId] as const,
};

/** Every booking write changes what these show. */
export async function invalidateBooking(qc: QueryClient): Promise<void> {
  await Promise.all(
    ['appointments', 'calendar', 'availability', 'appointment', 'member'].map((k) =>
      qc.invalidateQueries({ queryKey: [k] }),
    ),
  );
}

export function useAppointmentList(view: ListView, providerId?: string | null) {
  const api = useApi();
  const { role } = useActingRole();
  const branchId = pilotBranchId();
  return useInfiniteQuery({
    queryKey: apptKeys.list(branchId, role, view, providerId ?? null),
    enabled: role !== null,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api.appointments(branchId, role!, {
        view,
        limit: PAGE,
        ...(providerId ? { provider_staff_id: providerId } : {}),
        ...(pageParam ? { cursor: pageParam } : {}),
      }),
    getNextPageParam: (last) => (last.page.has_more ? (last.page.next_cursor ?? undefined) : undefined),
    staleTime: STALE,
  });
}

export function useAppointment(id: string) {
  const api = useApi();
  const { role } = useActingRole();
  const branchId = pilotBranchId();
  return useQuery({
    queryKey: apptKeys.one(branchId, id, role),
    enabled: role !== null,
    queryFn: () => api.appointment(branchId, id, role!),
    staleTime: STALE,
  });
}

/** The caller's own member record; off when they have no member id at this branch. */
export function useOwnMember() {
  const api = useApi();
  const { role } = useActingRole();
  const me = useMe().data;
  const branchId = pilotBranchId();
  const memberId = me?.branches.find((b) => b.branch_id === branchId)?.member_id ?? null;
  return useQuery({
    queryKey: apptKeys.member(branchId, memberId ?? '', role),
    enabled: role !== null && memberId !== null,
    queryFn: () => api.member(branchId, memberId!, role!),
    staleTime: STALE,
  });
}

export function useAppointmentTypes() {
  const api = useApi();
  const { role } = useActingRole();
  const branchId = pilotBranchId();
  return useQuery({
    queryKey: apptKeys.types(branchId, role),
    enabled: role !== null,
    queryFn: () => api.appointmentTypes(branchId, role!),
    staleTime: STALE,
  });
}

export function useProviders(typeId?: string) {
  const api = useApi();
  const { role } = useActingRole();
  const branchId = pilotBranchId();
  return useQuery({
    queryKey: apptKeys.providers(branchId, role, typeId ?? null),
    enabled: role !== null,
    queryFn: () => api.providers(branchId, role!, typeId ? { appointment_type_id: typeId } : undefined),
    staleTime: STALE,
  });
}

/**
 * Home's next appointment (ruling 13): the member's own first upcoming row, or a trainer's or consultant's own. Other
 * roles do not ask. It sits under the `appointments` key, so every booking write refreshes it.
 */
export function useNextAppointment() {
  const api = useApi();
  const { role } = useActingRole();
  const branchId = pilotBranchId();
  const provider = role === 'trainer' || role === 'consultant';
  const ownStaffId = useMyCard(branchId, provider ? role : null).data?.staff_id ?? null;
  return useQuery({
    queryKey: apptKeys.next(branchId, role, ownStaffId),
    enabled: role === 'member' || (provider && ownStaffId !== null),
    queryFn: async () => {
      const page = await api.appointments(branchId, role!, {
        view: 'upcoming',
        ...(provider ? { provider_staff_id: ownStaffId! } : {}),
        limit: 1,
      });
      return page.data[0] ?? null;
    },
    staleTime: STALE,
  });
}

/**
 * placeholderData for a week query: while the next week of the same question loads, the screen keeps the previous
 * week's answer, so the header and strip stay on screen. Only the week (`from`, index 6) may differ; another provider,
 * type or member never borrows an answer. Callers treat `isPlaceholderData` data as not yet this week's times.
 */
export const keepOtherWeek =
  <T,>(key: readonly unknown[]) =>
  (prev: T | undefined, prevQuery: { queryKey: readonly unknown[] } | undefined): T | undefined =>
    prevQuery && prevQuery.queryKey.length === key.length && prevQuery.queryKey.every((v, i) => i === 6 || v === key[i])
      ? prev
      : undefined;
