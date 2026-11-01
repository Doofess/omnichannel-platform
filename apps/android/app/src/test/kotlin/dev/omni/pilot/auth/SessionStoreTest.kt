package dev.omni.pilot.auth

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import io.github.jan.supabase.auth.user.UserSession
import kotlin.time.Instant
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class SessionStoreTest {
    private val prefs = ApplicationProvider.getApplicationContext<Context>().getSharedPreferences("session-test", Context.MODE_PRIVATE)
    private val store = SessionStore(prefs, FakeSecretBox())

    private val session = UserSession(
        accessToken = "access-secret",
        refreshToken = "refresh-secret",
        providerRefreshToken = null,
        providerToken = null,
        expiresIn = 3600,
        tokenType = "bearer",
        user = null,
        type = "recovery",
        expiresAt = Instant.fromEpochSeconds(1_800_000_000),
    )

    @Test fun `saves loads and deletes a sealed session`() = runBlocking {
        store.saveSession(session)
        val stored = prefs.all.values.joinToString()
        assertFalse("tokens must not be stored in the clear", stored.contains("access-secret") || stored.contains("refresh-secret"))
        val loaded = store.loadSession()
        assertEquals("access-secret", loaded.accessToken)
        assertEquals("refresh-secret", loaded.refreshToken)
        assertEquals(3600L, loaded.expiresIn)
        assertEquals("bearer", loaded.tokenType)
        assertEquals("recovery", loaded.type)
        assertEquals(Instant.fromEpochSeconds(1_800_000_000), loaded.expiresAt)
        assertNull(loaded.user)
        store.deleteSession()
        assertNull(store.loadSessionOrNull())
    }

    @Test fun `a store whose box cannot open the blob loads null`() = runBlocking {
        assertNull(store.loadSessionOrNull())
        store.saveSession(session)
        assertNotNull(store.loadSessionOrNull())
        val key = prefs.all.keys.single()
        prefs.edit().putString(key, "not-base64-or-json!!").commit()
        assertNull(store.loadSessionOrNull())
    }
}
