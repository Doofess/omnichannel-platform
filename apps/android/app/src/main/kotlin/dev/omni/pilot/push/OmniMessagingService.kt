package dev.omni.pilot.push

import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

/**
 * Pushes are data messages: the title and body arrive in the data map and are shown by [Notifier], so a push shows
 * the same whether the app is open or not. The token is never logged.
 */
class OmniMessagingService : FirebaseMessagingService() {
    override fun onMessageReceived(message: RemoteMessage) {
        if (message.data[EXTRA_NOTIFICATION_ID] != null) Notifier(applicationContext).show(message.data)
    }

    override fun onNewToken(token: String) {
        FcmTokenSource.publish(token)
    }
}
