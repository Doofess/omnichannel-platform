package dev.omni.pilot.appointments.staff

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.AppointmentType
import dev.omni.pilot.api.model.AppointmentTypeKind
import dev.omni.pilot.api.model.Provider
import dev.omni.pilot.staff.StaffPowers
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.theme.LocalOmniColors

internal fun Provider.hasProfile(kind: String, branchId: String? = null): Boolean =
    provider_profiles.any { it.enabled && it.kind.value == kind && (branchId == null || it.branch_id == branchId) }

/**
 * Whose calendar a role may show (plan 36, D335). A trainer only their own (locked) and a consultant themselves and the
 * trainers (both relational, keyed on the role); every other role that holds a manage permission (receptionist, manager
 * family) every provider with an enabled profile at [branchId]. The server's order is kept.
 */
fun providerChoices(role: ActingRole, powers: StaffPowers, providers: List<Provider>, ownStaffId: String?, branchId: String): List<Provider> = when {
    role == ActingRole.trainer -> providers.filter { ownStaffId != null && it.id == ownStaffId }
    role == ActingRole.consultant -> providers.filter { (ownStaffId != null && it.id == ownStaffId) || it.hasProfile("trainer", branchId) }
    powers.seesAllProviders -> providers.atBranch(branchId)
    else -> emptyList()
}

/** Those with an enabled profile of any kind at [branchId], in the given order. */
internal fun List<Provider>.atBranch(branchId: String): List<Provider> =
    filter { p -> p.provider_profiles.any { it.enabled && it.branch_id == branchId } }

/**
 * Which kind of provider [provider] is for [role]: `trainer` or `consultant`. It decides the appointment type that
 * free time is read for. A consultant's own calendar is consultant time, every other provider's is trainer time; a
 * meetings-only role reads consultant time; a role that manages workouts reads the provider's profile.
 */
fun providerKindFor(role: ActingRole, powers: StaffPowers, provider: Provider?, ownStaffId: String?): String = when {
    role == ActingRole.trainer || role == ActingRole.member -> "trainer"
    role == ActingRole.consultant -> if (provider != null && provider.id == ownStaffId) "consultant" else "trainer"
    powers.meetingsOnly -> "consultant"
    powers.seesAllProviders -> if (provider != null && !provider.hasProfile("trainer") && provider.hasProfile("consultant")) "consultant" else "trainer"
    else -> "trainer"
}

/**
 * The enabled types [role] may book on a calendar of a [providerKind] provider: trainer sessions or consultant
 * meetings (a trainer only sessions, a meetings-only role only meetings, a consultant and a role that manages workouts
 * the kind that matches the provider). The staff calendar's free time keeps solo types (`couples = false`); the booking
 * form passes `couples = true`, which adds the enabled couples sessions to a trainer provider's types. Consultant
 * providers never get couples.
 */
fun typesForRole(types: List<AppointmentType>, role: ActingRole, powers: StaffPowers, providerKind: String, couples: Boolean = false): List<AppointmentType> {
    val kind = when {
        role == ActingRole.trainer -> AppointmentTypeKind.TRAINER_SESSION
        role == ActingRole.consultant -> byProvider(providerKind)
        powers.meetingsOnly -> AppointmentTypeKind.CONSULTANT_MEETING
        powers.seesAllProviders -> byProvider(providerKind)
        else -> return emptyList()
    }
    return types.filter { it.enabled && (it.kind == kind || (couples && kind == AppointmentTypeKind.TRAINER_SESSION && it.kind == AppointmentTypeKind.COUPLES_SESSION)) }
}

/** Whether [bookable] types let a role book: the calendar's plus button and Home's New appointment card (S22) both ask this. */
fun canBookTypes(bookable: List<AppointmentType>): Boolean = bookable.isNotEmpty()

/** Whether [role] can book on some provider's calendar, with no provider chosen yet (Home's New appointment card, D530). */
fun canBookSomewhere(types: List<AppointmentType>, role: ActingRole, powers: StaffPowers): Boolean =
    listOf("trainer", "consultant").any { canBookTypes(typesForRole(types, role, powers, it)) }

private fun byProvider(providerKind: String) =
    if (providerKind == "consultant") AppointmentTypeKind.CONSULTANT_MEETING else AppointmentTypeKind.TRAINER_SESSION

/**
 * A row of chips: first the tour entries (My tours, then the other receptionists, each with a diamond and the word "Tour"
 * in its accessible name), then one provider chip per choice. Nothing for a locked role or no choice at all.
 * Tags: `provider-picker`, `provider-<id>`, `tours-<key>` (`tours-mine` for My tours).
 */
@Composable
fun ProviderPicker(
    providers: List<Provider>,
    providerId: String?,
    onChange: (String) -> Unit,
    locked: Boolean,
    modifier: Modifier = Modifier,
    tourEntries: List<TourEntry> = emptyList(),
    tourKey: String? = null,
    onTours: (String) -> Unit = {},
) {
    if (locked || (providers.isEmpty() && tourEntries.isEmpty())) return
    val c = LocalOmniColors.current
    val label = str(K.APPOINTMENTS_PROVIDER_PICKER)
    Row(
        modifier.horizontalScroll(rememberScrollState()).semantics { contentDescription = label }.testTag("provider-picker"),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        for (e in tourEntries) {
            val on = e.key == tourKey
            val name = if (e.key == MY_TOURS_KEY) str(K.TOURS_MINE) else e.name
            val described = str(K.TOURS_LABEL) + ", " + name
            Surface(
                modifier = Modifier.defaultMinSize(minWidth = 72.dp, minHeight = 48.dp)
                    .selectable(selected = on, role = Role.Button, onClick = { onTours(e.key) })
                    .semantics { contentDescription = described }
                    .testTag("tours-${e.key}"),
                shape = RoundedCornerShape(24.dp),
                color = if (on) c.accent else c.bg,
                border = BorderStroke(2.dp, if (on) c.text else c.border),
            ) {
                Text(
                    (if (on) "✓ " else "") + (if (e.key == MY_TOURS_KEY) name else str(K.TOURS_LABEL) + " · " + name),
                    color = if (on) c.onAccent else c.text,
                    fontWeight = if (on) FontWeight.Bold else FontWeight.Normal,
                    modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp),
                )
            }
        }
        for (p in providers) {
            val on = tourKey == null && p.id == providerId
            Surface(
                modifier = Modifier.defaultMinSize(minWidth = 72.dp, minHeight = 48.dp)
                    .selectable(selected = on, role = Role.Button, onClick = { onChange(p.id) })
                    .testTag("provider-${p.id}"),
                shape = RoundedCornerShape(24.dp),
                color = if (on) c.accent else c.bg,
                border = BorderStroke(2.dp, if (on) c.text else c.border),
            ) {
                Text(
                    (if (on) "✓ " else "") + p.display_name,
                    color = if (on) c.onAccent else c.text,
                    fontWeight = if (on) FontWeight.Bold else FontWeight.Normal,
                    modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp),
                )
            }
        }
    }
}
