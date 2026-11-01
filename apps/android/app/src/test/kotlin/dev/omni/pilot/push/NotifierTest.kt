package dev.omni.pilot.push

import android.app.Notification
import android.app.NotificationManager
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class NotifierTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    private val notifier = Notifier(context)

    private val data = mapOf(
        "notification_id" to "n-1",
        "branch_id" to "b-1",
        "title" to "Appointment moved",
        "body" to "Your session is at 10:00",
    )

    @Before fun channel() = notifier.ensureChannel()

    @Test fun `shows a private high-importance notification on the notices channel with the title and body from data`() {
        notifier.show(data)
        val shown = shadowOf(manager).allNotifications
        assertEquals(1, shown.size)
        val n = shown[0]
        assertEquals("notices", n.channelId)
        assertEquals(Notification.VISIBILITY_PRIVATE, n.visibility)
        assertEquals("Appointment moved", n.extras.getCharSequence(Notification.EXTRA_TITLE).toString())
        assertEquals("Your session is at 10:00", n.extras.getCharSequence(Notification.EXTRA_TEXT).toString())
        val channel = manager.getNotificationChannel(Notifier.CHANNEL_ID)
        assertNotNull(channel)
        assertEquals(NotificationManager.IMPORTANCE_HIGH, channel.importance)
        assertEquals(Notification.VISIBILITY_PRIVATE, channel.lockscreenVisibility)
    }

    @Test fun `two pushes with one notification_id leave one notification`() {
        notifier.show(data)
        notifier.show(data + ("body" to "Your session is at 10:00 (again)"))
        assertEquals(1, shadowOf(manager).allNotifications.size)
        notifier.show(data + ("notification_id" to "n-2"))
        assertEquals(2, shadowOf(manager).allNotifications.size)
    }

    @Test fun `the content intent carries notification_id and branch_id`() {
        notifier.show(data)
        val intent = shadowOf(shadowOf(manager).allNotifications[0].contentIntent).savedIntent
        assertEquals("n-1", intent.getStringExtra("notification_id"))
        assertEquals("b-1", intent.getStringExtra("branch_id"))
        assertEquals("dev.omni.pilot.MainActivity", intent.component?.className)
    }

    @Test fun `a push without a notification_id shows nothing`() {
        notifier.show(data - "notification_id")
        assertEquals(0, shadowOf(manager).allNotifications.size)
    }

    @Test fun `the content intent carries the target kind and id when the push has them`() {
        notifier.show(data + mapOf("target_kind" to "appointment", "target_id" to "a-1"))
        val intent = shadowOf(shadowOf(manager).allNotifications[0].contentIntent).savedIntent
        assertEquals("appointment", intent.getStringExtra("target_kind"))
        assertEquals("a-1", intent.getStringExtra("target_id"))
        notifier.show(data + ("notification_id" to "n-2"))
        val plain = shadowOf(shadowOf(manager).allNotifications.last().contentIntent).savedIntent
        assertEquals(null, plain.getStringExtra("target_kind"))
    }
}
