package dev.omni.pilot.appointments.detail

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.runtime.staticCompositionLocalOf
import dev.omni.pilot.strings.K
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.Feedback

/**
 * Hands a link to another app. [open] is false when nothing on the phone can take it; the caller says so. Opening a
 * WhatsApp link only shows the prepared message: it is never a delivery, and nothing is sent from here.
 */
fun interface ExternalLinks {
    fun open(url: String): Boolean

    /** Opens the dialler with a number (never places the call). False for anything but `tel:+` and 8 to 15 digits. */
    fun dial(telUrl: String): Boolean = false
}

/** The links the app opens with; [dev.omni.pilot.shell.AppRoot] provides the real ones. The default finds no app. */
val LocalExternalLinks = staticCompositionLocalOf<ExternalLinks> { ExternalLinks { false } }

/**
 * The one way a button opens an address: never throws, and when nothing can open it (or [open] fails) shows the short
 * `common.linkUnavailable` note over the page. Returns whether it opened.
 */
fun ExternalLinks.openOrNote(url: String): Boolean = noteIfNot { open(url) }

/** Like [openOrNote], for the dialler. */
fun ExternalLinks.dialOrNote(telUrl: String): Boolean = noteIfNot { dial(telUrl) }

private inline fun noteIfNot(opened: () -> Boolean): Boolean {
    val ok = runCatching(opened).getOrDefault(false)
    if (!ok) Feedback.show(K.COMMON_LINK_UNAVAILABLE, tone = BannerTone.Danger)
    return ok
}

private val TEL_URL = Regex("""^tel:\+[0-9]{8,15}$""")

/** The real thing: one `ACTION_VIEW` (or, for [dial], `ACTION_DIAL`) intent, from the application context (hence the new-task flag). */
class AndroidExternalLinks(private val context: Context) : ExternalLinks {
    override fun open(url: String): Boolean {
        val uri = runCatching { Uri.parse(url) }.getOrNull() ?: return false
        val intent = Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        return try {
            context.startActivity(intent)
            true
        } catch (_: ActivityNotFoundException) {
            false
        } catch (_: SecurityException) {
            false
        }
    }

    override fun dial(telUrl: String): Boolean {
        if (!TEL_URL.matches(telUrl)) return false
        val intent = Intent(Intent.ACTION_DIAL, Uri.parse(telUrl)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        return try {
            context.startActivity(intent)
            true
        } catch (_: ActivityNotFoundException) {
            false
        } catch (_: SecurityException) {
            false
        }
    }
}
