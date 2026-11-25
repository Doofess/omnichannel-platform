package dev.omni.pilot.shell

import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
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
    private val store = PreferenceDataStoreFactory.create(scope = scope) { file }
    private val prefs = Prefs(store, buildBranchId = "b1")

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

    @Test fun `the acting role is kept per account and branch`() = runBlocking {
        assertNull(prefs.actingRole("a1", "b1").first())
        prefs.setActingRole("a1", "b1", ActingRole.trainer)
        prefs.setActingRole("a1", "b2", ActingRole.manager)
        assertEquals(ActingRole.trainer, prefs.actingRole("a1", "b1").first())
        assertEquals(ActingRole.manager, prefs.actingRole("a1", "b2").first())
        prefs.setActingRole("a1", "b1", ActingRole.consultant)
        assertEquals(ActingRole.consultant, prefs.actingRole("a1", "b1").first())
        assertEquals(ActingRole.manager, prefs.actingRole("a1", "b2").first())
    }

    @Test fun `the last branch is kept per account`() = runBlocking {
        assertNull(prefs.lastBranch("a1").first())
        prefs.setLastBranch("a1", "b2")
        prefs.setLastBranch("a2", "b1")
        assertEquals("b2", prefs.lastBranch("a1").first())
        assertEquals("b1", prefs.lastBranch("a2").first())
        prefs.setLastBranch("a1", "b1")
        assertEquals("b1", prefs.lastBranch("a1").first())
    }

    @Test fun `another account does not inherit a role`() = runBlocking {
        prefs.setActingRole("a1", "b1", ActingRole.trainer)
        assertNull(prefs.actingRole("a2", "b1").first())
    }

    @Test fun `the old role key is read for the build branch only`() = runBlocking {
        val old = stringPreferencesKey("acting-role")
        store.edit { it[old] = ActingRole.trainer.wire }
        assertEquals(ActingRole.trainer, prefs.actingRole("a1", "b1").first())
        assertNull(prefs.actingRole("a1", "b2").first())
        // The first per-branch write removes the old key for good.
        prefs.setActingRole("a1", "b2", ActingRole.manager)
        assertNull(store.data.first()[old])
        assertNull(prefs.actingRole("a1", "b1").first())
        assertEquals(ActingRole.manager, prefs.actingRole("a1", "b2").first())
    }

    @Test fun `the old role key goes at sign-out and the per-branch roles stay`() = runBlocking {
        val old = stringPreferencesKey("acting-role")
        store.edit { it[old] = ActingRole.trainer.wire }
        prefs.setLastBranch("a1", "b2")
        // A per-branch role written by the person who signs out: the first write already drops the old key, so write the old one back
        // as an update from before the per-branch keys would leave it.
        prefs.setActingRole("a1", "b2", ActingRole.manager)
        store.edit { it[old] = ActingRole.trainer.wire }
        assertEquals(ActingRole.trainer, prefs.actingRole("a2", "b1").first())
        prefs.clearLegacyActingRole()
        assertNull(store.data.first()[old])
        // The next account at the build branch starts with no role; the first account keeps its own.
        assertNull(prefs.actingRole("a2", "b1").first())
        assertEquals(ActingRole.manager, prefs.actingRole("a1", "b2").first())
        assertEquals("b2", prefs.lastBranch("a1").first())
    }
}
