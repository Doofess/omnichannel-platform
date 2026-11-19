package dev.omni.pilot.appointments

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.model.Me
import dev.omni.pilot.api.model.StaffCard
import dev.omni.pilot.api.myCard
import dev.omni.pilot.requests.RequestPowers
import dev.omni.pilot.requests.requestPowers
import dev.omni.pilot.sales.SalesPowers
import dev.omni.pilot.sales.salesPowers
import dev.omni.pilot.staff.StaffPowers
import dev.omni.pilot.staff.staffPowers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** Who is acting where: the branch, the role, and the ids the appointment screens need from the signed-in account. */
class ActingContext(
    private val api: ApiClient,
    val branchId: String,
    val role: ActingRole,
    me: Me,
) {
    /** The signed-in account's id; the kept Members list is keyed by it (L28). */
    val accountId: String = me.account_id

    /** The member id of this account at this branch, when it has one. */
    val memberId: String? = me.branches.firstOrNull { it.branch_id == branchId }?.member_id

    /** What the acting role holds at this branch (its `role_permissions` in `/me`). A missing list is no permission. */
    private val permissions: Set<String> = me.branches.firstOrNull { it.branch_id == branchId }
        ?.role_permissions?.firstOrNull { it.role == role.wire }
        ?.permissions?.toSet() ?: emptySet()

    /** The staff id of this account at this branch (`MeBranch.staff_id`), when it has one. Owns the requests it filed (D313). */
    val staffId: String? = me.branches.firstOrNull { it.branch_id == branchId }?.staff_id

    /** Who may see, decide, withdraw, give and ask for credit requests, from the same permission set. */
    val powers: RequestPowers = requestPowers(permissions)

    /** Who may see the Sales section, edit prices and read purchase counts and amounts, from the same permission set (plan 35). */
    val sales: SalesPowers = salesPowers(permissions)

    /** The staff gates (desk verify, hours, hand-off, staff administration...) from the same permission set (plan 36). */
    val staff: StaffPowers = staffPowers(permissions, role)

    /** Whether this role may choose to return a workout on cancelling (`credits.cancel_no_charge`). */
    val noChargeCancel: Boolean = "credits.cancel_no_charge" in permissions

    /** Whether this role may link and unlink couples and choose a couples sale (`members.couples`, D323). */
    val mayCouples: Boolean = "members.couples" in permissions

    /** Whether this role may sell a personal or couples package (`packages.sell`, D323). */
    val maySell: Boolean = "packages.sell" in permissions

    private val mutex = Mutex()
    private var read = false
    private var card: StaffCard? = null

    /**
     * The staff id of the acting trainer or consultant: `/me` carries it ([staffId]), so no card is read. An older server
     * without it falls back to their own card, read once. Other roles have none and make no call; a missing card
     * (NOT_FOUND) gives null, which is remembered. Any other failure is thrown and not cached.
     */
    suspend fun ownStaffId(): String? {
        if (role != ActingRole.trainer && role != ActingRole.consultant) return null
        staffId?.let { return it }
        return ownCard()?.staff_id
    }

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
