package dev.omni.pilot.members

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.Member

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
)

/**
 * Port of `MemberPage.tsx`'s role rules. [ownStaffId] is the acting trainer's own staff id, null when they have none.
 * [mayCouples] (`members.couples`) opens link and unlink, [maySell] (`packages.sell`) a personal package (D323).
 */
fun memberGates(
    role: ActingRole,
    member: Member,
    ownStaffId: String?,
    mayCouples: Boolean,
    maySell: Boolean,
    mayGiveFree: Boolean = false,
    mayAskFree: Boolean = false,
): MemberGates {
    // A member never reaches a members route: nothing is offered under that role.
    if (role == ActingRole.member) {
        return MemberGates(
            canReassign = false, canSeeConsultant = false, canChangeConsultant = false, canLink = false, canUnlink = false,
            canBook = false, canStand = false, canAdd = emptySet(), canExtend = false,
        )
    }
    val manager = role == ActingRole.manager
    val consultant = role == ActingRole.consultant
    val receptionist = role == ActingRole.receptionist
    val trainer = role == ActingRole.trainer
    val assigned = member.assigned_trainer?.staff_id
    val ownTrainee = ownStaffId != null && ownStaffId == assigned
    val consultantOrManager = consultant || manager
    return MemberGates(
        canReassign = consultantOrManager,
        canSeeConsultant = receptionist || consultantOrManager,
        canChangeConsultant = receptionist || consultantOrManager,
        canLink = mayCouples && member.bookable,
        canUnlink = mayCouples,
        canBook = member.bookable && (!trainer || ownTrainee),
        canStand = assigned != null && (manager || (trainer && ownTrainee)),
        canAdd = buildSet {
            if (receptionist || consultantOrManager) add("counselling")
            if (maySell) add("personal")
        },
        canExtend = manager,
        canGiveFree = mayGiveFree,
        canAskFree = mayAskFree && !mayGiveFree,
    )
}
