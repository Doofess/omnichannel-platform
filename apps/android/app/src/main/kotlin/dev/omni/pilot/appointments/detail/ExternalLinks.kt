package dev.omni.pilot.appointments.detail

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri

/**
 * Hands a link to another app. [open] is false when nothing on the phone can take it; the caller says so. Opening a
 * WhatsApp link only shows the prepared message: it is never a delivery, and nothing is sent from here.
 */
fun interface ExternalLinks {
    fun open(url: String): Boolean

    /** Opens the dialler with a number (never places the call). False for anything but `tel:+` and 8 to 15 digits. */
    fun dial(telUrl: String): Boolean = false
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
