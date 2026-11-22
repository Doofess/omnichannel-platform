package dev.omni.pilot.onboarding

import dev.omni.pilot.api.model.Locale
import dev.omni.pilot.auth.IdempotentCall
import dev.omni.pilot.auth.SessionStatus
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.TestEnv
import dev.omni.pilot.testing.meJson
import dev.omni.pilot.testing.testDeskTickets
import java.time.Instant
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class PhoneViewModelTest {
    private lateinit var env: TestEnv
    private var now = 1_700_000_000_000L
    private val challenge = "/auth/sign-in/codes"
    private val installId = "11111111-2222-4333-8444-555555555555"

    @Before fun setUp() {
        env = TestEnv(SessionStatus.NotAuthenticated)
        env.fake.on("GET", "/me", Answer.ok(meJson()))
    }

    @After fun tearDown() {
        env.close()
    }

    private fun issued(resendAfterMs: Long) =
        Answer.ok("""{"challenge_id":"c1","expires_at":"2026-10-29T10:00:00Z","resend_after":"${Instant.ofEpochMilli(now + resendAfterMs)}"}""")

    private val tickets = testDeskTickets()
    private val deskOpen = "/auth/desk-sign-in"
    private val deskOpened = Answer.ok("""{"reference":"A1B2C3","pickup_token":"fake-pickup-token-for-tests","expires_at":"2026-11-08T10:00:00Z"}""")

    private fun desk(scope: CoroutineScope): DeskSignInModel {
        val checker = AdmissionChecker(env.fake.api, IdempotentCall(), "b1") { env.gate.refreshMe() }
        return DeskSignInModel(env.fake.api, tickets, { installId }, "b1", SignInFinisher(env.auth, checker, env.gate, env.scope), scope, Dispatchers.Unconfined)
    }

    private fun vm(scope: CoroutineScope, desk: DeskSignInModel = desk(scope)): PhoneViewModel {
        val checker = AdmissionChecker(env.fake.api, IdempotentCall(), "b1") { env.gate.refreshMe() }
        return PhoneViewModel(
            api = env.fake.api,
            calls = IdempotentCall(),
            clock = { now },
            installationId = { installId },
            finisher = SignInFinisher(env.auth, checker, env.gate, env.scope),
            desk = desk,
            scope = scope,
        )
    }

    private val completed = Answer.ok(
        """{"session":{"access_token":"A","refresh_token":"R","expires_in":3600},"account_id":"a1"}""",
    )
    private val admitted = Answer.ok("""{"state":"admitted","member":{"id":"m1","branch_id":"b1","active":true},"branch_whatsapp_url":null}""")

    @Test fun `send_posts_the_public_code_request`() = runTest {
        env.fake.on("POST", challenge, issued(90_000))
        val vm = vm(backgroundScope)
        vm.send("0500009999", Locale.he)
        val s = vm.state.value
        assertEquals(PhoneStep.Code, s.step)
        assertEquals("+972500009999", s.phone)
        assertEquals("c1", s.challengeId)
        assertEquals(90, s.countdownSeconds)
        assertNull(s.error)
        val sent = env.fake.requestsTo("POST", challenge).single()
        assertEquals(
            """{"phone_e164":"+972500009999","install_id":"$installId","locale":"he","client":"android"}""",
            sent.body,
        )
        assertNull(sent.headers["authorization"])
        assertNotNull(sent.headers["idempotency-key"])
    }

    @Test fun `send carries the language the screen shows`() = runTest {
        env.fake.on("POST", challenge, issued(90_000))
        vm(backgroundScope).send("0500009999", Locale.en)
        assertTrue(env.fake.requestsTo("POST", challenge).single().body.contains(""""locale":"en""""))
    }

    @Test fun `a resend_after in the past or beyond ten minutes starts 60 seconds`() = runTest {
        env.fake.on("POST", challenge, issued(-5_000))
        val past = vm(backgroundScope)
        past.send("0500009999", Locale.he)
        assertEquals(60, past.state.value.countdownSeconds)

        env.fake.on("POST", challenge, issued(601_000))
        val far = vm(backgroundScope)
        far.send("0500009999", Locale.he)
        assertEquals(60, far.state.value.countdownSeconds)
    }

    @Test fun `send_retry_after_a_lost_answer_reuses_the_key`() = runTest {
        env.fake.on("POST", challenge, Answer.NetworkFailure, issued(90_000))
        val vm = vm(backgroundScope)
        vm.send("0500009999", Locale.he)
        assertEquals(K.COMMON_NETWORK_ERROR, vm.state.value.error)
        assertEquals(0, vm.state.value.countdownSeconds)
        assertEquals(PhoneStep.Enter, vm.state.value.step)
        vm.send("0500009999", Locale.he)
        assertNull(vm.state.value.error)
        assertEquals(PhoneStep.Code, vm.state.value.step)
        val keys = env.fake.requestsTo("POST", challenge).map { it.headers["idempotency-key"] }
        assertEquals(2, keys.size)
        assertEquals(keys[0], keys[1])
    }

    @Test fun `a number that is not a phone number is a phone error without a request`() = runTest {
        val vm = vm(backgroundScope)
        vm.send("12345", Locale.he)
        assertEquals("PHONE_INVALID", vm.state.value.phoneError)
        assertTrue(env.fake.requests.isEmpty())
    }

    @Test fun `send_rate_limited_starts_the_countdown`() = runTest {
        env.fake.on("POST", challenge, Answer.problem(429, "RATE_LIMITED", "\"retry_after_seconds\":42"))
        val vm = vm(backgroundScope)
        vm.send("0500009999", Locale.he)
        assertEquals(42, vm.state.value.countdownSeconds)
        assertNull(vm.state.value.error)
        assertEquals(PhoneStep.Enter, vm.state.value.step)

        env.fake.on("POST", challenge, Answer.problem(429, "RATE_LIMITED"))
        val other = vm(backgroundScope)
        other.send("0500009999", Locale.he)
        assertEquals(60, other.state.value.countdownSeconds)
    }

    @Test fun `a refused send to the number a code went to flags already sent until the wait ends`() = runTest {
        env.fake.on("POST", challenge, issued(90_000), Answer.problem(429, "RATE_LIMITED", "\"retry_after_seconds\":42"))
        val vm = vm(backgroundScope)
        vm.send("0500009999", Locale.he)
        vm.changeNumber()
        vm.send("0500009999", Locale.he)
        assertTrue(vm.state.value.alreadySent)
        assertEquals(42, vm.state.value.countdownSeconds)
        assertEquals(PhoneStep.Enter, vm.state.value.step)
        waitOut(43_000)
        assertEquals(0, vm.state.value.countdownSeconds)
        assertFalse(vm.state.value.alreadySent)
    }

    @Test fun `a number that does not parse during the already-sent wait shows the invalid-number error and sends nothing (review round 2)`() = runTest {
        val vm = vm(backgroundScope)
        for (typed in listOf("", "05")) {
            env.fake.on("POST", challenge, issued(90_000), Answer.problem(429, "RATE_LIMITED", "\"retry_after_seconds\":42"))
            vm.changeNumber()
            vm.send("0500009999", Locale.he)
            vm.changeNumber()
            vm.send("0500009999", Locale.he)
            assertTrue(vm.state.value.alreadySent)
            val before = env.fake.requestsTo("POST", challenge).size
            vm.send(typed, Locale.he)
            assertEquals("PHONE_INVALID", vm.state.value.phoneError)
            assertEquals(before, env.fake.requestsTo("POST", challenge).size)
        }
    }

    @Test fun `a refusal without a retry-after is the generic wait, not already sent (review round 2)`() = runTest {
        env.fake.on("POST", challenge, issued(90_000), Answer.problem(429, "RATE_LIMITED"))
        val vm = vm(backgroundScope)
        vm.send("0500009999", Locale.he)
        vm.changeNumber()
        vm.send("0500009999", Locale.he)
        assertFalse(vm.state.value.alreadySent)
        assertFalse(vm.state.value.gotCodeOffered)
        assertEquals(60, vm.state.value.countdownSeconds)
    }

    @Test fun `a refused send to a number never sent to does not flag already sent`() = runTest {
        env.fake.on("POST", challenge, issued(90_000), Answer.problem(429, "RATE_LIMITED", "\"retry_after_seconds\":42"))
        val vm = vm(backgroundScope)
        vm.send("0500009999", Locale.he)
        vm.changeNumber()
        vm.send("0500008888", Locale.he)
        assertFalse(vm.state.value.alreadySent)
        assertEquals(42, vm.state.value.countdownSeconds)
    }

    @Test fun `PHONE_INVALID is shown as the phone error, INVALID_REQUEST as the generic one`() = runTest {
        env.fake.on("POST", challenge, Answer.problem(400, "PHONE_INVALID"))
        val vm = vm(backgroundScope)
        vm.send("0500009999", Locale.he)
        assertEquals("PHONE_INVALID", vm.state.value.phoneError)
        assertNull(vm.state.value.error)

        env.fake.on("POST", challenge, Answer.problem(400, "INVALID_REQUEST"))
        val other = vm(backgroundScope)
        other.send("0500009999", Locale.he)
        assertEquals("INVALID_REQUEST", other.state.value.error)
        assertNull(other.state.value.phoneError)
    }

    @Test fun `the countdown follows the clock and ends`() = runTest {
        env.fake.on("POST", challenge, issued(90_000))
        val vm = vm(backgroundScope)
        vm.send("0500009999", Locale.he)
        now += 30_000
        testScheduler.advanceTimeBy(1_001)
        testScheduler.runCurrent()
        assertEquals(60, vm.state.value.countdownSeconds)
        now += 61_000
        testScheduler.advanceTimeBy(1_001)
        testScheduler.runCurrent()
        assertEquals(0, vm.state.value.countdownSeconds)
        assertTrue(vm.state.value.resendOffered)
        assertFalse(vm.state.value.deskOffered)
    }

    private suspend fun TestScope.waitOut(ms: Long = 91_000) {
        now += ms
        testScheduler.advanceTimeBy(1_001)
        testScheduler.runCurrent()
    }

    @Test fun `the first wait offers send again, not reception`() = runTest {
        env.fake.on("POST", challenge, issued(90_000))
        env.fake.on("POST", deskOpen, deskOpened)
        val vm = vm(backgroundScope)
        vm.deskInstead()
        assertTrue(env.fake.requestsTo("POST", deskOpen).isEmpty())
        vm.send("0500009999", Locale.he)
        waitOut()
        assertTrue(vm.state.value.resendOffered)
        assertFalse(vm.state.value.deskOffered)
        vm.deskInstead()
        assertTrue(env.fake.requestsTo("POST", deskOpen).isEmpty())
    }

    @Test fun `after the second code only reception follows its wait`() = runTest {
        env.fake.on("POST", challenge, issued(90_000))
        env.fake.on("POST", deskOpen, deskOpened)
        val vm = vm(backgroundScope)
        vm.send("0500009999", Locale.he)
        waitOut()
        vm.resend(Locale.he)
        assertEquals(2, vm.state.value.sends)
        assertFalse(vm.state.value.resendOffered)
        assertTrue(vm.state.value.countdownSeconds > 0)
        assertFalse(vm.state.value.deskOffered)
        vm.deskInstead()
        assertTrue(env.fake.requestsTo("POST", deskOpen).isEmpty())
        waitOut()
        assertTrue(vm.state.value.deskOffered)
        vm.deskInstead()
        val sent = env.fake.requestsTo("POST", deskOpen).single()
        assertEquals("""{"branch_id":"b1","phone_e164":"+972500009999","install_id":"$installId","client":"android"}""", sent.body)
        assertEquals("A1B2C3", vm.desk.state.value.ticket?.reference)
        assertNull(vm.desk.state.value.reason)
    }

    @Test fun `resend is ignored once two codes were sent`() = runTest {
        env.fake.on("POST", challenge, issued(90_000))
        val vm = vm(backgroundScope)
        vm.send("0500009999", Locale.he)
        waitOut()
        vm.resend(Locale.he)
        waitOut()
        vm.resend(Locale.he)
        assertEquals(2, env.fake.requestsTo("POST", challenge).size)
        assertEquals(2, vm.state.value.sends)
    }

    @Test fun `going back and sending to the same number again counts`() = runTest {
        env.fake.on("POST", challenge, issued(90_000))
        val vm = vm(backgroundScope)
        vm.send("0500009999", Locale.he)
        waitOut()
        vm.changeNumber()
        vm.send("0500009999", Locale.he)
        assertEquals(2, vm.state.value.sends)
        assertFalse(vm.state.value.resendOffered)
    }

    @Test fun `another number starts the count again`() = runTest {
        env.fake.on("POST", challenge, issued(90_000))
        val vm = vm(backgroundScope)
        vm.send("0500009999", Locale.he)
        waitOut()
        vm.changeNumber()
        vm.send("0500008888", Locale.he)
        assertEquals(1, vm.state.value.sends)
        waitOut()
        assertTrue(vm.state.value.resendOffered)
    }

    @Test fun `a rate-limited resend counts as the second try and offers reception at once`() = runTest {
        env.fake.on("POST", challenge, issued(90_000), Answer.problem(429, "RATE_LIMITED", "\"retry_after_seconds\":120"))
        val vm = vm(backgroundScope)
        vm.send("0500009999", Locale.he)
        waitOut()
        vm.resend(Locale.he)
        assertEquals(2, vm.state.value.sends)
        assertEquals(0, vm.state.value.countdownSeconds)
        assertFalse(vm.state.value.resendOffered)
        assertTrue(vm.state.value.deskOffered)
    }

    @Test fun `account_disabled_on_verify_then_challenge_invalid_reads_as_check_failed`() = runTest {
        spentChallengeReadsAsCheckFailed("ACCOUNT_DISABLED")
    }

    @Test fun `recovery_in_progress_on_verify_then_challenge_invalid_reads_as_check_failed`() = runTest {
        spentChallengeReadsAsCheckFailed("RECOVERY_IN_PROGRESS")
    }

    private suspend fun TestScope.spentChallengeReadsAsCheckFailed(code: String) {
        env.fake.on("POST", challenge, issued(90_000))
        env.fake.on("POST", "$challenge/c1/verify", Answer.problem(403, code), Answer.problem(400, "CHALLENGE_INVALID"))
        val vm = vm(backgroundScope)
        vm.send("0500009999", Locale.he)
        vm.verify("123456")
        assertEquals(code, vm.state.value.error)
        vm.verify("123456")
        assertEquals(K.PHONE_CHECK_FAILED, vm.state.value.error)
    }

    @Test fun `desk_sign_in_required_on_verify_opens_the_desk_with_its_reason`() = runTest {
        env.fake.on("POST", challenge, issued(90_000))
        env.fake.on("POST", "$challenge/c1/verify", Answer.problem(403, "DESK_SIGN_IN_REQUIRED"))
        env.fake.on("POST", deskOpen, deskOpened)
        val vm = vm(backgroundScope)
        vm.send("0500009999", Locale.he)
        vm.verify("123456")
        assertEquals("DESK_SIGN_IN_REQUIRED", vm.desk.state.value.reason)
        assertEquals("A1B2C3", vm.desk.state.value.ticket?.reference)
        assertNull(vm.state.value.error)
    }

    @Test fun `a desk open that fails shows its error on the phone screen`() = runTest {
        env.fake.on("POST", challenge, issued(90_000))
        env.fake.on("POST", "$challenge/c1/verify", Answer.problem(403, "DESK_SIGN_IN_REQUIRED"))
        env.fake.on("POST", deskOpen, Answer.problem(429, "RATE_LIMITED"))
        val vm = vm(backgroundScope)
        vm.send("0500009999", Locale.he)
        vm.verify("123456")
        assertNull(vm.desk.state.value.ticket)
        assertEquals("RATE_LIMITED", vm.state.value.error)
        // The banner shows one error: the desk model's copy is dropped once the phone's holds it.
        assertNull(vm.desk.state.value.error)
    }

    @Test fun `resend sends a new code to the same number`() = runTest {
        env.fake.on("POST", challenge, issued(30_000), issued(90_000))
        val vm = vm(backgroundScope)
        vm.send("0500009999", Locale.he)
        now += 61_000
        testScheduler.advanceTimeBy(1_001)
        testScheduler.runCurrent()
        vm.resend(Locale.en)
        val bodies = env.fake.requestsTo("POST", challenge).map { it.body }
        assertEquals(2, bodies.size)
        assertTrue(bodies[1].contains(""""phone_e164":"+972500009999"""") && bodies[1].contains(""""locale":"en""""))
    }

    @Test fun `verify_posts_code_and_install_id_without_bearer`() = runTest {
        env.fake.on("POST", challenge, issued(90_000))
        env.fake.on("POST", "$challenge/c1/verify", completed)
        env.fake.on("POST", "/me/admission-checks", admitted)
        val vm = vm(backgroundScope)
        vm.send("0500009999", Locale.he)
        vm.verify("123456")
        val sent = env.fake.requestsTo("POST", "$challenge/c1/verify").single()
        assertEquals("""{"code":"123456","install_id":"$installId"}""", sent.body)
        assertNull(sent.headers["authorization"])
        assertNotNull(sent.headers["idempotency-key"])
        assertNull(vm.state.value.error)
        assertFalse(vm.state.value.busy)
    }

    @Test fun `verify_imports_the_session_then_checks_admission`() = runTest {
        env.fake.on("POST", challenge, issued(90_000))
        env.fake.on("POST", "$challenge/c1/verify", completed)
        var callsAtAdmission: List<String> = emptyList()
        env.fake.on("POST", "/me/admission-checks") {
            callsAtAdmission = env.gateway.calls.toList()
            admitted
        }
        val vm = vm(backgroundScope)
        vm.send("0500009999", Locale.he)
        vm.verify("123456")
        assertEquals(listOf("import:A:R"), callsAtAdmission)
        val routes = env.fake.routes
        assertTrue(routes.indexOf("POST $challenge/c1/verify") < routes.indexOf("POST /me/admission-checks"))
    }

    @Test fun `verify_finishes_when_the_caller_is_cancelled`() = runBlocking {
        env.fake.on("POST", challenge, issued(90_000))
        env.fake.on("POST", "$challenge/c1/verify", completed)
        env.fake.on("POST", "/me/admission-checks", admitted)
        val inImport = CompletableDeferred<Unit>()
        env.gateway.importGate = inImport
        val vm = vm(env.scope)
        vm.send("0500009999", Locale.he)
        val caller = launch { vm.verify("123456") }
        withTimeout(10_000) { while (env.gateway.calls.none { it.startsWith("import:") }) delay(10) }
        // The verify answer is in and the session is being taken: the person rotates the phone.
        caller.cancel()
        caller.join()
        // The sign-in goes on in the app scope, so the screen that comes back shows it still running.
        assertTrue(vm.state.value.busy)
        inImport.complete(Unit)
        withTimeout(10_000) { while (env.fake.requestsTo("POST", "/me/admission-checks").isEmpty()) delay(10) }
        withTimeout(10_000) { while (vm.state.value.busy) delay(10) }
        delay(200)
        assertEquals(1, env.fake.requestsTo("POST", "/me/admission-checks").size)
        assertEquals(1, env.gateway.calls.count { it.startsWith("import:") })
    }

    // Review I2: the calls themselves ran in the screen's scope, so a rotation while one was out cancelled it after the
    // server had acted (a code sent, a session minted). The answer is held until the caller is gone, then must land.
    @Test fun `a code sent while the screen goes away still moves to the code step`() = runBlocking {
        env.fake.on("POST", challenge, issued(90_000))
        val held = env.fake.hold("POST", challenge)
        val vm = vm(env.scope)
        val caller = launch { vm.send("0500009999", Locale.he) }
        withTimeout(10_000) { while (!held.isReached) delay(10) }
        caller.cancel()
        caller.join()
        held.release()
        withTimeout(10_000) { while (vm.state.value.challengeId == null) delay(10) }
        assertEquals(PhoneStep.Code, vm.state.value.step)
        assertEquals(1, env.fake.requestsTo("POST", challenge).size)
    }

    @Test fun `a verify answer that lands after the screen went away still signs in`() = runBlocking {
        env.fake.on("POST", challenge, issued(90_000))
        env.fake.on("POST", "$challenge/c1/verify", completed)
        env.fake.on("POST", "/me/admission-checks", admitted)
        val vm = vm(env.scope)
        vm.send("0500009999", Locale.he)
        val held = env.fake.hold("POST", "$challenge/c1/verify")
        val caller = launch { vm.verify("123456") }
        withTimeout(10_000) { while (!held.isReached) delay(10) }
        caller.cancel()
        caller.join()
        held.release()
        withTimeout(10_000) { while (env.fake.requestsTo("POST", "/me/admission-checks").isEmpty()) delay(10) }
        assertEquals(1, env.gateway.calls.count { it.startsWith("import:") })
        assertEquals(1, env.fake.requestsTo("POST", "$challenge/c1/verify").size)
    }

    @Test fun `a desk request opened while the screen goes away keeps its ticket`() = runBlocking {
        env.fake.on("POST", challenge, issued(90_000))
        env.fake.on("POST", deskOpen, deskOpened)
        val vm = vm(env.scope)
        vm.send("0500009999", Locale.he)
        now += 91_000
        withTimeout(10_000) { while (vm.state.value.countdownSeconds != 0) delay(10) }
        vm.resend(Locale.he)
        now += 91_000
        withTimeout(10_000) { while (!vm.state.value.deskOffered) delay(10) }
        val held = env.fake.hold("POST", deskOpen)
        val caller = launch { vm.deskInstead() }
        withTimeout(10_000) { while (!held.isReached) delay(10) }
        caller.cancel()
        caller.join()
        held.release()
        withTimeout(10_000) { while (vm.desk.state.value.ticket == null) delay(10) }
        assertEquals("A1B2C3", vm.desk.state.value.ticket?.reference)
        assertEquals(1, env.fake.requestsTo("POST", deskOpen).size)
    }

    @Test fun `wrong_code_shows_challenge_invalid`() = runTest {
        env.fake.on("POST", challenge, issued(90_000))
        env.fake.on("POST", "$challenge/c1/verify", Answer.problem(400, "CHALLENGE_INVALID"))
        val vm = vm(backgroundScope)
        vm.send("0500009999", Locale.he)
        vm.verify("000000")
        assertEquals("CHALLENGE_INVALID", vm.state.value.error)
        assertEquals(PhoneStep.Code, vm.state.value.step)
        assertTrue(env.fake.requestsTo("POST", "/me/admission-checks").isEmpty())
        assertTrue(env.gateway.calls.isEmpty())
    }

    @Test fun `lost_answer_then_challenge_invalid_reads_as_check_failed`() = runTest {
        env.fake.on("POST", challenge, issued(90_000))
        env.fake.on("POST", "$challenge/c1/verify", Answer.NetworkFailure, Answer.problem(400, "CHALLENGE_INVALID"))
        val vm = vm(backgroundScope)
        vm.send("0500009999", Locale.he)
        vm.verify("123456")
        assertEquals(K.COMMON_NETWORK_ERROR, vm.state.value.error)
        vm.verify("123456")
        assertEquals(K.PHONE_CHECK_FAILED, vm.state.value.error)
    }

    @Test fun `a new challenge forgets a lost answer`() = runTest {
        env.fake.on("POST", challenge, issued(0), issued(90_000))
        env.fake.on("POST", "$challenge/c1/verify", Answer.NetworkFailure, Answer.problem(400, "CHALLENGE_INVALID"))
        val vm = vm(backgroundScope)
        vm.send("0500009999", Locale.he)
        vm.verify("123456")
        vm.changeNumber()
        vm.send("0500009999", Locale.he)
        vm.verify("000000")
        assertEquals("CHALLENGE_INVALID", vm.state.value.error)
    }

    @Test fun `CODE_UNAVAILABLE on verify says the check failed`() = runTest {
        env.fake.on("POST", challenge, issued(90_000))
        env.fake.on("POST", "$challenge/c1/verify", Answer.problem(409, "CODE_UNAVAILABLE"))
        val vm = vm(backgroundScope)
        vm.send("0500009999", Locale.he)
        vm.verify("123456")
        assertEquals(K.PHONE_CHECK_FAILED, vm.state.value.error)
    }

    @Test fun `a failed admission check after a good verification is ignored`() = runTest {
        env.fake.on("POST", challenge, issued(90_000))
        env.fake.on("POST", "$challenge/c1/verify", completed)
        env.fake.on("POST", "/me/admission-checks", Answer.NetworkFailure)
        val vm = vm(backgroundScope)
        vm.send("0500009999", Locale.he)
        vm.verify("123456")
        assertNull(vm.state.value.error)
        assertFalse(vm.state.value.busy)
        assertEquals(1, env.fake.requestsTo("POST", "$challenge/c1/verify").size)
    }

    @Test fun `change number goes back to the number step and clears the countdown`() = runTest {
        env.fake.on("POST", challenge, issued(90_000))
        val vm = vm(backgroundScope)
        vm.send("0500009999", Locale.he)
        vm.changeNumber()
        val s = vm.state.value
        assertEquals(PhoneStep.Enter, s.step)
        assertNull(s.challengeId)
        assertEquals(0, s.countdownSeconds)
        assertNotEquals("", s.phone)
    }
}
