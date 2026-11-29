import { PROVIDER_KIND, ROLE, allowedActions, isFundedKind, isWorkoutKind, resolveColour, traineeColour, type Actor, type ApptFacts } from '@omni/booking-domain';
import { Temporal } from 'temporal-polyfill';
import type { AppointmentRow, Viewer } from './load.js';

export function actorOf(viewer: Viewer, row: AppointmentRow): Actor {
  return { role: viewer.role, staffId: viewer.staffId, memberId: viewer.memberId, trainsMember: row.trains_member };
}

export function factsOf(row: AppointmentRow): ApptFacts {
  return {
    kind: row.kind,
    providerStaffId: row.provider_staff_id,
    memberId: row.member_id,
    partnerMemberId: row.partner_member_id,
    status: row.status,
    startsAt: Temporal.Instant.from(row.starts_at),
  };
}

/**
 * The Appointment projection for one viewer. It never carries the organization id, override reasons, or anyone
 * else's name: the member and provider names come from the same RLS-scoped read as the row.
 * Staff-only fields: `created_by`, `cancel_reason`, and (manager or the provider itself) the branch-hours flags.
 */
/** The viewer's colour of one appointment and the colour it would have without their override on it (`inherited`). */
function colourOf(row: AppointmentRow): { key: string; source: string; inherited: string } {
  const trainee = traineeColour({
    kind: row.kind,
    viewerGivesIt: row.viewer_gives,
    memberKey: row.my_member_colour,
    coupleKey: row.my_couple_colour,
  });
  const shown = resolveColour({ appointmentKey: row.my_appointment_colour, trainee, typeKey: row.my_type_colour, kind: row.kind });
  const inherited = resolveColour({ appointmentKey: null, trainee, typeKey: row.my_type_colour, kind: row.kind });
  return { ...shown, inherited: inherited.key };
}

export function toAppointment(row: AppointmentRow, viewer: Viewer, now: Temporal.Instant): Record<string, unknown> {
  const isMember = viewer.role === 'member';
  const providerKind = isWorkoutKind(row.kind) ? PROVIDER_KIND.trainer : PROVIDER_KIND.consultant;
  // D133: a trainer reading a session of its own whose member it no longer trains sees history, read-only.
  const history = viewer.role === ROLE.trainer && viewer.staffId === row.provider_staff_id && !row.trains_member;

  const out: Record<string, unknown> = {
    id: row.id,
    branch_id: row.branch_id,
    member: {
      id: row.member_id,
      ...(row.member_name === null ? {} : { display_name: row.member_name }),
      ...(row.member_first_name === null ? {} : { first_name: row.member_first_name }),
    },
    // a couples session carries its couple and the second member (D205); null for every other kind
    couple_id: row.couple_id,
    // a member reads the other participant's id beside the other's name (D225), the id the member card gives; staff read the stored pair
    partner_member_id: isMember && row.partner_member_id !== null && viewer.memberId === row.partner_member_id ? row.member_id : row.partner_member_id,
    partner_display_name: row.partner_display_name,
    provider: {
      staff_id: row.provider_staff_id,
      ...(row.provider_name === null ? {} : { display_name: row.provider_name }),
      kind: providerKind,
    },
    type: { id: row.appointment_type_id, name_he: row.type_name_he, name_en: row.type_name_en, color: row.color },
    // Plan 22 and D469: the viewer's own colour (the row carries only this viewer's overrides), `inherited` being what it
    // would be without the override on this appointment.
    colour: colourOf(row),
    starts_at: Temporal.Instant.from(row.starts_at).toString(),
    ends_at: Temporal.Instant.from(row.ends_at).toString(),
    duration_minutes: row.duration_minutes,
    status: row.status,
    version: row.version,
    unfunded_legacy: row.unfunded_legacy,
    history,
    allowed_actions: allowedActions(actorOf(viewer, row), factsOf(row), now),
  };

  if (isFundedKind(row.kind)) {
    // A counselling meeting (plan 21) reads like a trainer session here; a legacy meeting has no entry, so no credit.
    // Where the credit came from and whether it came back; never the reason of an override.
    // D133: after a reassignment the package details belong to the new trainer; a retained (history) read keeps
    // only where the credit came from and whether it came back.
    const first = creditOf(
      { found: row.credit_found, packageId: row.credit_package_id, expiredNow: row.credit_package_expired_now, returned: row.credit_returned },
      history,
    );
    if (row.kind === 'couples_session') {
      // A couples session has one credit entry per partner. `credit` is the first member's side and `partner_credit` the
      // second's; staff see both. A member sees only their own side, as `credit` (the other's funding is theirs, D225).
      const second = creditOf(
        {
          found: row.credit_partner_found,
          packageId: row.credit_partner_package_id,
          expiredNow: row.credit_partner_package_expired_now,
          returned: row.credit_partner_returned,
        },
        history,
      );
      if (isMember) {
        const own = viewer.memberId !== null && viewer.memberId === row.partner_member_id ? second : first;
        if (own !== undefined) out['credit'] = own;
      } else {
        if (first !== undefined) out['credit'] = first;
        if (second !== undefined) out['partner_credit'] = second;
      }
    } else if (first !== undefined) {
      out['credit'] = first;
    }
  }
  if (!isMember) {
    if (row.cancel_reason !== null) out['cancel_reason'] = row.cancel_reason;
    if (row.created_by_actor_id !== null && row.created_by_role !== null) {
      out['created_by'] = { actor_id: row.created_by_actor_id, role: row.created_by_role };
    }
    if (row.outside_branch_hours !== null) out['outside_branch_hours'] = row.outside_branch_hours;
    if (row.hours_revision !== null) out['hours_revision'] = row.hours_revision;
    out['provider_access_off'] = row.provider_access_off;
  }
  return out;
}

type CreditSide = { found: boolean; packageId: string | null; expiredNow: boolean | null; returned: boolean };

function creditOf(side: CreditSide, history: boolean): Record<string, unknown> | undefined {
  if (!side.found) return undefined;
  if (history) return { source: side.packageId === null ? 'manager_override' : 'package', returned: side.returned };
  return side.packageId === null
    ? { source: 'manager_override', package_expired_now: false, returned: side.returned }
    : { source: 'package', package_id: side.packageId, package_expired_now: side.expiredNow === true, returned: side.returned };
}
