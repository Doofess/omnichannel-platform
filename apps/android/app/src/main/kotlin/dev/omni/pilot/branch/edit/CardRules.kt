package dev.omni.pilot.branch.edit

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.SocialPlatformInput
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.staff.StaffPowers
import dev.omni.pilot.staff.isStaff
import java.net.URI

/** Who is looking at a card (plan 37b rulings 1 and 10): its own person, a manager on someone else's, or anyone else. */
enum class CardViewer { Owner, Manager, Other }

/**
 * Owner when the acting staff id is the card's and the acting role is a staff role; otherwise Manager when the acting role
 * holds `cards.manage`; otherwise Other. A permission, never a role name (D335).
 */
fun cardViewer(acting: ActingContext, staffId: String): CardViewer = when {
    acting.staffId == staffId && acting.role.isStaff() -> CardViewer.Owner
    acting.staff.manageCards -> CardViewer.Manager
    else -> CardViewer.Other
}

/**
 * The card photo and certificates: the person's own card in any staff role ([owner], the server's `staff_photo`, `certificate_file` and
 * `certificate_preview` rule), or the trainer or consultant role, or `cards.manage` (the manager family) on a card they may edit.
 */
fun mayUploadCardFiles(role: ActingRole, p: StaffPowers, owner: Boolean = false): Boolean =
    owner || mayUploadCardBackground(role, p)

/** The card background stays with the trainer, the consultant and `cards.manage`, on the owner's own card too (`staff_background`; `backgroundAllowed` on Windows). */
fun mayUploadCardBackground(role: ActingRole, p: StaffPowers): Boolean =
    role == ActingRole.trainer || role == ActingRole.consultant || p.manageCards

const val BIO_MAX = 1000
const val REASON_MAX = 500
const val SOCIAL_URL_MAX = 300

/** The eight networks, in the order the editor lists them. A card holds at most one link per network. */
val SOCIAL_PLATFORMS: List<SocialPlatformInput> = SocialPlatformInput.entries

/**
 * A first check of an address before Save: https, a host, no credentials, at most 300 characters. Whether the host
 * belongs to the network is the server's call (`LINK_INVALID` marks the row).
 */
fun linkLooksValid(url: String): Boolean {
    val text = url.trim()
    if (text.isEmpty()) return true
    if (text.length > SOCIAL_URL_MAX) return false
    val uri = try {
        URI(text)
    } catch (_: Exception) {
        return false
    }
    return uri.scheme.equals("https", ignoreCase = true) && !uri.host.isNullOrEmpty() && uri.userInfo == null
}

/** The phone switch is shown to the owner always, and to a manager only while it is on (the manager can only turn it off). */
fun phoneSwitchOffered(viewer: CardViewer, visible: Boolean): Boolean = viewer == CardViewer.Owner || (viewer == CardViewer.Manager && visible)

/** Which top-bar buttons the card page shows (plan 37b ruling 18): Edit to the owner and a manager, Manage to `cards.manage`. */
data class CardButtons(val edit: Boolean, val manage: Boolean)

fun cardButtons(acting: ActingContext, staffId: String): CardButtons =
    CardButtons(edit = cardViewer(acting, staffId) != CardViewer.Other, manage = acting.staff.manageCards)
