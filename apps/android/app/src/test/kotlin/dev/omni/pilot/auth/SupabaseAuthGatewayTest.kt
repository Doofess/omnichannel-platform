package dev.omni.pilot.auth

import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.auth.Auth
import io.github.jan.supabase.auth.CodeVerifierCache
import io.github.jan.supabase.auth.SessionManager
import io.github.jan.supabase.auth.exception.NoSessionFoundException
import io.github.jan.supabase.auth.user.UserSession
import io.github.jan.supabase.createSupabaseClient
import io.ktor.client.engine.okhttp.OkHttp
import java.util.concurrent.ConcurrentLinkedQueue
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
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

    // What the kit's coroutines throw on their own threads. The catcher is in place before the client is built, because the
    // kit starts its background work as the client is created.
    private val uncaught = ConcurrentLinkedQueue<Throwable>()
    private val previousHandler: Thread.UncaughtExceptionHandler? = Thread.getDefaultUncaughtExceptionHandler()
    private lateinit var client: SupabaseClient
    private lateinit var gateway: SupabaseAuthGateway

    @Before fun open() {
        Thread.setDefaultUncaughtExceptionHandler { _, e -> uncaught += e }
        // Port 1 on the loopback refuses at once: a refresh the kit starts on its own fails without waiting on anything.
        client = createSupabaseClient("http://127.0.0.1:1", "publishable-key-for-tests") {
            install(Auth) {
                sessionManager = memory
                codeVerifierCache = NoVerifierCache
                alwaysAutoRefresh = true
                autoLoadFromStorage = true
                // A plain JVM has no Main dispatcher: the Android lifecycle observer, which the kit adds on Main, would fail on
                // the kit's own thread. The app runs with it on.
                enableLifecycleCallbacks = false
            }
            httpEngine = OkHttp.create()
        }
        gateway = SupabaseAuthGateway(client)
    }

    /**
     * Closes the client, and fails a test whose client left an exception behind on another thread: in the same JVM a later
     * `runTest` would report it as its own failure ("uncaught exceptions before the test started").
     */
    @After fun close() {
        try {
            runBlocking { client.close() }
        } finally {
            Thread.setDefaultUncaughtExceptionHandler(previousHandler)
        }
        assertTrue("uncaught on the kit's threads: ${uncaught.map { "${it::class.simpleName}: ${it.message}" }}", uncaught.isEmpty())
    }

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
