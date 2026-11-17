package dev.omni.pilot.appointments.staff

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.AppointmentType
import dev.omni.pilot.api.model.AppointmentTypeKind
import dev.omni.pilot.api.model.Provider
import dev.omni.pilot.staff.StaffPowers

/** The id of the Tour entry in the type dropdown; no appointment type has it. */
const val TOUR_TYPE_ID = "tour"

/** Tour is a type for a role that may book tours (D450): its own, or any receptionist's. */
fun offersTour(powers: StaffPowers): Boolean = powers.booksOwnTours || powers.booksAnyTour

private fun kindsFor(role: ActingRole, powers: StaffPowers): Set<AppointmentTypeKind> {
    val workouts = setOf(AppointmentTypeKind.TRAINER_SESSION, AppointmentTypeKind.COUPLES_SESSION)
    val meetings = setOf(AppointmentTypeKind.CONSULTANT_MEETING)
    return when {
        role == ActingRole.trainer -> workouts
        role == ActingRole.consultant -> workouts + meetings
        role == ActingRole.member -> emptySet()
        else -> (if (powers.manageWorkouts) workouts else emptySet()) + (if (powers.manageConsultantMeetings) meetings else emptySet())
    }
}

private fun rank(kind: AppointmentTypeKind) = when (kind) {
    AppointmentTypeKind.TRAINER_SESSION -> 0
    AppointmentTypeKind.COUPLES_SESSION -> 1
    else -> 2
}

/**
 * The enabled types [role] may book, without Tour: trainer sessions, couples sessions, then consultant meetings, each kind
 * by Hebrew name and id. A trainer gets the two workout kinds, a consultant all three, any other role the kinds of its
 * workouts and consultant-meetings permissions.
 */
fun bookableTypes(types: List<AppointmentType>, role: ActingRole, powers: StaffPowers): List<AppointmentType> {
    val kinds = kindsFor(role, powers)
    return types.filter { it.enabled && it.kind in kinds }.sortedWith(compareBy({ rank(it.kind) }, { it.name_he }, { it.id }))
}

/**
 * The staff who give [type]: for a workout kind those with an enabled trainer profile at [branchId], for a consultant
 * meeting those with an enabled consultant profile (a consultant's own meetings are only on their own calendar), cut down
 * from [choices], the result of [providerChoices]. A person with both profiles is listed under both kinds. No type, no staff.
 */
fun providersForType(type: AppointmentType?, role: ActingRole, choices: List<Provider>, ownStaffId: String?, branchId: String): List<Provider> = when (type?.kind) {
    null -> emptyList()
    AppointmentTypeKind.CONSULTANT_MEETING -> choices.filter {
        it.hasProfile("consultant", branchId) && (role != ActingRole.consultant || (ownStaffId != null && it.id == ownStaffId))
    }
    else -> choices.filter { it.hasProfile("trainer", branchId) }
}
