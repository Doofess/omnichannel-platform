package dev.omni.pilot.appointments.staff

import androidx.compose.runtime.Composable
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.AppointmentType
import dev.omni.pilot.api.model.AppointmentTypeKind
import dev.omni.pilot.api.model.Provider
import dev.omni.pilot.calendar.PeopleMenu
import dev.omni.pilot.calendar.PersonEntry
import dev.omni.pilot.staff.StaffPowers
import dev.omni.pilot.staff.roleLabel
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str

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
 * The people menu of the staff calendar (S32, D537): the tour entries first (My tours, then the other receptionists), then
 * one entry per provider choice, the one on show chosen. Null for a locked role or when there is no entry at all. A tour
 * entry's spoken name carries the word "Tour"; its role icon is the receptionist's. A provider's role icon is [kindOf], the kind of
 * calendar the acting role reads for them (the VM's `kindOf`), and its spoken name adds that role's word ("Dana, Trainer";
 * the slash form in Hebrew, as everywhere a role names another person), so the icon is not the only sign of it. Tags: `tours-<key>` (`tours-mine` for My
 * tours), `provider-<id>`; picking a tag goes to [onTours] (the key) or [onProvider] (the id).
 */
@Composable
fun peopleMenu(state: StaffCalendarState, kindOf: (Provider) -> String, onProvider: (String) -> Unit, onTours: (String) -> Unit): PeopleMenu? {
    if (state.locked) return null
    val mine = str(K.TOURS_MINE)
    val tour = str(K.TOURS_LABEL)
    val entries = state.tourEntries.map { e ->
        val name = if (e.key == MY_TOURS_KEY) mine else tour + " · " + e.name
        PersonEntry("tours-${e.key}", name, tour + ", " + (if (e.key == MY_TOURS_KEY) mine else e.name), "receptionist", true)
    } + state.providers.map { p ->
        val kind = kindOf(p)
        PersonEntry("provider-${p.id}", p.display_name, p.display_name + ", " + roleLabel(kind), kind, false)
    }
    if (entries.isEmpty()) return null
    val chosen = state.tourKey?.let { "tours-$it" } ?: state.provider?.id?.let { "provider-$it" }
    return PeopleMenu(entries, chosen) { tag ->
        if (tag.startsWith("tours-")) onTours(tag.removePrefix("tours-")) else onProvider(tag.removePrefix("provider-"))
    }
}
