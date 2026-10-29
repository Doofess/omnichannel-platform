package dev.omni.pilot.onboarding

import dev.omni.pilot.api.me
import dev.omni.pilot.auth.IdempotentCall
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.TestEnv
import dev.omni.pilot.testing.meJson
import java.time.Instant
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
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
    private val challenge = "/auth/phone-challenges"

    @Before fun setUp() {
        env = TestEnv()
        env.fake.on("GET", "/me", Answer.ok(meJson()))
    }

    @After fun tearDown() {
        env.close()
    }

    private fun issued(resendAfterMs: Long) =
        Answer.ok("""{"challenge_id":"c1","expires_at":"2026-10-29T10:00:00Z","resend_after":"${Instant.ofEpochMilli(now + resendAfterMs)}"}""")

    private fun vm(scope: CoroutineScope) = PhoneViewModel(
        api = env.fake.api,
        auth = env.auth,
        calls = IdempotentCall(),
        clock = { now },
        pilotBranchId = "b1",
        checker = AdmissionChecker(env.fake.api, IdempotentCall(), "b1") { env.fake.api.me() },
        scope = scope,
    )

    private val verifiedWithSession =
        Answer.ok("""{"verified":true,"next":"admission","session":{"access_token":"A","refresh_token":"R","expires_in":3600}}""")
    private val admitted = Answer.ok("""{"state":"admitted","member":{"id":"m1","branch_id":"b1","active":true},"branch_whatsapp_url":null}""")

    @Test fun `send issues a challenge and starts the countdown from resend_after`() = runTest {
        env.fake.on("POST", challenge, issued(90_000))
        val vm = vm(backgroundScope)
        vm.send("0500009999")
        val s = vm.state.value
        assertEquals(PhoneStep.Code, s.step)
        assertEquals("+972500009999", s.phone)
        assertEquals("c1", s.challengeId)
        assertEquals(90, s.countdownSeconds)
        assertNull(s.error)
        assertEquals("""{"phone_e164":"+972500009999"}""", env.fake.requestsTo("POST", challenge).single().body)
    }

    @Test fun `a resend_after in the past or beyond ten minutes starts 60 seconds`() = runTest {
        env.fake.on("POST", challenge, issued(-5_000))
        val past = vm(backgroundScope)
        past.send("0500009999")
        assertEquals(60, past.state.value.countdownSeconds)

        env.fake.on("POST", challenge, issued(601_000))
        val far = vm(backgroundScope)
        far.send("0500009999")
        assertEquals(60, far.state.value.countdownSeconds)
    }

    @Test fun `a failed issue keeps the key and does not start the countdown`() = runTest {
        env.fake.on("POST", challenge, Answer.NetworkFailure, issued(90_000))
        val vm = vm(backgroundScope)
        vm.send("0500009999")
        assertEquals(K.COMMON_NETWORK_ERROR, vm.state.value.error)
        assertEquals(0, vm.state.value.countdownSeconds)
        assertEquals(PhoneStep.Enter, vm.state.value.step)
        vm.send("0500009999")
        assertNull(vm.state.value.error)
        assertEquals(PhoneStep.Code, vm.state.value.step)
        val keys = env.fake.requestsTo("POST", challenge).map { it.headers["idempotency-key"] }
        assertEquals(2, keys.size)
        assertEquals(keys[0], keys[1])
    }

    @Test fun `a number that is not a phone number is a phone error without a request`() = runTest {
        val vm = vm(backgroundScope)
        vm.send("12345")
        assertEquals("PHONE_INVALID", vm.state.value.phoneError)
        assertTrue(env.fake.requests.isEmpty())
    }

    @Test fun `RATE_LIMITED starts a countdown from retry_after_seconds or 60`() = runTest {
        env.fake.on("POST", challenge, Answer.problem(429, "RATE_LIMITED", "\"retry_after_seconds\":42"))
        val vm = vm(backgroundScope)
        vm.send("0500009999")
        assertEquals(42, vm.state.value.countdownSeconds)
        assertNull(vm.state.value.error)
        assertEquals(PhoneStep.Enter, vm.state.value.step)

        env.fake.on("POST", challenge, Answer.problem(429, "RATE_LIMITED"))
        val other = vm(backgroundScope)
        other.send("0500009999")
        assertEquals(60, other.state.value.countdownSeconds)
    }

    @Test fun `PHONE_INVALID is shown as the phone error, INVALID_REQUEST as the generic one`() = runTest {
        env.fake.on("POST", challenge, Answer.problem(400, "PHONE_INVALID"))
        val vm = vm(backgroundScope)
        vm.send("0500009999")
        assertEquals("PHONE_INVALID", vm.state.value.phoneError)
        assertNull(vm.state.value.error)

        env.fake.on("POST", challenge, Answer.problem(400, "INVALID_REQUEST"))
        val other = vm(backgroundScope)
        other.send("0500009999")
        assertEquals("INVALID_REQUEST", other.state.value.error)
        assertNull(other.state.value.phoneError)
    }

    @Test fun `the countdown follows the clock and ends`() = runTest {
        env.fake.on("POST", challenge, issued(90_000))
        val vm = vm(backgroundScope)
        vm.send("0500009999")
        now += 30_000
        testScheduler.advanceTimeBy(1_001)
        testScheduler.runCurrent()
        assertEquals(60, vm.state.value.countdownSeconds)
        now += 61_000
        testScheduler.advanceTimeBy(1_001)
        testScheduler.runCurrent()
        assertEquals(0, vm.state.value.countdownSeconds)
    }

    @Test fun `desk instead is offered only while the countdown is not running`() = runTest {
        env.fake.on("POST", challenge, issued(90_000))
        env.fake.on("POST", "/auth/desk-verification", Answer.ok("""{"state":"open","requested_at":"2026-10-29T08:00:00Z","reference":"A1B2C3"}"""))
        val vm = vm(backgroundScope)
        vm.send("0500009999")
        assertFalse(vm.state.value.deskOffered)
        vm.deskInstead()
        assertTrue(env.fake.requestsTo("POST", "/auth/desk-verification").isEmpty())

        now += 91_000
        testScheduler.advanceTimeBy(1_001)
        testScheduler.runCurrent()
        assertTrue(vm.state.value.deskOffered)
        vm.deskInstead()
        assertEquals(
            """{"branch_id":"b1","phone_e164":"+972500009999"}""",
            env.fake.requestsTo("POST", "/auth/desk-verification").single().body,
        )
        assertEquals("GET /me", env.fake.routes.last())
    }

    @Test fun `verify adopts the returned session, runs the admission check and refreshes me`() = runTest {
        env.fake.on("POST", challenge, issued(90_000))
        env.fake.on("POST", "$challenge/c1/verify", verifiedWithSession)
        env.fake.on("POST", "/me/admission-checks", admitted)
        val vm = vm(backgroundScope)
        vm.send("0500009999")
        vm.verify("123456")
        assertEquals(
            listOf("POST $challenge", "POST $challenge/c1/verify", "POST /me/admission-checks", "GET /me"),
            env.fake.routes,
        )
        assertEquals("""{"code":"123456"}""", env.fake.requestsTo("POST", "$challenge/c1/verify").single().body)
        assertTrue(env.gateway.calls.contains("import:A:R"))
        assertNull(vm.state.value.error)
        assertFalse(vm.state.value.busy)
    }

    @Test fun `a replayed verification without tokens refreshes the session instead`() = runTest {
        env.fake.on("POST", challenge, issued(90_000))
        env.fake.on("POST", "$challenge/c1/verify", Answer.ok("""{"verified":true,"next":"admission"}"""))
        env.fake.on("POST", "/me/admission-checks", admitted)
        val vm = vm(backgroundScope)
        vm.send("0500009999")
        vm.verify("123456")
        assertTrue(env.gateway.calls.contains("refresh"))
    }

    @Test fun `CHALLENGE_INVALID shows the error and keeps the code step`() = runTest {
        env.fake.on("POST", challenge, issued(90_000))
        env.fake.on("POST", "$challenge/c1/verify", Answer.problem(400, "CHALLENGE_INVALID"))
        val vm = vm(backgroundScope)
        vm.send("0500009999")
        vm.verify("000000")
        assertEquals("CHALLENGE_INVALID", vm.state.value.error)
        assertEquals(PhoneStep.Code, vm.state.value.step)
        assertTrue(env.fake.requestsTo("POST", "/me/admission-checks").isEmpty())
    }

    @Test fun `CODE_UNAVAILABLE on verify says the check failed`() = runTest {
        env.fake.on("POST", challenge, issued(90_000))
        env.fake.on("POST", "$challenge/c1/verify", Answer.problem(409, "CODE_UNAVAILABLE"))
        val vm = vm(backgroundScope)
        vm.send("0500009999")
        vm.verify("123456")
        assertEquals(K.PHONE_CHECK_FAILED, vm.state.value.error)
    }

    @Test fun `a failed admission check after a good verification does not verify again`() = runTest {
        env.fake.on("POST", challenge, issued(90_000))
        env.fake.on("POST", "$challenge/c1/verify", verifiedWithSession)
        env.fake.on("POST", "/me/admission-checks", Answer.NetworkFailure, admitted)
        val vm = vm(backgroundScope)
        vm.send("0500009999")
        vm.verify("123456")
        assertEquals(K.COMMON_NETWORK_ERROR, vm.state.value.error)
        vm.verify("123456")
        assertNull(vm.state.value.error)
        assertEquals(1, env.fake.requestsTo("POST", "$challenge/c1/verify").size)
        assertEquals(2, env.fake.requestsTo("POST", "/me/admission-checks").size)
        assertEquals(1, env.gateway.calls.count { it.startsWith("import:") })
    }

    @Test fun `change number goes back to the number step and clears the countdown`() = runTest {
        env.fake.on("POST", challenge, issued(90_000))
        val vm = vm(backgroundScope)
        vm.send("0500009999")
        vm.changeNumber()
        val s = vm.state.value
        assertEquals(PhoneStep.Enter, s.step)
        assertNull(s.challengeId)
        assertEquals(0, s.countdownSeconds)
        assertNotEquals("", s.phone)
    }
}
