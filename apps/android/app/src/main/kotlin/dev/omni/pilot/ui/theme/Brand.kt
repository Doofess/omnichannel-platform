package dev.omni.pilot.ui.theme

import dev.omni.pilot.api.model.Me
import dev.omni.pilot.gate.rolesAt

/** Which look is on show: `golds` is today's yellow, `gymbro` the grey default shown until an account is linked to the branch (D371, D452). */
@Suppress("EnumEntryName")
enum class Brand { gymbro, golds }

/** `golds` exactly when the account holds a role at the pilot branch (the gate's own test for Home); otherwise `gymbro`. */
fun brandFor(me: Me?, pilotBranchId: String): Brand =
    if (me != null && rolesAt(me, pilotBranchId).isNotEmpty()) Brand.golds else Brand.gymbro
