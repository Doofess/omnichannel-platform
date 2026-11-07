package dev.omni.pilot.auth

import android.content.Context
import android.net.Uri
import androidx.test.core.app.ApplicationProvider
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.model.SessionTokens
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class AuthRepositoryTest {
    private lateinit var server: MockWebServer
    private lateinit var gateway: FakeAuthGateway
    private lateinit var store: SessionStore
    private lateinit var scope: CoroutineScope
    private lateinit var repo: AuthRepository
    private var signedOutCallbacks = 0

    @Before fun setUp() {
        server = MockWebServer()
        server.start()
        gateway = FakeAuthGateway()
        val prefs = ApplicationProvider.getApplicationContext<Context>().getSharedPreferences("repo-test", Context.MODE_PRIVATE)
        store = SessionStore(prefs, FakeSecretBox())
        scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
        val api = ApiClient(
            baseUrl = server.url("/").toString(),
            client = OkHttpClient(),
            tokens = { gateway.currentAccessToken() },
            newKey = { "k".repeat(32) },
            onProblem = { repo.onProblem(it) },
        )
        repo = AuthRepository(gateway, api, store, { "11111111-2222-4333-8444-555555555555" }, scope)
        repo.addOnSignedOut { signedOutCallbacks++ }
    }

    @After fun tearDown() {
        scope.cancel()
        server.close()
    }

    @Test fun `sign-in success flips the session to Authenticated`() = runBlocking {
        assertEquals(SessionStatus.NotAuthenticated, repo.session.value)
        val result = repo.signIn("a@b.co", "pw")
        assertTrue(result.isSuccess)
        assertEquals(SessionStatus.Authenticated("u1"), repo.session.value)
        assertEquals("jwt-1", repo.accessToken())
    }

    @Test fun `a failed sign-in is a failure result and leaves the session signed out`() = runBlocking {
        gateway.signInError = IllegalStateException("bad credentials")
        assertTrue(repo.signIn("a@b.co", "pw").isFailure)
        assertEquals(SessionStatus.NotAuthenticated, repo.session.value)
    }

    @Test fun `sign-up and reset use the app redirect links`() = runBlocking {
        assertEquals(SignUpOutcome.ConfirmEmail, repo.signUp("a@b.co", "pw").getOrThrow())
        assertTrue(repo.resetPassword("a@b.co").isSuccess)
        assertEquals(listOf("signUp:a@b.co:omnipilot://confirm", "reset:a@b.co:omnipilot://reset-password"), gateway.calls)
    }

    @Test fun `signOut posts installation_id then signs out locally and clears the stored role`() = runBlocking {
        server.enqueue(MockResponse.Builder().code(200).body("""{"data":{"signed_out":true},"request_id":"r"}""").build())
        gateway.status.value = SessionStatus.Authenticated("u1")
        repo.signOut()
        val req = server.takeRequest()
        assertEquals("POST", req.method)
        assertEquals("/api/v1/auth/signout", req.url.encodedPath)
        assertEquals("""{"installation_id":"11111111-2222-4333-8444-555555555555"}""", req.body!!.utf8())
        assertEquals("Bearer jwt-1", req.headers["authorization"])
        assertEquals(listOf("signOutLocal"), gateway.calls)
        assertEquals(SessionStatus.NotAuthenticated, repo.session.value)
        assertEquals(1, signedOutCallbacks)
    }

    @Test fun `a failing signout call still signs out locally`() = runBlocking {
        server.enqueue(MockResponse.Builder().code(401).body("""{"code":"UNAUTHENTICATED"}""").build())
        gateway.status.value = SessionStatus.Authenticated("u1")
        repo.signOut()
        assertEquals(listOf("signOutLocal"), gateway.calls)
        assertEquals(1, signedOutCallbacks)
        assertEquals(SessionStatus.NotAuthenticated, repo.session.value)
    }

    @Test fun `a local sign-out that throws still returns, deletes the stored session and runs the callbacks`() = runBlocking {
        server.enqueue(MockResponse.Builder().code(204).build())
        store.saveSession(storedSession())
        gateway.status.value = SessionStatus.Authenticated("u1")
        gateway.signOutLocalError = java.io.IOException("logout timed out")
        repo.signOut()
        assertNull(store.loadSessionOrNull())
        assertEquals(1, signedOutCallbacks)
    }

    @Test fun `adoptVerified imports the minted session`() = runBlocking {
        repo.adoptVerified(SessionTokens(access_token = "acc", refresh_token = "ref", expires_in = 3600))
        assertEquals(listOf("import:acc:ref"), gateway.calls)
        assertEquals(SessionStatus.Authenticated("u1"), repo.session.value)
    }

    @Test fun `notice_after_session_revoked`() {
        gateway.status.value = SessionStatus.Authenticated("u1")
        assertFalse(repo.sessionEnded.value)
        repo.onProblem(dev.omni.pilot.api.ApiProblem(401, "SESSION_REVOKED"))
        assertTrue(repo.sessionEnded.value)
    }

    @Test fun `notice_when_the_kit_drops_the_session`() {
        gateway.status.value = SessionStatus.Authenticated("u1")
        assertFalse(repo.sessionEnded.value)
        // A rejected refresh: the kit signs the session out on its own, no local sign-out runs.
        gateway.status.value = SessionStatus.NotAuthenticated
        assertTrue(repo.sessionEnded.value)
        assertTrue(gateway.calls.isEmpty())
    }

    @Test fun `notice_when_a_failed_refresh_ends_in_sign_out`() {
        gateway.status.value = SessionStatus.Authenticated("u1")
        gateway.status.value = SessionStatus.RefreshFailure
        assertFalse(repo.sessionEnded.value)
        gateway.status.value = SessionStatus.NotAuthenticated
        assertTrue(repo.sessionEnded.value)
    }

    @Test fun `no_notice_after_sign_out`() = runBlocking {
        server.enqueue(MockResponse.Builder().code(200).body("""{"data":{"signed_out":true},"request_id":"r"}""").build())
        gateway.status.value = SessionStatus.Authenticated("u1")
        repo.signOut()
        assertEquals(SessionStatus.NotAuthenticated, repo.session.value)
        assertFalse(repo.sessionEnded.value)
    }

    @Test fun `no_notice_at_cold_start_without_session`() {
        gateway.status.value = SessionStatus.Initializing
        gateway.status.value = SessionStatus.NotAuthenticated
        assertFalse(repo.sessionEnded.value)
    }

    @Test fun `consume_clears_the_notice`() {
        gateway.status.value = SessionStatus.Authenticated("u1")
        gateway.status.value = SessionStatus.NotAuthenticated
        assertTrue(repo.sessionEnded.value)
        repo.consumeSessionEnded()
        assertFalse(repo.sessionEnded.value)
    }

    @Test fun `an invalid recovery link leaves the session signed out`() = runBlocking {
        gateway.deepLinkResult = false
        repo.handleLinkNow(Uri.parse("omnipilot://reset-password#error=access_denied&error_code=otp_expired"))
        assertEquals(SessionStatus.NotAuthenticated, repo.session.value)
        assertEquals("otp_expired", repo.lastLinkError.value)
        // The new-password screen stays up and shows resetPassword.linkInvalid until the user leaves it.
        assertTrue(repo.recoveryPending.value)
        repo.dismissRecovery()
        assertFalse(repo.recoveryPending.value)
        assertNull(repo.lastLinkError.value)
    }

    @Test fun `an invalid confirm link reports the error without opening the new-password screen`() = runBlocking {
        gateway.deepLinkResult = false
        repo.handleLinkNow(Uri.parse("omnipilot://confirm?error=access_denied&error_code=otp_expired"))
        assertEquals("otp_expired", repo.lastLinkError.value)
        assertFalse(repo.recoveryPending.value)
    }

    @Test fun `a valid recovery link holds the new-password screen until the password is set`() = runBlocking {
        repo.handleLinkNow(Uri.parse("omnipilot://reset-password?code=xyz"))
        assertTrue(repo.recoveryPending.value)
        assertNull(repo.lastLinkError.value)
        assertTrue(repo.setNewPassword("new-password-1").isSuccess)
        assertFalse(repo.recoveryPending.value)
    }

    @Test fun `a code link opened while signed in runs the sign-out hooks before the exchange`() = runBlocking {
        gateway.status.value = SessionStatus.Authenticated("A")
        val callsSeenByHook = mutableListOf<List<String>>()
        repo.addOnSignedOut { callsSeenByHook += gateway.calls.toList() }
        repo.handleLinkNow(Uri.parse("omnipilot://reset-password?code=xyz"))
        assertEquals(1, signedOutCallbacks)
        assertEquals(1, callsSeenByHook.size)
        assertEquals(listOf("signOutLocal"), callsSeenByHook[0])
        assertEquals(listOf("signOutLocal", "link:omnipilot://reset-password?code=xyz"), gateway.calls)
        assertTrue(repo.recoveryPending.value)
    }

    @Test fun `an error link while signed in keeps the session`() = runBlocking {
        gateway.status.value = SessionStatus.Authenticated("A")
        gateway.deepLinkResult = false
        repo.handleLinkNow(Uri.parse("omnipilot://reset-password?error=access_denied&error_code=otp_expired"))
        assertEquals(0, signedOutCallbacks)
        assertFalse(gateway.calls.contains("signOutLocal"))
        assertEquals(SessionStatus.Authenticated("A"), gateway.status.value)
        assertEquals("otp_expired", repo.lastLinkError.value)
    }

    @Test fun `a confirm link raises the confirmed banner once`() = runBlocking {
        repo.handleLinkNow(Uri.parse("omnipilot://confirm?code=c1"))
        assertTrue(repo.justConfirmed.value)
        repo.consumeConfirmed()
        assertFalse(repo.justConfirmed.value)
    }

    @Test fun `onProblem with SESSION_REVOKED signs out once even when called twice`() {
        gateway.status.value = SessionStatus.Authenticated("u1")
        val revoked = dev.omni.pilot.api.ApiProblem(401, "SESSION_REVOKED")
        repo.onProblem(revoked)
        repo.onProblem(revoked)
        assertEquals(listOf("signOutLocal"), gateway.calls)
        assertEquals(1, signedOutCallbacks)
        assertEquals(0, server.requestCount)
    }

    @Test fun `a sign-out in flight is joined by later onProblem and signOut calls, which then see it done`() {
        val gate = CompletableDeferred<Unit>()
        gateway.signOutGate = gate
        gateway.status.value = SessionStatus.Authenticated("u1")
        val revoked = dev.omni.pilot.api.ApiProblem(401, "SESSION_REVOKED")
        repo.onProblem(revoked) // runs to signOutLocal and suspends there, holding the sign-out
        repo.onProblem(revoked)
        val signOutCall = scope.launch { repo.signOut() }
        assertEquals(listOf("signOutLocal"), gateway.calls)
        assertFalse("signOut() must wait for the sign-out in flight", signOutCall.isCompleted)
        gate.complete(Unit)
        assertTrue(signOutCall.isCompleted)
        assertEquals(listOf("signOutLocal"), gateway.calls)
        assertEquals(1, signedOutCallbacks)
        assertEquals(0, server.requestCount)
    }

    @Test fun `UNAUTHENTICATED while the session is still Initializing keeps the stored session`() = runBlocking {
        store.saveSession(storedSession())
        gateway.status.value = SessionStatus.Initializing
        repo.onProblem(dev.omni.pilot.api.ApiProblem(401, "UNAUTHENTICATED"))
        assertNotNull(store.loadSessionOrNull())
        assertTrue(gateway.calls.isEmpty())
        assertEquals(0, signedOutCallbacks)
    }

    @Test fun `UNAUTHENTICATED on a signed-in session ends it and deletes the stored session`() = runBlocking {
        store.saveSession(storedSession())
        gateway.status.value = SessionStatus.Authenticated("u1")
        repo.onProblem(dev.omni.pilot.api.ApiProblem(401, "UNAUTHENTICATED"))
        assertNull(store.loadSessionOrNull())
        assertEquals(listOf("signOutLocal"), gateway.calls)
    }

    private fun storedSession() = io.github.jan.supabase.auth.user.UserSession(
        accessToken = "access-secret",
        refreshToken = "refresh-secret",
        providerRefreshToken = null,
        providerToken = null,
        expiresIn = 3600,
        tokenType = "bearer",
        user = null,
        type = "",
        expiresAt = kotlin.time.Instant.fromEpochSeconds(1_800_000_000),
    )
}
