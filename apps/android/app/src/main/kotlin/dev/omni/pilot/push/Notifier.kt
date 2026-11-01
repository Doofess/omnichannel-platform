package dev.omni.pilot.push

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import dev.omni.pilot.MainActivity
import dev.omni.pilot.R
import dev.omni.pilot.strings.Form
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.strings.StringContext
import dev.omni.pilot.strings.Strings
import java.util.Locale

const val EXTRA_NOTIFICATION_ID = "notification_id"
const val EXTRA_BRANCH_ID = "branch_id"

/** The push data keys the API sends beside the notification id (apps/api/src/worker/push.ts). */
const val EXTRA_TARGET_KIND = "target_kind"
const val EXTRA_TARGET_ID = "target_id"

/** Builds the system notification for a push. Contents stay hidden on the lock screen (private visibility). */
class Notifier(private val context: Context) {
    private val manager get() = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

    /** The channel is named in the device language; creating it again only updates the name. */
    fun ensureChannel(lang: Lang = deviceLang()) {
        val name = Strings.t(K.INBOX_TITLE, StringContext(lang, Form.slash))
        val channel = NotificationChannel(CHANNEL_ID, name, NotificationManager.IMPORTANCE_HIGH).apply {
            lockscreenVisibility = android.app.Notification.VISIBILITY_PRIVATE
        }
        manager.createNotificationChannel(channel)
    }

    /** Shows [data] (the push's data map). A push without a notification id is not ours and shows nothing. */
    fun show(data: Map<String, String>) {
        val id = data[EXTRA_NOTIFICATION_ID] ?: return
        ensureChannel()
        val open = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(EXTRA_NOTIFICATION_ID, id)
            data[EXTRA_BRANCH_ID]?.let { putExtra(EXTRA_BRANCH_ID, it) }
            data[EXTRA_TARGET_KIND]?.let { putExtra(EXTRA_TARGET_KIND, it) }
            data[EXTRA_TARGET_ID]?.let { putExtra(EXTRA_TARGET_ID, it) }
        }
        val requestCode = id.hashCode()
        val pending = PendingIntent.getActivity(context, requestCode, open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val notification = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_notice)
            .setContentTitle(data["title"])
            .setContentText(data["body"])
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(pending)
            .build()
        // The same id for a duplicate push replaces the entry instead of adding one.
        manager.notify(id.hashCode(), notification)
    }

    companion object {
        const val CHANNEL_ID = "notices"

        fun deviceLang(): Lang = if (Locale.getDefault().language == "he" || Locale.getDefault().language == "iw") Lang.he else Lang.en
    }
}
