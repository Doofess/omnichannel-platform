package dev.omni.pilot.staff

import dev.omni.pilot.api.ActingRole

/** The two appointment permissions of ROLE_PERMISSIONS (packages/booking-domain/src/roles.ts), for gate tests. */
fun rolePowers(role: ActingRole): StaffPowers {
    val family = setOf(ActingRole.manager, ActingRole.vice_manager, ActingRole.fitness_manager, ActingRole.area_manager, ActingRole.chain_admin)
    val perms = buildSet {
        if (role in family) add("appointments.manage_workouts")
        if (role in family || role == ActingRole.receptionist) add("appointments.manage_consultant_meetings")
    }
    return staffPowers(perms, role)
}
