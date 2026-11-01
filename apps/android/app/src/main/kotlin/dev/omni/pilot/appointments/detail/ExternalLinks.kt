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
}

/** The real thing: one `ACTION_VIEW` intent, from the application context (hence the new-task flag). */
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
}
