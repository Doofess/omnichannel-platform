package dev.omni.pilot.branch

import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.staff.isStaff

/** Whether the Branch tab offers the edit buttons: the acting role holds `branch.hours_and_info` (a permission, never a role name, D335). */
fun branchEditOffered(acting: ActingContext): Boolean = acting.role.isStaff() && acting.staff.editBranchInfo

/** The three edit buttons of the Branch tab (plan 37b ruling 18); [location] is null until the location route exists. */
class BranchEditActions(val info: () -> Unit, val gallery: () -> Unit, val location: (() -> Unit)?)
