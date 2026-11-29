package dev.omni.pilot.home

import androidx.compose.ui.graphics.vector.ImageVector
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.Me
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.staff.isStaff
import dev.omni.pilot.strings.K
import dev.omni.pilot.ui.AppIcons
import java.time.Instant
import java.time.LocalTime

/** The wall times, in Asia/Jerusalem, at which the greeting changes. */
private val BOUNDARIES = listOf(LocalTime.of(5, 0), LocalTime.of(12, 0), LocalTime.of(17, 0), LocalTime.of(22, 0))

/** The four parts of the day the Home title tells apart, each with the key of its greeting. */
enum class DayPart(val key: String) {
    Morning(K.GREETING_MORNING),
    Afternoon(K.GREETING_AFTERNOON),
    Evening(K.GREETING_EVENING),
    Night(K.GREETING_NIGHT),
}

/** The part of the day at [now] by the hour in Israel, never the device's zone: 05-11 morning, 12-16 afternoon, 17-21 evening, else night. */
fun dayPart(now: Instant): DayPart = when (now.atZone(JerusalemTime.ZONE).hour) {
    in 5..11 -> DayPart.Morning
    in 12..16 -> DayPart.Afternoon
    in 17..21 -> DayPart.Evening
    else -> DayPart.Night
}

/** The greeting for [now]: the key of its part of the day. */
fun greetingKey(now: Instant): String = dayPart(now).key

/** The Home title's icon for a part of the day (D440): sunrise, sun, moon behind a cloud, moon. A new part does not compile without one. */
val DayPart.icon: ImageVector
    get() = when (this) {
        DayPart.Morning -> AppIcons.SunHorizon
        DayPart.Afternoon -> AppIcons.Sun
        DayPart.Evening -> AppIcons.CloudMoon
        DayPart.Night -> AppIcons.MoonStars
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

/**
 * The name the Home greeting uses: the saved first name for the account at [branchId] acting as [role] (D542). A staff role prefers
 * the staff first name, then the member's; the member role (or none) the reverse. Blank counts as absent; null means the greeting
 * stands alone, there is no fallback to the full name.
 */
fun greetingNameFor(me: Me, branchId: String, role: ActingRole?): String? {
    val entry = me.branches.firstOrNull { it.branch_id == branchId } ?: return null
    val staff = entry.staff_first_name?.takeIf { it.isNotBlank() }
    val member = entry.member_first_name?.takeIf { it.isNotBlank() }
    return if (role != null && role.isStaff()) staff ?: member else member ?: staff
}
