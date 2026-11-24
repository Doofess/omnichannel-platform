package dev.omni.pilot.gate

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.Me

enum class BranchOptionState { Usable, SignedOut, AccessOff }

data class BranchOption(
    val branchId: String,
    val nameHe: String?,
    val nameEn: String?,
    val roles: List<ActingRole>,
    val state: BranchOptionState,
)

/**
 * The branches the chooser offers; the mirror of `branchOptions` in client-core, pinned by the shared
 * `branch-option-vectors.json`. Roles are [rolesAt], minus the staff roles where the staff phone does not match
 * (`staff_phone_ok == false`; absent reads as ok) and minus `member` when [staffOnly]. With roles left the row is
 * signed out or usable; with none left it is access off when staff access is off, otherwise not listed. Order: usable,
 * signed out, access off, each group in the order of `me.branches`.
 */
fun branchOptions(me: Me, staffOnly: Boolean): List<BranchOption> {
    val rows = mutableListOf<BranchOption>()
    for (b in me.branches) {
        var roles = rolesAt(me, b.branch_id)
        if (staffOnly) roles = roles.filter { it != ActingRole.member }
        val state = when {
            roles.isNotEmpty() -> if (b.signed_out == true) BranchOptionState.SignedOut else BranchOptionState.Usable
            b.staff_access_off == true -> BranchOptionState.AccessOff
            else -> continue
        }
        rows += BranchOption(b.branch_id, b.branch_name_he, b.branch_name_en, roles, state)
    }
    // sortedBy is stable, so each group keeps the order of me.branches.
    return rows.sortedBy { it.state.ordinal }
}

sealed interface BranchEntry {
    data class Enter(val branchId: String) : BranchEntry
    data class Choose(val preselect: String?) : BranchEntry
    data object None : BranchEntry
}

/**
 * Where a sign-in or cold start goes; the mirror of `branchEntry` in client-core, pinned by the shared
 * `branch-entry-vectors.json`. Only usable rows count. None: [BranchEntry.None]. One: enter it. Two or more: enter the
 * last-used branch when this is not a [fresh] sign-in and it is usable; otherwise choose, preselecting the last-used
 * branch if usable, else [fallbackBranchId] if usable, else the first usable one.
 */
fun branchEntry(options: List<BranchOption>, lastBranchId: String?, fallbackBranchId: String, fresh: Boolean): BranchEntry {
    val usable = options.filter { it.state == BranchOptionState.Usable }.map { it.branchId }
    if (usable.isEmpty()) return BranchEntry.None
    if (usable.size == 1) return BranchEntry.Enter(usable[0])
    val last = lastBranchId?.takeIf { it in usable }
    if (!fresh && last != null) return BranchEntry.Enter(last)
    return BranchEntry.Choose(last ?: fallbackBranchId.takeIf { it in usable } ?: usable[0])
}

/** The Settings "Switch branch" row shows when two or more branches are listed, in any state. */
fun showsSwitchRow(options: List<BranchOption>): Boolean = options.size >= 2
