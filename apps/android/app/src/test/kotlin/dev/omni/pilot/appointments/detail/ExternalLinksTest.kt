package dev.omni.pilot.appointments.detail

import android.app.Application
import android.content.Intent
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class ExternalLinksTest {
    private val app = ApplicationProvider.getApplicationContext<Application>()

    @Test fun `dial starts ACTION_DIAL for an international tel link from the application context`() {
        assertTrue(AndroidExternalLinks(app).dial("tel:+97231234567"))
        val started = shadowOf(app).nextStartedActivity
        assertEquals(Intent.ACTION_DIAL, started.action)
        assertEquals("tel:+97231234567", started.data.toString())
        assertTrue(started.flags and Intent.FLAG_ACTIVITY_NEW_TASK != 0)
    }

    @Test fun `dial refuses anything that is not a plus number of 8 to 15 digits`() {
        val links = AndroidExternalLinks(app)
        for (bad in listOf("tel:123", "https://x", "tel:+9723123456789012", "tel:031234567", "tel:+97231234567;x")) {
            assertFalse(bad, links.dial(bad))
        }
        assertNull(shadowOf(app).nextStartedActivity)
    }

    @Test fun `the default dial of the interface returns false`() {
        assertFalse(ExternalLinks { true }.dial("tel:+97231234567"))
    }
}
