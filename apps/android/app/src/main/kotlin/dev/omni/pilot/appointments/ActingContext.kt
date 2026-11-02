package dev.omni.pilot.appointments

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.model.Me
import dev.omni.pilot.api.model.StaffCard
import dev.omni.pilot.api.myCard
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** Who is acting where: the branch, the role, and the ids the appointment screens need from the signed-in account. */
class ActingContext(
    private val api: ApiClient,
    val branchId: String,
    val role: ActingRole,
    me: Me,
) {
    /** The member id of this account at this branch, when it has one. */
    val memberId: String? = me.branches.firstOrNull { it.branch_id == branchId }?.member_id

    /** Whether this role may choose to return a workout on cancelling (`credits.cancel_no_charge`). A missing list is no permission. */
    val noChargeCancel: Boolean = me.branches.firstOrNull { it.branch_id == branchId }
        ?.role_permissions?.firstOrNull { it.role == role.wire }
        ?.permissions?.contains("credits.cancel_no_charge") ?: false

    private val mutex = Mutex()
    private var read = false
    private var card: StaffCard? = null

    /**
     * The staff id of the acting trainer or consultant, from their own card, read once. Other roles have none and make
     * no call; a missing card (NOT_FOUND) gives null, which is remembered. Any other failure is thrown and not cached.
     */
    suspend fun ownStaffId(): String? = ownCard()?.staff_id

    /** The acting trainer's or consultant's own name, from the same card read as [ownStaffId]. */
    suspend fun ownName(): String? = ownCard()?.display_name

    private suspend fun ownCard(): StaffCard? {
        if (role != ActingRole.trainer && role != ActingRole.consultant) return null
        return mutex.withLock {
            if (!read) {
                card = try {
                    api.myCard(branchId, role)
                } catch (e: ApiProblem) {
                    if (e.code != "NOT_FOUND") throw e
                    null
                }
                read = true
            }
            card
        }
    }
}
