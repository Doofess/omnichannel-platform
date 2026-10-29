package dev.omni.pilot.inbox

import android.content.Intent
import dev.omni.pilot.push.EXTRA_BRANCH_ID
import dev.omni.pilot.push.EXTRA_NOTIFICATION_ID

/** A tap on a push notification: the inbox item to open. [branchId] is the one the push named. */
data class NotificationTap(val notificationId: String, val branchId: String?) {
    companion object {
        fun from(intent: Intent?): NotificationTap? {
            val id = intent?.getStringExtra(EXTRA_NOTIFICATION_ID)?.takeIf { it.isNotBlank() } ?: return null
            return NotificationTap(id, intent.getStringExtra(EXTRA_BRANCH_ID)?.takeIf { it.isNotBlank() })
        }
    }
}
