package dev.omni.pilot.onboarding

import dev.omni.pilot.auth.IdempotentCall
import dev.omni.pilot.auth.SessionStatus
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.TestEnv
import dev.omni.pilot.testing.meJson
import dev.omni.pilot.testing.testDeskTickets
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import kotlin.coroutines.CoroutineContext
import org.robolectric.RobolectricTestRunner

/** Runs each dispatched block inline and counts them: a store write that went through it ran on the io dispatcher. */
private class CountingDispatcher : CoroutineDispatcher() {
    @Volatile var count = 0

    override fun dispatch(context: CoroutineContext, block: Runnable) {
        count++
        block.run()
    }
}

@RunWith(RobolectricTestRunner::class)
class DeskSignInModelTest {
    private val io = CountingDispatcher()
    private lateinit var env: TestEnv
    private lateinit var store: DeskTicketStore
    private val installId = "11111111-2222-4333-8444-555555555555"
    private val phone = "+972509700001"
    private val open = "/auth/desk-sign-in"
    private val status = "/auth/desk-sign-in/status"
    private val withdraw = "/auth/desk-sign-in/withdraw"
    private val token = "fake-pickup-token-for-tests"
    private val ticket = DeskTicket(pickupToken = token, reference = "A1B2C3", phone = phone, expiresAt = "2026-11-08T10:00:00Z")
    private val admitted = Answer.ok("""{"state":"admitted","member":{"id":"m1","branch_id":"b1","active":true},"branch_whatsapp_url":null}""")

    @Before fun setUp() {
        env = TestEnv(SessionStatus.NotAuthenticated)
        env.fake.on("GET", "/me", Answer.ok(meJson()))
        env.fake.on("POST", "/me/admission-checks", admitted)
        store = testDeskTickets()
    }

    @After fun tearDown() {
        env.close()
    }

    private fun model(io: CoroutineDispatcher = this.io): DeskSignInModel {
        val checker = AdmissionChecker(env.fake.api, IdempotentCall(), "b1") { env.gate.refreshMe() }
        return DeskSignInModel(
            api = env.fake.api,
            store = store,
            installationId = { installId },
            pilotBranchId = "b1",
            finisher = SignInFinisher(env.auth, checker, env.gate, env.scope),
            scope = env.scope,
            io = io,
        )
    }

    /** A model that holds [ticket], polled once with [answer]. */
    private fun polled(answer: Answer): DeskSignInModel {
        store.save(ticket)
        env.fake.on("POST", status, answer)
        val m = model()
        runBlocking { m.poll() }
        return m
    }

    private fun statusJson(state: String, session: Boolean = false) =
        Answer.ok(
            """{"state":"$state"""" +
                (if (session) ""","session":{"access_token":"fake-access","refresh_token":"fake-refresh","expires_in":3600},"account_id":"a1"""" else "") + "}",
        )

    private val opened = Answer.ok("""{"reference":"A1B2C3","pickup_token":"$token","expires_at":"2026-11-08T10:00:00Z"}""")

    @Test fun `open_posts_branch_phone_install_and_client_without_bearer_and_saves_the_ticket`() = runBlocking {
        env.fake.on("POST", open, opened)
        val m = model()
        assertTrue(m.open(phone))
        val sent = env.fake.requestsTo("POST", open).single()
        assertEquals("""{"branch_id":"b1","phone_e164":"$phone","install_id":"$installId","client":"android"}""", sent.body)
        assertNull(sent.headers["authorization"])
        assertEquals(ticket, store.load())
        val s = m.state.value
        assertEquals(ticket, s.ticket)
        assertEquals(phone, s.lastPhone)
        assertNull(s.error)
        assertNull(s.reason)
    }

    @Test fun `ticket_writes_run_on_the_io_dispatcher`() = runBlocking {
        env.fake.on("POST", open, opened)
        env.fake.on("POST", withdraw, Answer.ok("{}"))
        val m = model()
        assertEquals(0, io.count)
        assertTrue(m.open(phone))
        val afterOpen = io.count
        assertTrue("the save did not go through the io dispatcher", afterOpen >= 1)
        m.useCode()
        assertTrue("the clear did not go through the io dispatcher", io.count > afterOpen)
        assertNull(store.load())
    }

    @Test fun `open_keeps_the_reason_it_was_given`() = runBlocking {
        env.fake.on("POST", open, opened)
        val m = model()
        m.open(phone, reason = "DESK_SIGN_IN_REQUIRED")
        assertEquals("DESK_SIGN_IN_REQUIRED", m.state.value.reason)
    }

    @Test fun `open_failure_keeps_no_ticket_and_shows_the_error`() = runBlocking {
        env.fake.on("POST", open, Answer.problem(429, "RATE_LIMITED"))
        val m = model()
        assertFalse(m.open(phone))
        assertNull(m.state.value.ticket)
        assertNull(store.load())
        assertEquals("RATE_LIMITED", m.state.value.error)
        assertEquals(phone, m.state.value.lastPhone)
        assertFalse(m.state.value.busy)
    }

    @Test fun `poll_open_changes_nothing`() {
        val m = polled(statusJson("open"))
        assertEquals(ticket, m.state.value.ticket)
        assertNull(m.state.value.notice)
        assertEquals(ticket, store.load())
        val sent = env.fake.requestsTo("POST", status).single()
        assertEquals("""{"pickup_token":"$token"}""", sent.body)
        assertNull(sent.headers["authorization"])
    }

    @Test fun `poll_approved_with_a_session_imports_and_clears`() {
        val m = polled(statusJson("approved", session = true))
        assertNull(m.state.value.ticket)
        assertNull(m.state.value.notice)
        assertNull(m.state.value.error)
        assertNull(store.load())
        assertTrue(env.gateway.calls.any { it.startsWith("import:") })
        assertEquals(1, env.fake.requestsTo("POST", "/me/admission-checks").size)
    }

    // Review I3: the poll ran in the screen's lifecycle, so the screen turning off while the approved answer was out
    // cancelled the one call that carries the session; the next poll then read `claimed`. The answer is held until the
    // poller is gone, then must still sign the person in.
    @Test fun `an approved answer that lands after the poller stopped still signs in`() = runBlocking {
        store.save(ticket)
        env.fake.on("POST", status, statusJson("approved", session = true))
        val m = model()
        val held = env.fake.hold("POST", status)
        val poller = launch { m.poll() }
        withTimeout(10_000) { while (!held.isReached) delay(10) }
        poller.cancel()
        poller.join()
        held.release()
        withTimeout(10_000) { while (m.state.value.ticket != null) delay(10) }
        assertTrue(env.gateway.calls.any { it.startsWith("import:") })
        assertNull(m.state.value.notice)
        assertNull(store.load())
    }

    @Test fun `a desk request opened while the caller goes away keeps its ticket`() = runBlocking {
        env.fake.on("POST", open, opened)
        val m = model()
        val held = env.fake.hold("POST", open)
        val caller = launch { m.open(phone) }
        withTimeout(10_000) { while (!held.isReached) delay(10) }
        caller.cancel()
        caller.join()
        held.release()
        withTimeout(10_000) { while (m.state.value.ticket == null) delay(10) }
        assertEquals(ticket, store.load())
    }

    @Test fun `approved_imports_before_clearing`() {
        store.save(ticket)
        val seen = mutableListOf<DeskTicket?>()
        // The admission check runs inside the finisher, after the import: the ticket must still be stored then.
        env.fake.on("POST", status, statusJson("approved", session = true))
        env.fake.on("POST", "/me/admission-checks") {
            seen += store.load()
            admitted
        }
        runBlocking { model().poll() }
        assertEquals(listOf<DeskTicket?>(ticket), seen)
        assertNull(store.load())
    }

    @Test fun `approved_but_finish_fails_clears_and_shows_the_error`() {
        store.save(ticket)
        env.fake.on("POST", status, statusJson("approved", session = true))
        env.gateway.importError = java.io.IOException("simulated")
        val m = model()
        runBlocking { m.poll() }
        assertNull(store.load())
        assertNull(m.state.value.ticket)
        assertEquals(K.COMMON_NETWORK_ERROR, m.state.value.error)
        assertNull(m.state.value.notice)
    }

    @Test fun `poll_approved_without_a_session_clears_with_the_closed_notice`() {
        val m = polled(statusJson("approved"))
        assertNull(m.state.value.ticket)
        assertEquals("DESK_REQUEST_CLOSED", m.state.value.notice)
        assertNull(store.load())
    }

    @Test fun `poll_claimed_clears_with_the_closed_notice`() {
        val m = polled(statusJson("claimed"))
        assertNull(m.state.value.ticket)
        assertEquals("DESK_REQUEST_CLOSED", m.state.value.notice)
        assertNull(store.load())
    }

    @Test fun `poll_declined_clears_with_the_declined_notice`() {
        val m = polled(statusJson("declined"))
        assertNull(m.state.value.ticket)
        assertEquals(K.DESK_PENDING_DECLINED, m.state.value.notice)
        assertNull(store.load())
    }

    @Test fun `poll_expired_clears_with_the_expired_notice`() {
        val m = polled(statusJson("expired"))
        assertNull(m.state.value.ticket)
        assertEquals(K.DESK_SIGN_IN_EXPIRED, m.state.value.notice)
        assertNull(store.load())
    }

    @Test fun `poll_withdrawn_clears_without_a_notice`() {
        val m = polled(statusJson("withdrawn"))
        assertNull(m.state.value.ticket)
        assertNull(m.state.value.notice)
        assertNull(store.load())
    }

    @Test fun `poll_rate_limited_keeps_the_ticket`() {
        val m = polled(Answer.problem(429, "RATE_LIMITED"))
        assertEquals(ticket, m.state.value.ticket)
        assertEquals(ticket, store.load())
        assertNull(m.state.value.notice)
        assertNull(m.state.value.error)
    }

    @Test fun `poll_network_error_keeps_the_ticket`() {
        val m = polled(Answer.NetworkFailure)
        assertEquals(ticket, m.state.value.ticket)
        assertEquals(ticket, store.load())
        assertNull(m.state.value.error)
    }

    @Test fun `poll_server_error_keeps_the_ticket`() {
        val m = polled(Answer.problem(503, "TEMPORARILY_UNAVAILABLE"))
        assertEquals(ticket, m.state.value.ticket)
        assertEquals(ticket, store.load())
        assertNull(m.state.value.error)
    }

    @Test fun `poll_with_no_ticket_makes_no_call`() = runBlocking {
        model().poll()
        assertTrue(env.fake.requestsTo("POST", status).isEmpty())
    }

    @Test fun `ticket_survives_a_new_model_over_the_same_store`() = runBlocking {
        env.fake.on("POST", open, opened)
        model().open(phone)
        val again = model()
        assertEquals(ticket, again.state.value.ticket)
        assertEquals(phone, again.state.value.lastPhone)
    }

    @Test fun `use_code_withdraws_and_clears_even_when_withdraw_fails`() = runBlocking {
        store.save(ticket)
        env.fake.on("POST", withdraw, Answer.NetworkFailure)
        val m = model()
        m.useCode()
        val sent = env.fake.requestsTo("POST", withdraw).single()
        assertEquals("""{"pickup_token":"$token"}""", sent.body)
        assertNull(sent.headers["authorization"])
        assertNull(m.state.value.ticket)
        assertNull(store.load())
        assertEquals(phone, m.state.value.lastPhone)
        assertNull(m.state.value.error)
        assertFalse(m.state.value.busy)
    }

    @Test fun `a_use_code_whose_caller_goes_away_during_the_clear_still_shows_no_ticket`() = runBlocking {
        // a real disk thread, kept busy so the clear waits behind it while the caller is cancelled
        val disk = Executors.newSingleThreadExecutor()
        val diskDispatcher = disk.asCoroutineDispatcher()
        try {
            store.save(ticket)
            env.fake.on("POST", withdraw, Answer.ok("""{"state":"withdrawn"}"""))
            val m = model(diskDispatcher)
            val busy = CountDownLatch(1)
            val release = CountDownLatch(1)
            disk.execute {
                busy.countDown()
                release.await()
            }
            busy.await()
            val caller = launch { m.useCode() }
            withTimeout(10_000) { while (env.fake.requestsTo("POST", withdraw).isEmpty()) delay(10) }
            caller.cancel()
            release.countDown()
            caller.join()
            withTimeout(10_000) { while (store.load() != null) delay(10) }
            assertNull("the state still shows the cleared ticket", m.state.value.ticket)
            assertFalse(m.state.value.busy)
            assertEquals(phone, m.state.value.lastPhone)
        } finally {
            diskDispatcher.close()
        }
    }

    @Test fun `use_code_withdraws_and_clears`() = runBlocking {
        store.save(ticket)
        env.fake.on("POST", withdraw, Answer.ok("""{"state":"withdrawn"}"""))
        val m = model()
        m.useCode()
        assertNull(m.state.value.ticket)
        assertNull(store.load())
        assertNotNull(m.state.value.lastPhone)
    }

    @Test fun `consume_notice_clears_it`() {
        val m = polled(statusJson("declined"))
        m.consumeNotice()
        assertNull(m.state.value.notice)
    }
}
