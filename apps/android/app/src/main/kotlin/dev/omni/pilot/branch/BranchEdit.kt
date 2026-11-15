package dev.omni.pilot.branch

import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.staff.isStaff

/** Whether the Branch tab offers the edit buttons: the acting role holds `branch.hours_and_info` (a permission, never a role name, D335). */
fun branchEditOffered(acting: ActingContext): Boolean = acting.role.isStaff() && acting.staff.editBranchInfo

/** The Branch tab's one edit button (D413): the gallery and location editors open from inside the edit screen. */
class BranchEditActions(val info: () -> Unit)
