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
    val canWithdraw: Boolean,
    val canDesk: Boolean,
    val canBook: Boolean,
    val canStand: Boolean,
    val canAdd: Set<String>,
    val canExtend: Boolean,
)

/** Port of `MemberPage.tsx`'s role rules. [ownStaffId] is the acting trainer's own staff id, null when they have none. */
fun memberGates(role: ActingRole, member: Member, ownStaffId: String?): MemberGates {
    // A member never reaches a members route: nothing is offered under that role.
    if (role == ActingRole.member) {
        return MemberGates(
            canReassign = false, canSeeConsultant = false, canChangeConsultant = false, canLink = false, canUnlink = false,
            canWithdraw = false, canDesk = false, canBook = false, canStand = false, canAdd = emptySet(), canExtend = false,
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
        canLink = consultantOrManager,
        canUnlink = consultantOrManager,
        canWithdraw = consultantOrManager,
        canDesk = receptionist || manager,
        canBook = member.bookable && (!trainer || ownTrainee),
        canStand = assigned != null && (manager || (trainer && ownTrainee)),
        canAdd = buildSet {
            if (receptionist || consultantOrManager) add("counselling")
            if (consultantOrManager) add("personal")
        },
        canExtend = manager,
    )
}
