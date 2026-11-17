import type { AppointmentType, Member, Provider } from '@omni/api-contract';
import type { StaffPowers } from '@omni/client-core/staff';
import type { StaffRole } from '../app/actingRole';

/** The id the type field uses for the Tour entry. */
export const TOUR_TYPE_ID = 'tour';

const KIND_ORDER = ['trainer_session', 'couples_session', 'consultant_meeting'];

/** Trainer sessions, couples sessions, consultant meetings; inside a kind by Hebrew name, then id. */
export function sortTypes(types: readonly AppointmentType[]): AppointmentType[] {
  const rank = (x: AppointmentType) => {
    const i = KIND_ORDER.indexOf(x.kind);
    return i < 0 ? KIND_ORDER.length : i;
  };
  return [...types].sort(
    (a, b) => rank(a) - rank(b) || a.name_he.localeCompare(b.name_he, 'he') || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

const hasProfile = (p: Provider, kind: 'trainer' | 'consultant') => p.provider_profiles.some((x) => x.enabled && x.kind === kind);

/** The staff who give this type: an enabled trainer profile for a workout kind, a consultant profile for a meeting. */
export function staffForType(type: AppointmentType | null, providers: readonly Provider[]): Provider[] {
  if (!type) return [];
  const kind = type.kind === 'consultant_meeting' ? 'consultant' : 'trainer';
  return providers.filter((p) => hasProfile(p, kind));
}

/** A role that may book tours: its own (`tours.manage_own`) or any (`tours.manage`). */
export const offersTour = (staff: StaffPowers): boolean => staff.booksOwnTours || staff.booksAnyTour;

export type StartInput = {
  /** The types this role may book, in the listed order. */
  types: readonly AppointmentType[];
  providers: readonly Provider[];
  role: StaffRole;
  ownStaffId: string | null | undefined;
  initialProviderId?: string | undefined;
  member?: Member | undefined;
  typeId?: string | undefined;
};

/** The start state of the new-appointment form (D449): what is chosen when the dialog has loaded. */
export function startChoice(input: StartInput): { typeId: string | null; providerId: string | null } {
  const { types, providers, initialProviderId, member } = input;
  const firstOf = (kind: string) => types.find((x) => x.kind === kind) ?? null;
  const listed = (type: AppointmentType | null, id: string | null | undefined) =>
    type !== null && id != null && staffForType(type, providers).some((p) => p.id === id);
  let type: AppointmentType | null = null;
  let providerId: string | null = null;

  if (input.typeId !== undefined) {
    type = types.find((x) => x.id === input.typeId) ?? null;
    if (listed(type, initialProviderId)) providerId = initialProviderId!;
  } else if (initialProviderId !== undefined) {
    const p = providers.find((x) => x.id === initialProviderId);
    // A consultant-only column starts a meeting; any other starts a trainer session, never couples.
    const wanted = p && !hasProfile(p, 'trainer') && hasProfile(p, 'consultant') ? firstOf('consultant_meeting') : firstOf('trainer_session');
    // When this role has no such type (reception books meetings only), the first listed type that person gives.
    const given = listed(wanted, initialProviderId) ? wanted : (types.find((x) => listed(x, initialProviderId)) ?? null);
    if (given) {
      type = given;
      providerId = initialProviderId;
    }
  } else if (member) {
    const trainer = firstOf('trainer_session');
    const consultant = firstOf('consultant_meeting');
    const trainerId = member.assigned_trainer?.staff_id;
    const consultantId = member.assigned_consultant?.staff_id;
    if (listed(trainer, trainerId)) {
      type = trainer;
      providerId = trainerId!;
    } else if (listed(consultant, consultantId)) {
      type = consultant;
      providerId = consultantId!;
    }
  }
  if (type === null && types.length === 1) type = types[0]!;
  return { typeId: type?.id ?? null, providerId };
}
