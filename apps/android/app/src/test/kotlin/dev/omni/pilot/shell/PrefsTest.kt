package dev.omni.pilot.shell

import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.ui.theme.ThemePreference
import java.io.File
import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class PrefsTest {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
    private val file = File(System.getProperty("java.io.tmpdir"), "prefs-${UUID.randomUUID()}.preferences_pb")
    private val prefs = Prefs(PreferenceDataStoreFactory.create(scope = scope) { file })

    @After fun tearDown() {
        scope.cancel()
        file.delete()
    }

    @Test fun `theme defaults to system and round-trips`() = runBlocking {
        assertEquals(ThemePreference.system, prefs.themePreference.first())
        prefs.setTheme(ThemePreference.dark)
        assertEquals(ThemePreference.dark, prefs.themePreference.first())
        prefs.setTheme(ThemePreference.light)
        assertEquals(ThemePreference.light, prefs.themePreference.first())
    }

    @Test fun `acting role clears on clearActingRole`() = runBlocking {
        assertNull(prefs.actingRole.first())
        prefs.setActingRole(ActingRole.trainer)
        assertEquals(ActingRole.trainer, prefs.actingRole.first())
        prefs.clearActingRole()
        assertNull(prefs.actingRole.first())
    }
}
