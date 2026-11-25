package dev.omni.pilot.inbox

import android.content.Intent
import dev.omni.pilot.gate.BranchOption
import dev.omni.pilot.gate.BranchOptionState
import dev.omni.pilot.push.EXTRA_BRANCH_ID
import dev.omni.pilot.push.EXTRA_NOTIFICATION_ID
import dev.omni.pilot.push.EXTRA_TARGET_ID
import dev.omni.pilot.push.EXTRA_TARGET_KIND
import kotlinx.coroutines.CancellationException

/**
 * A tap on a push notification: the inbox item to open. [branchId] is the one the push named; [targetKind] and
 * [targetId] are what the push is about (`appointment`, `member`, `period`, `credit_request`), absent on a push from before they were sent.
 */
data class NotificationTap(
    val notificationId: String,
    val branchId: String?,
    val targetKind: String? = null,
    val targetId: String? = null,
) {
    /** The appointment this push is about, when it is about one. */
    val appointmentId: String? get() = if (targetKind == "appointment") targetId?.takeIf { it.isNotBlank() } else null

    /** The credit request this push is about, when it is about one. */
    val requestId: String? get() = if (targetKind == "credit_request") targetId?.takeIf { it.isNotBlank() } else null

    /** The tour this push is about, when it is about one. */
    val tourId: String? get() = if (targetKind == "tour") targetId?.takeIf { it.isNotBlank() } else null

    companion object {
        fun from(intent: Intent?): NotificationTap? {
            val id = intent?.getStringExtra(EXTRA_NOTIFICATION_ID)?.takeIf { it.isNotBlank() } ?: return null
            return NotificationTap(
                id,
                intent.getStringExtra(EXTRA_BRANCH_ID)?.takeIf { it.isNotBlank() },
                intent.getStringExtra(EXTRA_TARGET_KIND)?.takeIf { it.isNotBlank() },
                intent.getStringExtra(EXTRA_TARGET_ID)?.takeIf { it.isNotBlank() },
            )
        }
    }
}

/**
 * Where a tap leads. A push about an appointment, a tour or a credit request marks the notification read first (a failure does not
 * stop the tap) and then opens it; every other push opens its inbox item, which marks itself read.
 */
suspend fun routeTap(
    tap: NotificationTap,
    markRead: suspend (notificationId: String) -> Unit,
    openAppointment: (appointmentId: String) -> Unit,
    openRequest: (requestId: String) -> Unit,
    openInbox: (notificationId: String) -> Unit,
    openTour: (tourId: String) -> Unit = {},
) {
    val appointment = tap.appointmentId
    val request = tap.requestId
    val tour = tap.tourId
    if (appointment == null && request == null && tour == null) {
        openInbox(tap.notificationId)
        return
    }
    try {
        markRead(tap.notificationId)
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        // Still unread on the server; the inbox list shows it as unread until it is opened there.
    }
    if (appointment != null) openAppointment(appointment) else if (tour != null) openTour(tour) else openRequest(request!!)
}

/** Where a tap opens: in the branch the shell is on, or after a switch to the branch the push named. */
sealed interface TapBranch {
    data object Here : TapBranch
    data class SwitchTo(val branchId: String) : TapBranch
}

/**
 * [TapBranch.SwitchTo] only when the push names another branch that this phone can use now. A branch that is signed out, greyed,
 * not listed or the one already on show opens here (a signed-out one opens nothing of its own: no switch loop).
 */
fun tapBranchAction(tap: NotificationTap, currentBranchId: String, options: List<BranchOption>): TapBranch {
    val named = tap.branchId ?: return TapBranch.Here
    if (named == currentBranchId) return TapBranch.Here
    val usable = options.any { it.branchId == named && it.state == BranchOptionState.Usable }
    return if (usable) TapBranch.SwitchTo(named) else TapBranch.Here
}
