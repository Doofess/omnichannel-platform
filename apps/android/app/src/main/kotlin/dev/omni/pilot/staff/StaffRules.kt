package dev.omni.pilot.staff

import dev.omni.pilot.api.ActingRole

// Port of `@omni/client-core/staff` (plan 36; D325, D332-D335). Every gate is a pure function of the acting role's
// permission list from /me, except the relational rulings below. The rank table and the grant rule port `ROLE_RANK` and
// `mayGrant` of packages/booking-domain/src/roles.ts.

data class StaffPowers(
    val manageWorkouts: Boolean,
    val manageConsultantMeetings: Boolean,
    /** Consultant meetings only: manage_consultant_meetings without manage_workouts (the receptionist). */
    val meetingsOnly: Boolean,
    val seesAllProviders: Boolean,
    val correctAfterStart: Boolean,
    val editBranchInfo: Boolean,
    val deskVerify: Boolean,
    val reassignsTrainer: Boolean,
    /** Switch a member active or inactive and set the membership expiry (`members.activity`, plan 38). */
    val setsActivity: Boolean,
    /** Correct a member's client number (`members.edit_client_number`, plan 38). */
    val editsClientNumber: Boolean,
    /** Edit a member's Hebrew and English names (`members.edit_names`, L16). */
    val editsNames: Boolean,
    /** Register a member's phone (`members.register`, D466): receptionists and the manager family except the fitness manager. */
    val registersMembers: Boolean,
    /** Mirrors mayHandleConsultants on the server: the consultant role or manage_consultant_meetings. */
    val handlesConsultants: Boolean,
    val sellsPersonal: Boolean,
    val sellsCounselling: Boolean,
    val extendsExpiry: Boolean,
    val managesStanding: Boolean,
    val managesAvailability: Boolean,
    val staffAdmin: Boolean,
    /** Turn a staff member's access to the branch off and on (`staff.access`, D499). */
    val staffAccess: Boolean,
    val grantBranchManager: Boolean,
    /** Edit any card's hidden flags and, with a reason, its content (`cards.manage`, plan 37b ruling 1). */
    val manageCards: Boolean,
    /** Sign a member out of all devices (`members.sessions_revoke`, P1). */
    val revokesMemberSessions: Boolean,
    /** Sign a staff member out of all devices (`staff.sessions_revoke`, P1). */
    val revokesStaffSessions: Boolean,
    /** Change a person's phone number after an ID check (`accounts.recover`, P1). */
    val recoversAccounts: Boolean,
    /** Read receptionist tours (`tours.read`): the calendar's tour entries. */
    val seesTours: Boolean,
    /** Book, move, cancel and mark one's own tours (`tours.manage_own`). */
    val booksOwnTours: Boolean,
    /** Book for any receptionist of the branch and change the giver (`tours.manage`). */
    val booksAnyTour: Boolean,
)

fun staffPowers(permissions: Set<String>, role: ActingRole): StaffPowers {
    fun has(p: String) = p in permissions
    val manageWorkouts = has("appointments.manage_workouts")
    val manageMeetings = has("appointments.manage_consultant_meetings")
    return StaffPowers(
        manageWorkouts = manageWorkouts,
        manageConsultantMeetings = manageMeetings,
        meetingsOnly = manageMeetings && !manageWorkouts,
        seesAllProviders = manageWorkouts || manageMeetings,
        correctAfterStart = has("appointments.correct_after_start"),
        editBranchInfo = has("branch.hours_and_info"),
        deskVerify = has("members.desk_verify"),
        reassignsTrainer = has("members.reassign_trainer"),
        setsActivity = has("members.activity"),
        editsClientNumber = has("members.edit_client_number"),
        editsNames = has("members.edit_names"),
        registersMembers = has("members.register"),
        // Ruling carried from the TypeScript: a consultant whose permission list is absent (empty here) handles nothing.
        handlesConsultants = (permissions.isNotEmpty() && role == ActingRole.consultant) || manageMeetings,
        sellsPersonal = has("packages.sell"),
        sellsCounselling = has("packages.sell_counselling"),
        extendsExpiry = has("packages.extend_expiry"),
        managesStanding = has("standing.manage_any"),
        managesAvailability = has("availability.manage_any"),
        staffAdmin = has("staff.admin"),
        staffAccess = has("staff.access"),
        grantBranchManager = has("staff.grant_branch_manager"),
        manageCards = has("cards.manage"),
        revokesMemberSessions = has("members.sessions_revoke"),
        revokesStaffSessions = has("staff.sessions_revoke"),
        recoversAccounts = has("accounts.recover"),
        seesTours = has("tours.read"),
        booksOwnTours = has("tours.manage_own"),
        booksAnyTour = has("tours.manage"),
    )
}

fun ActingRole.isStaff(): Boolean = this != ActingRole.member

fun mayHandoff(role: ActingRole, p: StaffPowers): Boolean = role == ActingRole.trainer || p.manageWorkouts

fun mayStandSeries(p: StaffPowers, role: ActingRole, ownStaffId: String?, trainerId: String?): Boolean =
    trainerId != null && (p.managesStanding || (role == ActingRole.trainer && ownStaffId == trainerId))

/** The staff roles from highest to lowest (STAFF_ORDER of client-core). */
private val STAFF_ORDER = listOf(
    ActingRole.chain_admin, ActingRole.area_manager, ActingRole.manager, ActingRole.vice_manager,
    ActingRole.fitness_manager, ActingRole.receptionist, ActingRole.consultant, ActingRole.trainer,
)

private val ORDER_NAMES = STAFF_ORDER.map { it.wire }

private fun rank(role: ActingRole): Int = when (role) {
    ActingRole.chain_admin -> 5
    ActingRole.area_manager -> 4
    ActingRole.manager -> 3
    ActingRole.vice_manager -> 2
    ActingRole.fitness_manager, ActingRole.trainer, ActingRole.consultant, ActingRole.receptionist -> 1
    ActingRole.member -> 0
}

/** D297: area manager and chain admin are operator-only; a branch manager needs grant_branch_manager; others need staff.admin and no higher rank. */
private fun mayGrant(granter: ActingRole, target: ActingRole): Boolean {
    if (target == ActingRole.area_manager || target == ActingRole.chain_admin) return false
    return when (granter) {
        ActingRole.member -> false
        else -> if (target == ActingRole.manager) granterHoldsBranchManagerGrant(granter) else granterHoldsStaffAdmin(granter) && rank(target) <= rank(granter)
    }
}

// The grant permissions per role from ROLE_PERMISSIONS: staff.admin is held by manager, vice_manager, area_manager and
// chain_admin; staff.grant_branch_manager by area_manager and chain_admin.
private fun granterHoldsStaffAdmin(r: ActingRole) =
    r == ActingRole.manager || r == ActingRole.vice_manager || r == ActingRole.area_manager || r == ActingRole.chain_admin

private fun granterHoldsBranchManagerGrant(r: ActingRole) = r == ActingRole.area_manager || r == ActingRole.chain_admin

/** The roles [acting] may grant (D297), in staff order. A member, with no staff role, grants none. */
fun grantableRoles(acting: ActingRole): List<ActingRole> = STAFF_ORDER.filter { mayGrant(acting, it) }

/** Whether the server's access switch accepts the row: it needs mayGrant for every live role (an unknown name never passes). */
fun mayGrantAll(roles: List<String>, acting: ActingRole): Boolean {
    val ok = grantableRoles(acting).map { it.wire }
    return roles.all { it in ok }
}

/** Whether any known role in [roles] ranks above the acting role (the server's staff_outranks_actor). */
fun outranks(roles: List<String>, acting: ActingRole): Boolean {
    val own = rank(acting)
    return roles.any { name -> STAFF_ORDER.firstOrNull { it.wire == name }?.let { rank(it) > own } ?: false }
}

fun sortRoles(roles: List<String>): List<String> =
    roles.sortedBy { ORDER_NAMES.indexOf(it).let { i -> if (i < 0) ORDER_NAMES.size else i } }

/** The known roles added and removed between two lists, each in staff order. */
fun roleDiff(before: List<String>, after: List<String>): Pair<List<String>, List<String>> {
    fun known(r: String) = r in ORDER_NAMES
    return sortRoles(after.filter { known(it) && it !in before }) to sortRoles(before.filter { known(it) && it !in after })
}
