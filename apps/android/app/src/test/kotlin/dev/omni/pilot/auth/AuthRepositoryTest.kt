package dev.omni.pilot.auth

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.model.SessionTokens
import dev.omni.pilot.api.me
import dev.omni.pilot.onboarding.forgetRememberedOnSessionEnd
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
    @Volatile private var signedOutCallbacks = 0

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

    @Test fun `adoptVerified hands the server's expires_in through to the gateway`() = runBlocking {
        repo.adoptVerified(SessionTokens(access_token = "acc", refresh_token = "ref", expires_in = 1800))
        assertEquals(listOf(1800), gateway.importedExpiresIn)
    }

    @Test fun `notice_after_session_revoked`() {
        gateway.status.value = SessionStatus.Authenticated("u1")
        assertFalse(repo.sessionEnded.value)
        repo.onProblem(dev.omni.pilot.api.ApiProblem(401, "SESSION_REVOKED"))
        assertTrue(repo.sessionEnded.value)
    }

    @Test fun `STAFF_ACCESS_OFF ends the session with the access-off reason, SESSION_REVOKED with the revoked one`() {
        gateway.status.value = SessionStatus.Authenticated("u1")
        assertEquals(SessionEndReason.Revoked, repo.endReason.value)
        repo.onProblem(dev.omni.pilot.api.ApiProblem(403, "STAFF_ACCESS_OFF"))
        assertTrue(repo.sessionEnded.value)
        assertEquals(SessionEndReason.AccessOff, repo.endReason.value)
        repo.consumeSessionEnded()
        assertFalse(repo.sessionEnded.value)
        assertEquals(SessionEndReason.Revoked, repo.endReason.value)
        gateway.status.value = SessionStatus.Authenticated("u1")
        repo.onProblem(dev.omni.pilot.api.ApiProblem(401, "SESSION_REVOKED"))
        assertEquals(SessionEndReason.Revoked, repo.endReason.value)
    }

    @Test fun `endForAccessOff tells the server first, without an acting role, then ends locally`() = runBlocking {
        server.enqueue(MockResponse.Builder().code(200).body("""{"data":{"signed_out":true},"request_id":"r"}""").build())
        gateway.status.value = SessionStatus.Authenticated("u1")
        repo.endForAccessOff()
        val req = server.takeRequest(2, java.util.concurrent.TimeUnit.SECONDS)!!
        assertEquals("/api/v1/auth/signout", req.url.encodedPath)
        assertEquals("""{"installation_id":"11111111-2222-4333-8444-555555555555"}""", req.body!!.utf8())
        assertEquals(null, req.headers["x-acting-role"])
        assertEquals(listOf("signOutLocal"), gateway.calls)
        assertEquals(SessionEndReason.AccessOff, repo.endReason.value)
    }

    @Test fun `endForAccessOff still ends locally when the signout call fails`() = runBlocking {
        server.enqueue(MockResponse.Builder().code(403).body("""{"code":"STAFF_ACCESS_OFF"}""").build())
        gateway.status.value = SessionStatus.Authenticated("u1")
        repo.endForAccessOff()
        assertEquals(listOf("signOutLocal"), gateway.calls)
        assertTrue(repo.sessionEnded.value)
        assertEquals(SessionEndReason.AccessOff, repo.endReason.value)
        assertEquals(1, server.requestCount)
    }

    @Test fun `endForAccessOff signs out locally and raises the notice with the access-off reason`() = runBlocking {
        gateway.status.value = SessionStatus.Authenticated("u1")
        repo.endForAccessOff()
        assertTrue(repo.sessionEnded.value)
        assertEquals(SessionEndReason.AccessOff, repo.endReason.value)
        assertEquals(SessionStatus.NotAuthenticated, gateway.status.value)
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

    // Review I1: auth-kt 3.8.0 sets Initializing on every Activity onStop, so a session the kit drops after a trip to
    // the background (its refresh refused on return) goes Authenticated, Initializing, NotAuthenticated.
    @Test fun `notice_when_the_kit_drops_the_session_after_a_trip_to_the_background`() {
        gateway.status.value = SessionStatus.Authenticated("u1")
        gateway.status.value = SessionStatus.Initializing
        gateway.status.value = SessionStatus.NotAuthenticated
        assertTrue(repo.sessionEnded.value)
    }

    @Test fun `no_notice_when_the_session_comes_back_from_the_background`() {
        gateway.status.value = SessionStatus.Authenticated("u1")
        gateway.status.value = SessionStatus.Initializing
        gateway.status.value = SessionStatus.Authenticated("u1")
        assertFalse(repo.sessionEnded.value)
    }

    // A cold start with a stored session that the server refuses (revoked, or 90 days unused): Initializing, then
    // NotAuthenticated, and the person never saw Authenticated in this run.
    @Test fun `notice_at_cold_start_when_the_stored_session_is_refused`() = runBlocking {
        store.saveSession(storedSession())
        val cold = FakeAuthGateway(SessionStatus.Initializing)
        val coldRepo = AuthRepository(cold, ApiClient(server.url("/").toString(), OkHttpClient(), { null }, { "k".repeat(32) }), store, { "i" }, scope)
        cold.status.value = SessionStatus.NotAuthenticated
        assertTrue(coldRepo.sessionEnded.value)
    }

    @Test fun `no_notice_after_a_sign_out_that_follows_a_trip_to_the_background`() = runBlocking {
        server.enqueue(MockResponse.Builder().code(200).body("""{"data":{"signed_out":true},"request_id":"r"}""").build())
        store.saveSession(storedSession())
        gateway.status.value = SessionStatus.Authenticated("u1")
        gateway.status.value = SessionStatus.Initializing
        gateway.status.value = SessionStatus.Authenticated("u1")
        repo.signOut()
        assertEquals(SessionStatus.NotAuthenticated, repo.session.value)
        assertFalse(repo.sessionEnded.value)
    }

    @Test fun `consume_clears_the_notice`() {
        gateway.status.value = SessionStatus.Authenticated("u1")
        gateway.status.value = SessionStatus.NotAuthenticated
        assertTrue(repo.sessionEnded.value)
        repo.consumeSessionEnded()
        assertFalse(repo.sessionEnded.value)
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

    private val rememberedEntry = RememberedAccount("a1", "+972509700001", "Dana", byteArrayOf(1, 2, 3))

    /** The sign-out call of a branch sign-out runs on the IO dispatcher: a test that drove it through [AuthRepository.onProblem] waits for its end. */
    private fun waitForLocalSignOut(what: String) {
        val until = System.nanoTime() + 5_000_000_000L
        // The sign-out callbacks run right after the gateway call, so wait for them too (a slow machine read the count in between).
        while ((!gateway.calls.contains("signOutLocal") || signedOutCallbacks == 0) && System.nanoTime() < until) Thread.sleep(10)
        assertTrue(what, gateway.calls.contains("signOutLocal"))
    }

    @Test fun `BRANCH_SIGNED_OUT ends the session by the person's own sign-out and keeps the remembered card`() {
        val card = InMemoryRememberedAccountStore(rememberedEntry)
        forgetRememberedOnSessionEnd(repo.sessionEnded, card, scope)
        gateway.status.value = SessionStatus.Authenticated("u1")
        server.enqueue(MockResponse.Builder().code(200).body("""{"data":{"signed_out":true},"request_id":"r"}""").build())
        repo.onProblem(dev.omni.pilot.api.ApiProblem(403, "BRANCH_SIGNED_OUT"))
        waitForLocalSignOut("the session never ended")
        assertEquals(SessionStatus.NotAuthenticated, gateway.status.value)
        assertEquals(listOf("signOutLocal"), gateway.calls)
        assertEquals(1, signedOutCallbacks)
        // The own-sign-out path: no "the server ended it" flag, so nothing forgets the card; the sign-in screen's notice is its own flag.
        assertFalse(repo.sessionEnded.value)
        assertTrue(repo.branchSignedOut.value)
        assertEquals(rememberedEntry, card.account.value)
        // Tapping the card sends a code as today: the notice is consumed then.
        repo.consumeSessionEnded()
        assertFalse(repo.branchSignedOut.value)
    }

    @Test fun `endForBranchSignedOut tells the server first, without an acting role, then ends locally`() = runBlocking {
        server.enqueue(MockResponse.Builder().code(200).body("""{"data":{"signed_out":true},"request_id":"r"}""").build())
        gateway.status.value = SessionStatus.Authenticated("u1")
        repo.endForBranchSignedOut()
        val req = server.takeRequest(2, java.util.concurrent.TimeUnit.SECONDS)!!
        assertEquals("/api/v1/auth/signout", req.url.encodedPath)
        assertEquals("""{"installation_id":"11111111-2222-4333-8444-555555555555"}""", req.body!!.utf8())
        assertEquals(null, req.headers["x-acting-role"])
        assertEquals(listOf("signOutLocal"), gateway.calls)
        assertTrue(repo.branchSignedOut.value)
        assertFalse(repo.sessionEnded.value)
    }

    @Test fun `endForBranchSignedOut still ends once, locally, when the signout call fails, and the card stays`() = runBlocking {
        val card = InMemoryRememberedAccountStore(rememberedEntry)
        forgetRememberedOnSessionEnd(repo.sessionEnded, card, scope)
        gateway.status.value = SessionStatus.Authenticated("u1")
        // Each answer to the signout call is a problem that reaches onProblem while the lock is held; none may end the session a second time or raise the server-ended flag.
        for ((status, code) in listOf(403 to "BRANCH_SIGNED_OUT", 401 to "UNAUTHENTICATED", 401 to "SESSION_REVOKED", 503 to "TEMPORARILY_UNAVAILABLE")) {
            gateway.calls.clear()
            signedOutCallbacks = 0
            gateway.status.value = SessionStatus.Authenticated("u1")
            repo.consumeSessionEnded()
            server.enqueue(MockResponse.Builder().code(status).body("""{"code":"$code"}""").build())
            repo.endForBranchSignedOut()
            assertEquals(code, listOf("signOutLocal"), gateway.calls)
            assertEquals(code, 1, signedOutCallbacks)
            assertTrue(code, repo.branchSignedOut.value)
            assertFalse(code, repo.sessionEnded.value)
            assertEquals(code, rememberedEntry, card.account.value)
            assertEquals(code, SessionStatus.NotAuthenticated, gateway.status.value)
        }
    }

    @Test fun `SESSION_REVOKED still forgets as before`() {
        val card = InMemoryRememberedAccountStore(rememberedEntry)
        forgetRememberedOnSessionEnd(repo.sessionEnded, card, scope)
        gateway.status.value = SessionStatus.Authenticated("u1")
        repo.onProblem(dev.omni.pilot.api.ApiProblem(401, "SESSION_REVOKED"))
        assertTrue(repo.sessionEnded.value)
        assertFalse(repo.branchSignedOut.value)
        assertNull(card.account.value)
    }

    @Test fun `a BRANCH_SIGNED_OUT from a request of an earlier session cannot sign the fresh session out`() = runBlocking {
        gateway.status.value = SessionStatus.Authenticated("u1")
        val before = repo.sessionStamp
        server.enqueue(MockResponse.Builder().code(200).body("""{"data":{"signed_out":true},"request_id":"r"}""").build())
        repo.onProblem(dev.omni.pilot.api.ApiProblem(403, "BRANCH_SIGNED_OUT", sessionStamp = before))
        waitForLocalSignOut("the session never ended")
        assertEquals(SessionStatus.NotAuthenticated, gateway.status.value)
        repo.consumeSessionEnded()
        repo.adoptVerified(SessionTokens(access_token = "acc", refresh_token = "ref", expires_in = 3600))
        assertEquals(SessionStatus.Authenticated("u1"), gateway.status.value)
        // A second answer of a request that started before the new code was checked arrives now.
        repo.onProblem(dev.omni.pilot.api.ApiProblem(403, "BRANCH_SIGNED_OUT", sessionStamp = before))
        assertEquals(SessionStatus.Authenticated("u1"), gateway.status.value)
        assertFalse(repo.branchSignedOut.value)
        assertEquals(1, signedOutCallbacks)
        assertEquals("the stale answer sent nothing", 1, server.requestCount)
        // One that started in the fresh session is real.
        server.enqueue(MockResponse.Builder().code(200).body("""{"data":{"signed_out":true},"request_id":"r"}""").build())
        repo.onProblem(dev.omni.pilot.api.ApiProblem(403, "BRANCH_SIGNED_OUT", sessionStamp = repo.sessionStamp))
        val until = System.nanoTime() + 5_000_000_000L
        while (gateway.status.value != SessionStatus.NotAuthenticated && System.nanoTime() < until) Thread.sleep(10)
        assertEquals(SessionStatus.NotAuthenticated, gateway.status.value)
        assertTrue(repo.branchSignedOut.value)
    }

    @Test fun `the api client stamps a problem with the session stamp read when the request started`() = runBlocking {
        server.enqueue(MockResponse.Builder().code(403).body("""{"code":"BRANCH_SIGNED_OUT"}""").build())
        var stamp = 7L
        val client = ApiClient(
            baseUrl = server.url("/").toString(), client = OkHttpClient(), tokens = { "t" }, newKey = { "k".repeat(32) },
            sessionStamp = { stamp },
        )
        try {
            client.me()
            org.junit.Assert.fail("expected ApiProblem")
        } catch (p: dev.omni.pilot.api.ApiProblem) {
            assertEquals(7L, p.sessionStamp)
        }
    }

    @Test fun `a branch-ended handler returning true keeps the session for STAFF_ACCESS_OFF, MEMBER_NOW_STAFF and BRANCH_SIGNED_OUT`() {
        gateway.status.value = SessionStatus.Authenticated("u1")
        val seen = java.util.concurrent.CopyOnWriteArrayList<Pair<String, Long>>()
        repo.setBranchEnded { code, stamp ->
            seen += code to stamp
            true
        }
        val codes = listOf("STAFF_ACCESS_OFF", "MEMBER_NOW_STAFF", "BRANCH_SIGNED_OUT")
        for (code in codes) repo.onProblem(dev.omni.pilot.api.ApiProblem(403, code, sessionStamp = 5L))
        Thread.sleep(200)
        assertEquals(codes.map { it to 5L }, seen.toList())
        assertEquals(SessionStatus.Authenticated("u1"), gateway.status.value)
        assertFalse(repo.sessionEnded.value)
        assertFalse(repo.branchSignedOut.value)
        assertTrue(gateway.calls.isEmpty())
        assertEquals(0, signedOutCallbacks)
        assertEquals(0, server.requestCount)
    }

    @Test fun `false ends it as before`() {
        val seen = java.util.concurrent.CopyOnWriteArrayList<String>()
        repo.setBranchEnded { code, _ ->
            seen += code
            false
        }
        // The access-off and now-staff ends: the session ends with their reasons.
        for ((code, reason) in listOf("STAFF_ACCESS_OFF" to SessionEndReason.AccessOff, "MEMBER_NOW_STAFF" to SessionEndReason.NowStaff)) {
            gateway.calls.clear()
            gateway.status.value = SessionStatus.Authenticated("u1")
            repo.consumeSessionEnded()
            repo.onProblem(dev.omni.pilot.api.ApiProblem(403, code))
            waitForLocalSignOut("$code never ended the session")
            assertTrue(repo.sessionEnded.value)
            assertEquals(reason, repo.endReason.value)
            assertEquals(SessionStatus.NotAuthenticated, gateway.status.value)
        }
        // The manager's sign-out of the branch: the person's own sign-out path, with its flag.
        gateway.calls.clear()
        gateway.status.value = SessionStatus.Authenticated("u1")
        repo.consumeSessionEnded()
        server.enqueue(MockResponse.Builder().code(200).body("""{"data":{"signed_out":true},"request_id":"r"}""").build())
        repo.onProblem(dev.omni.pilot.api.ApiProblem(403, "BRANCH_SIGNED_OUT"))
        waitForLocalSignOut("BRANCH_SIGNED_OUT never ended the session")
        assertTrue(repo.branchSignedOut.value)
        assertFalse(repo.sessionEnded.value)
        assertEquals(listOf("STAFF_ACCESS_OFF", "MEMBER_NOW_STAFF", "BRANCH_SIGNED_OUT"), seen.toList())
    }

    @Test fun `adoptVerified runs the session-adopted callbacks`() = runBlocking {
        val order = mutableListOf<String>()
        repo.addOnSessionAdopted { order += "first:${gateway.calls}" }
        repo.addOnSessionAdopted { throw IllegalStateException("one failing hook must not stop the next") }
        repo.addOnSessionAdopted { order += "last" }
        repo.adoptVerified(SessionTokens(access_token = "acc", refresh_token = "ref", expires_in = 3600))
        // They run at the end of adoptVerified: after the gateway imported the session.
        assertEquals(listOf("first:[import:acc:ref]", "last"), order)
    }

    @Test fun `MEMBER_NOW_STAFF ends the session with the now-staff reason and the notice is consumed back to revoked`() {
        gateway.status.value = SessionStatus.Authenticated("u1")
        repo.onProblem(dev.omni.pilot.api.ApiProblem(403, "MEMBER_NOW_STAFF"))
        assertTrue(repo.sessionEnded.value)
        assertEquals(SessionEndReason.NowStaff, repo.endReason.value)
        assertEquals(SessionStatus.NotAuthenticated, gateway.status.value)
        repo.consumeSessionEnded()
        assertFalse(repo.sessionEnded.value)
        assertEquals(SessionEndReason.Revoked, repo.endReason.value)
    }
}
