package dev.omni.pilot.requests

import dev.omni.pilot.api.model.Appointment
import dev.omni.pilot.api.model.AppointmentCreditSource
import dev.omni.pilot.api.model.AppointmentProviderKind
import dev.omni.pilot.api.model.CreditRequest
import dev.omni.pilot.api.model.CreditRequestKind
import dev.omni.pilot.api.model.CreditRequestState
import dev.omni.pilot.calendar.JerusalemTime
import java.time.Instant
import java.time.temporal.ChronoUnit

// Port of `@omni/client-core/requests` (plan 34): who may see, decide, withdraw, give and ask for credit requests. Every gate
// is a pure function of the acting role's permission list from /me and the own staff id; never a role literal.

data class RequestPowers(
    val decideFree: Boolean,
    val decideNoCharge: Boolean,
    val requestFree: Boolean,
    val requestNoCharge: Boolean,
    val giveFree: Boolean,
    val cancelNoCharge: Boolean,
) {
    /** Whether the acting role has a requests list at all (it decides or files at least one kind). */
    val sees: Boolean get() = decideFree || decideNoCharge || requestFree || requestNoCharge
}

fun requestPowers(permissions: Collection<String>?): RequestPowers {
    fun has(p: String) = permissions?.contains(p) ?: false
    return RequestPowers(
        decideFree = has("requests.decide_free_workout"),
        decideNoCharge = has("requests.decide_no_charge"),
        requestFree = has("credits.request_free_workout"),
        requestNoCharge = has("credits.request_no_charge"),
        giveFree = has("credits.grant_free_workout"),
        cancelNoCharge = has("credits.cancel_no_charge"),
    )
}

fun isOwn(r: CreditRequest, ownStaffId: String?): Boolean = ownStaffId != null && r.requested_by.staff_id == ownStaffId

/** Approve and reject: an open row of a known kind the role may decide, never one's own (D313). */
fun mayDecide(r: CreditRequest, p: RequestPowers, ownStaffId: String?): Boolean {
    if (r.state != CreditRequestState.OPEN || isOwn(r, ownStaffId)) return false
    return when (r.kind) {
        CreditRequestKind.FREE_WORKOUT -> p.decideFree
        CreditRequestKind.NO_CHARGE_CANCEL -> p.decideNoCharge
        else -> false
    }
}

/** Withdraw: an own open row, in the role it was filed in, while that role still holds the request power (D314). */
fun mayWithdraw(r: CreditRequest, p: RequestPowers, ownStaffId: String?, actingRole: String): Boolean {
    if (r.state != CreditRequestState.OPEN || !isOwn(r, ownStaffId) || r.requested_role != actingRole) return false
    return when (r.kind) {
        CreditRequestKind.FREE_WORKOUT -> p.requestFree
        CreditRequestKind.NO_CHARGE_CANCEL -> p.requestNoCharge
        else -> false
    }
}

/** The age of a request in whole Asia/Jerusalem calendar days. */
sealed interface RequestAge {
    data object Today : RequestAge
    data object Yesterday : RequestAge
    data class Days(val n: Int) : RequestAge
}

fun requestAge(createdAt: String, now: Instant): RequestAge {
    val created = Instant.parse(createdAt).atZone(JerusalemTime.ZONE).toLocalDate()
    val today = now.atZone(JerusalemTime.ZONE).toLocalDate()
    val n = maxOf(0L, ChronoUnit.DAYS.between(created, today)).toInt()
    return when (n) {
        0 -> RequestAge.Today
        1 -> RequestAge.Yesterday
        else -> RequestAge.Days(n)
    }
}

fun openOldestFirst(rs: List<CreditRequest>): List<CreditRequest> = rs.sortedBy { Instant.parse(it.created_at) }

/** Approved and rejected merged, newest decision first, at most 20. */
fun recentDecisions(approved: List<CreditRequest>, rejected: List<CreditRequest>): List<CreditRequest> {
    fun at(r: CreditRequest): Instant = r.decided_at?.let { Instant.parse(it) } ?: Instant.EPOCH
    return (approved + rejected).sortedByDescending { at(it) }.take(20)
}

/** A trainer session whose credit is a package credit, for a role that asks (a manager returns it directly). */
fun mayAskNoCharge(appt: Appointment, p: RequestPowers): Boolean =
    p.requestNoCharge && !p.cancelNoCharge &&
        appt.provider.kind == AppointmentProviderKind.TRAINER && appt.credit?.source == AppointmentCreditSource.PACKAGE
