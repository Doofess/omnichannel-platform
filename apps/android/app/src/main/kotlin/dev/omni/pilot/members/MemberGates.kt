package dev.omni.pilot.members

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.requests.RequestPowers
import dev.omni.pilot.staff.StaffPowers
import dev.omni.pilot.staff.isStaff

/**
 * What the acting role may do on a member's page. The gates only hide what the server would refuse; the server stays the
 * authority, and a role that may not use a route never calls it. [canAdd] holds the package kinds the role may add
 * (`personal`, `counselling`).
 */
data class MemberGates(
    val canReassign: Boolean,
    val canSeeConsultant: Boolean,
    val canChangeConsultant: Boolean,
    val canLink: Boolean,
    val canUnlink: Boolean,
    val canBook: Boolean,
    val canStand: Boolean,
    val canAdd: Set<String>,
    val canExtend: Boolean,
    /** `credits.grant_free_workout`: gives a free workout directly (D308). Independent of the member's state and trainer. */
    val canGiveFree: Boolean = false,
    /** `credits.request_free_workout` without the grant: asks for one. A role that can give never asks. */
    val canAskFree: Boolean = false,
    /** `members.activity` (plan 38, D098, D335): switches the membership active or inactive and sets its expiry. */
    val canSetActivity: Boolean = false,
    /** `members.edit_client_number` (D305): corrects the client number. */
    val canEditClientNumber: Boolean = false,
    /** `members.edit_names` (L16): edits the Hebrew and English names. A trainer only for their own trainees; never on one's own record. */
    val canEditNames: Boolean = false,
    /** `members.sessions_revoke`: signs the member out of all devices. */
    val canRevokeSessions: Boolean = false,
    /** `accounts.recover`: changes the member's phone number after an ID check. */
    val canRecover: Boolean = false,
)

/**
 * Port of `MemberPane.tsx`'s gates (D335): every gate reads the acting role's permissions through [staff] and [requests],
 * except the trainer's own trainees, which is relational (the server's `entitled()`). [ownStaffId] is the acting trainer's
 * own staff id, null when they have none. [mayCouples] (`members.couples`) opens link and unlink; a personal package follows
 * `packages.sell` ([StaffPowers.sellsPersonal], D323). [ownMemberId] is the acting branch's `MeBranch.member_id`: on that
 * record session revoke, number change and names stay off.
 */
fun memberGates(
    role: ActingRole,
    member: Member,
    ownStaffId: String?,
    staff: StaffPowers,
    mayCouples: Boolean,
    requests: RequestPowers,
    ownMemberId: String? = null,
): MemberGates {
    // A member never reaches a members route: nothing is offered under that role.
    if (!role.isStaff()) {
        return MemberGates(
            canReassign = false, canSeeConsultant = false, canChangeConsultant = false, canLink = false, canUnlink = false,
            canBook = false, canStand = false, canAdd = emptySet(), canExtend = false,
        )
    }
    val trainer = role == ActingRole.trainer
    val own = ownMemberId != null && member.id == ownMemberId
    val assigned = member.assigned_trainer?.staff_id
    val ownTrainee = ownStaffId != null && ownStaffId == assigned
    return MemberGates(
        canReassign = staff.reassignsTrainer,
        canSeeConsultant = staff.handlesConsultants,
        canChangeConsultant = staff.handlesConsultants,
        canLink = mayCouples && member.bookable,
        canUnlink = mayCouples,
        canBook = member.bookable && (!trainer || ownTrainee),
        canStand = assigned != null && (staff.managesStanding || (trainer && ownTrainee)),
        canAdd = buildSet {
            if (staff.sellsCounselling) add("counselling")
            if (staff.sellsPersonal) add("personal")
        },
        canExtend = staff.extendsExpiry,
        canGiveFree = requests.giveFree,
        canAskFree = requests.requestFree && !requests.giveFree,
        canSetActivity = staff.setsActivity,
        canEditClientNumber = staff.editsClientNumber,
        // A member never edits names, their own included; a trainer edits their own trainees only (the server answers NOT_FOUND otherwise).
        canEditNames = staff.editsNames && !own && (!trainer || ownTrainee),
        // The actor never signs out or renumbers their own member record.
        canRevokeSessions = staff.revokesMemberSessions && !own,
        canRecover = staff.recoversAccounts && !own,
    )
}
