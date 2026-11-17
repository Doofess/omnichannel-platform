package dev.omni.pilot.home

import androidx.compose.ui.graphics.vector.ImageVector
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.Me
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.staff.isStaff
import dev.omni.pilot.strings.K
import dev.omni.pilot.ui.TitleIcons
import java.time.Instant
import java.time.LocalTime

/** The wall times, in Asia/Jerusalem, at which the greeting changes. */
private val BOUNDARIES = listOf(LocalTime.of(5, 0), LocalTime.of(12, 0), LocalTime.of(17, 0), LocalTime.of(22, 0))

/** The greeting for [now] by the hour in Israel, never the device's zone: 05-11 morning, 12-16 afternoon, 17-21 evening, else night. */
fun greetingKey(now: Instant): String = when (now.atZone(JerusalemTime.ZONE).hour) {
    in 5..11 -> K.GREETING_MORNING
    in 12..16 -> K.GREETING_AFTERNOON
    in 17..21 -> K.GREETING_EVENING
    else -> K.GREETING_NIGHT
}

/** The Home title's icon for a greeting key (D440): sunrise, sun, moon behind a cloud, and the moon for the night. */
fun greetingIcon(key: String): ImageVector = when (key) {
    K.GREETING_MORNING -> TitleIcons.WbTwilight
    K.GREETING_AFTERNOON -> TitleIcons.WbSunny
    K.GREETING_EVENING -> TitleIcons.NightsStay
    else -> TitleIcons.Bedtime
}

/** The next 05:00, 12:00, 17:00 or 22:00 Jerusalem wall time strictly after [now]; built from wall times so clock-change days are right. */
fun nextGreetingChange(now: Instant): Instant {
    val local = now.atZone(JerusalemTime.ZONE)
    for (dayOffset in 0L..1L) {
        val date = local.toLocalDate().plusDays(dayOffset)
        for (t in BOUNDARIES) {
            val at = date.atTime(t).atZone(JerusalemTime.ZONE).toInstant()
            if (at.isAfter(now)) return at
        }
    }
    error("unreachable: every day has a boundary")
}

/**
 * The name to greet and show for the account at [branchId] acting as [role]: a staff role prefers the staff display name,
 * then the member's own; the member role (or none) the reverse. Blank counts as absent; null when neither is known.
 */
fun displayNameFor(me: Me, branchId: String, role: ActingRole?): String? {
    val entry = me.branches.firstOrNull { it.branch_id == branchId } ?: return null
    val staff = entry.staff_display_name?.takeIf { it.isNotBlank() }
    val member = entry.member_display_name?.takeIf { it.isNotBlank() }
    return if (role != null && role.isStaff()) staff ?: member else member ?: staff
}
