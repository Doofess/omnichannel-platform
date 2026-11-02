import { Temporal } from 'temporal-polyfill';
import { DomainError } from './errors.js';
import { isWorkoutKind, type AppointmentKind } from './kinds.js';
import { can, type StaffRole } from './roles.js';

export type Actor = {
  role: StaffRole | 'member';
  staffId: string | null;
  memberId: string | null;
  /** The trainer currently has this appointment's member as an assigned trainee (D124/D171). */
  trainsMember: boolean;
};

export type ApptFacts = {
  kind: AppointmentKind;
  providerStaffId: string;
  memberId: string;
  /** A couples session's second member; either partner counts as the appointment's member (null or absent otherwise). */
  partnerMemberId?: string | null;
  status: 'confirmed' | 'cancelled';
  startsAt: Temporal.Instant;
};

export type ApptAction = 'move' | 'duration' | 'cancel' | 'contact' | 'prepared_reminder';

const EDIT_ACTIONS: readonly ApptAction[] = ['move', 'duration', 'cancel'];

/** Who may do what, ignoring status and time (§3.1, D100-D105, D122, D133, D136, D168, D171). */
function entitled(actor: Actor, appt: ApptFacts): ApptAction[] {
  const isProvider = actor.staffId !== null && actor.staffId === appt.providerStaffId;
  switch (actor.role) {
    case 'member':
      return actor.memberId !== null && (actor.memberId === appt.memberId || actor.memberId === appt.partnerMemberId)
        ? ['contact']
        : [];
    case 'trainer':
      // A retained session (trainer no longer assigned) is read-only (D171).
      return isWorkoutKind(appt.kind) && isProvider && actor.trainsMember
        ? ['move', 'duration', 'cancel', 'prepared_reminder']
        : [];
    case 'consultant':
      return appt.kind === 'consultant_meeting' && isProvider ? ['move', 'duration', 'cancel'] : [];
    case 'receptionist':
      return appt.kind === 'consultant_meeting' ? ['move', 'cancel'] : [];
    default: {
      // Manager family: a permission lookup, not a role name (D290).
      const mayEdit = isWorkoutKind(appt.kind)
        ? can(actor.role, 'appointments.manage_workouts')
        : can(actor.role, 'appointments.manage_consultant_meetings');
      return mayEdit ? ['move', 'duration', 'cancel'] : [];
    }
  }
}

function isPast(appt: ApptFacts, now: Temporal.Instant): boolean {
  return Temporal.Instant.compare(now, appt.startsAt) >= 0;
}

/** Actions the actor may take on the appointment right now. A cancelled appointment allows nothing. */
export function allowedActions(actor: Actor, appt: ApptFacts, now: Temporal.Instant): ApptAction[] {
  if (appt.status === 'cancelled') return [];
  const past = isPast(appt, now);
  return entitled(actor, appt).filter((a) => !(past && !can(actor.role, 'appointments.correct_after_start') && EDIT_ACTIONS.includes(a)));
}

/** Throws FORBIDDEN, APPOINTMENT_CANCELLED or APPOINTMENT_IN_PAST (D141), in that order. */
export function assertCan(action: ApptAction, actor: Actor, appt: ApptFacts, now: Temporal.Instant): void {
  if (!entitled(actor, appt).includes(action)) throw new DomainError('FORBIDDEN');
  if (appt.status === 'cancelled') throw new DomainError('APPOINTMENT_CANCELLED');
  if (EDIT_ACTIONS.includes(action) && !can(actor.role, 'appointments.correct_after_start') && isPast(appt, now)) {
    throw new DomainError('APPOINTMENT_IN_PAST');
  }
}
