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

private val FAMILY = setOf(ActingRole.manager, ActingRole.vice_manager, ActingRole.fitness_manager, ActingRole.area_manager, ActingRole.chain_admin)

/** Every permission of ROLE_PERMISSIONS (packages/booking-domain/src/roles.ts) the Android gates read, for [role]. */
fun rolePermissions(role: ActingRole): Set<String> {
    val c = ActingRole.consultant
    val r = ActingRole.receptionist
    val t = ActingRole.trainer
    val noFitness = FAMILY - ActingRole.fitness_manager
    val grants = mapOf(
        "appointments.manage_workouts" to FAMILY,
        "appointments.manage_consultant_meetings" to FAMILY + r,
        "appointments.correct_after_start" to FAMILY,
        "credits.cancel_no_charge" to setOf(ActingRole.manager, ActingRole.area_manager, ActingRole.chain_admin),
        "credits.request_no_charge" to setOf(t, c, ActingRole.vice_manager, ActingRole.fitness_manager),
        "credits.grant_free_workout" to FAMILY,
        "credits.request_free_workout" to setOf(t, c, r),
        "requests.decide_free_workout" to FAMILY,
        "requests.decide_no_charge" to setOf(ActingRole.manager, ActingRole.area_manager, ActingRole.chain_admin),
        "packages.sell" to FAMILY + c,
        "packages.sell_counselling" to FAMILY + c + r,
        "packages.extend_expiry" to FAMILY,
        "members.reassign_trainer" to FAMILY + c,
        "members.couples" to FAMILY + c,
        "members.desk_verify" to noFitness + r,
        "members.activity" to noFitness,
        "members.edit_client_number" to noFitness,
        "members.register" to noFitness + r,
        "members.edit_names" to FAMILY + r + c + t,
        "availability.manage_any" to FAMILY,
        "standing.manage_any" to FAMILY,
        "branch.hours_and_info" to noFitness,
        "staff.admin" to noFitness,
        "staff.access" to setOf(ActingRole.manager, ActingRole.area_manager, ActingRole.chain_admin),
        "staff.grant_branch_manager" to setOf(ActingRole.area_manager, ActingRole.chain_admin),
        "tours.read" to FAMILY + r,
        "tours.manage_own" to setOf(r),
        "tours.manage" to noFitness,
    )
    return grants.filterValues { role in it }.keys
}

/** The staff gates of [role] under its full ROLE_PERMISSIONS entry. */
fun fullPowers(role: ActingRole): StaffPowers = staffPowers(rolePermissions(role), role)
