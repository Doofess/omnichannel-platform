package dev.omni.pilot.ui.theme

import dev.omni.pilot.api.model.Me
import dev.omni.pilot.gate.branchOptions

/** Which look is on show: `golds` is today's yellow, `gymbro` the grey default shown until an account is linked to the branch (D371, D452). */
@Suppress("EnumEntryName")
enum class Brand { gymbro, golds }

/**
 * `golds` when the account is listed at any branch (D452, D459), including the chooser itself, a branch the person is
 * signed out of and one whose access is off (the roles there are kept and come back with the access); otherwise `gymbro`.
 * [pilotBranchId] is no longer needed for the decision and stays for the callers.
 */
@Suppress("UNUSED_PARAMETER")
fun brandFor(me: Me?, pilotBranchId: String): Brand =
    if (me != null && branchOptions(me, false).isNotEmpty()) Brand.golds else Brand.gymbro
