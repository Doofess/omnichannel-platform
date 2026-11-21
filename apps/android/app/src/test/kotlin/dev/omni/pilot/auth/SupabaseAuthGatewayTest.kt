package dev.omni.pilot.auth

import io.github.jan.supabase.auth.Auth
import io.github.jan.supabase.auth.CodeVerifierCache
import io.github.jan.supabase.auth.SessionManager
import io.github.jan.supabase.auth.exception.NoSessionFoundException
import io.github.jan.supabase.auth.user.UserSession
import io.github.jan.supabase.createSupabaseClient
import io.ktor.client.engine.okhttp.OkHttp
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * [SupabaseAuthGateway] over the real supabase-kt client, with its session kept in memory and its host unroutable (nothing here
 * reaches a network). The kit treats a session with no lifetime as past its refresh threshold and refreshes it in a background
 * job, so the import must carry the server's `expires_in` for the token to be there when `importSession` returns.
 */
class SupabaseAuthGatewayTest {
    private class MemorySessionManager : SessionManager {
        @Volatile var saved: UserSession? = null
        override suspend fun saveSession(session: UserSession) { saved = session }
        override suspend fun loadSession(): UserSession = saved ?: throw NoSessionFoundException()
        override suspend fun deleteSession() { saved = null }
    }

    private object NoVerifierCache : CodeVerifierCache {
        override suspend fun saveCodeVerifier(codeVerifier: String) {}
        override suspend fun loadCodeVerifier(): String? = null
        override suspend fun deleteCodeVerifier() {}
    }

    private val memory = MemorySessionManager()

    // Port 1 on the loopback refuses at once: a refresh the kit starts on its own fails without waiting on anything.
    private val client = createSupabaseClient("http://127.0.0.1:1", "publishable-key-for-tests") {
        install(Auth) {
            sessionManager = memory
            codeVerifierCache = NoVerifierCache
            alwaysAutoRefresh = true
            autoLoadFromStorage = true
        }
        httpEngine = OkHttp.create()
    }
    private val gateway = SupabaseAuthGateway(client)

    @After fun close() = runBlocking { client.close() }

    private companion object {
        const val ACCESS = "test-access-token"
        const val REFRESH = "test-refresh-token"
    }

    @Test fun `an imported session gives its access token at once`() = runBlocking {
        withTimeout(30_000) {
            gateway.importSession(ACCESS, REFRESH, expiresIn = 3600)
            // Compared without printing it: a failure message never carries a token.
            assertTrue("the access token is there when the import returns", gateway.currentAccessToken() == ACCESS)
        }
    }

    @Test fun `an imported session is saved as a live one, with the server's lifetime`() = runBlocking {
        withTimeout(30_000) {
            gateway.importSession(ACCESS, REFRESH, expiresIn = 3600)
            val saved = memory.saved
            assertTrue("the session was saved", saved != null && saved.accessToken == ACCESS && saved.refreshToken == REFRESH)
            assertEquals(3600L, saved!!.expiresIn)
            // About an hour from now, not already past.
            val left = (saved.expiresAt - kotlin.time.Clock.System.now()).inWholeSeconds
            assertTrue("seconds left: $left", left in 3500..3600)
        }
    }

    @Test fun `a lifetime that is not positive still imports and returns without hanging`() = runBlocking {
        withTimeout(60_000) {
            gateway.importSession(ACCESS, REFRESH, expiresIn = 0)
        }
    }
}
