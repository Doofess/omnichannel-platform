package dev.omni.pilot.members

import androidx.compose.runtime.Composable
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.Strings
import dev.omni.pilot.strings.formFor

/** Copy about [member] uses the member's own form of address (D149, D152). */
@Composable
internal fun about(member: Member, key: String, vararg args: Pair<String, Any>): String =
    Strings.tAbout(formFor(member.form_of_address), key, LocalStrings.current, mapOf(*args))
