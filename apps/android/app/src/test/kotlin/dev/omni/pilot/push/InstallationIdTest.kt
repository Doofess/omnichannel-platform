package dev.omni.pilot.push

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import java.util.UUID
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class InstallationIdTest {
    private fun prefs() = ApplicationProvider.getApplicationContext<Context>()
        .getSharedPreferences("t-${UUID.randomUUID()}", Context.MODE_PRIVATE)

    @Test fun `is a lowercase uuid v4 and stable across reads`() = runBlocking {
        val p = prefs()
        val id = InstallationId(p).get()
        assertTrue(id, Regex("^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$").matches(id))
        assertEquals(id, InstallationId(p).get())
        assertEquals(id, InstallationId(p).get())
    }

    @Test fun `keeps the value an earlier build stored`() = runBlocking {
        val p = prefs()
        p.edit().putString("installation_id", "11111111-2222-4333-8444-555555555555").commit()
        assertEquals("11111111-2222-4333-8444-555555555555", InstallationId(p).get())
    }
}
