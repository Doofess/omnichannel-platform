package dev.omni.pilot.gate

import dev.omni.pilot.auth.SessionStatus
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.TestEnv
import dev.omni.pilot.testing.meJson
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class GateViewModelTest {
    private var env: TestEnv? = null

    @After fun tearDown() {
        env?.close()
    }

    private fun env(initial: SessionStatus): TestEnv = TestEnv(initial).also { env = it }

    private fun GateViewModel.awaitSettled(): GateState = runBlocking { withTimeout(5_000) { state.first { !it.loading } } }

    @Test fun `no session gives the sign-in route without reading me`() {
        val e = env(SessionStatus.NotAuthenticated)
        val s = e.gate.awaitSettled()
        assertEquals(GateRoute.SignIn, s.route)
        assertNull(s.me)
        assertTrue(e.fake.requests.isEmpty())
    }

    @Test fun `a stored session still loading is loading, not sign-in`() {
        val e = env(SessionStatus.Initializing)
        val s = e.gate.state.value
        assertTrue(s.loading)
    }

    @Test fun `a session reads me and routes home for an admitted member`() {
        val e = env(SessionStatus.Authenticated("u1"))
        e.fake.on("GET", "/me", Answer.ok(meJson(admission = "admitted")))
        val s = e.gate.awaitSettled()
        assertEquals(GateRoute.Home, s.route)
        assertNotNull(s.me)
        assertEquals("a1", s.me!!.account_id)
    }

    @Test fun `a failed first read is Retry and a later read recovers`() {
        val e = env(SessionStatus.Authenticated("u1"))
        e.fake.on("GET", "/me", Answer.NetworkFailure, Answer.ok(meJson(admission = "admitted")))
        val first = e.gate.awaitSettled()
        assertEquals(GateRoute.Retry, first.route)
        assertNull(first.me)
        runBlocking { e.gate.refreshMe() }
        assertEquals(GateRoute.Home, e.gate.state.value.route)
    }

    @Test fun `a failed refresh keeps the route and the account that were shown`() {
        val e = env(SessionStatus.Authenticated("u1"))
        e.fake.on("GET", "/me", Answer.ok(meJson(admission = "admitted")), Answer.NetworkFailure)
        assertEquals(GateRoute.Home, e.gate.awaitSettled().route)
        runBlocking { e.gate.refreshMe() }
        val s = e.gate.state.value
        assertEquals(GateRoute.Home, s.route)
        assertNotNull(s.me)
        assertFalse(s.loading)
    }

    @Test fun `a refresh that finds the phone required moves the route`() {
        val e = env(SessionStatus.Authenticated("u1"))
        e.fake.on("GET", "/me", Answer.ok(meJson(admission = "admitted")), Answer.ok(meJson(phoneRequired = true)))
        assertEquals(GateRoute.Home, e.gate.awaitSettled().route)
        runBlocking { e.gate.refreshMe() }
        assertEquals(GateRoute.Phone, e.gate.state.value.route)
    }

    @Test fun `signing out clears me and returns to sign-in`() {
        val e = env(SessionStatus.Authenticated("u1"))
        e.fake.on("GET", "/me", Answer.ok(meJson(admission = "admitted")))
        assertEquals(GateRoute.Home, e.gate.awaitSettled().route)
        e.gateway.status.value = SessionStatus.NotAuthenticated
        val s = runBlocking { withTimeout(5_000) { e.gate.state.first { it.route == GateRoute.SignIn } } }
        assertNull(s.me)
        assertFalse(s.loading)
    }

    @Test fun `going to the background keeps the screen that was shown`() {
        val e = env(SessionStatus.Authenticated("u1"))
        e.fake.on("GET", "/me", Answer.ok(meJson(admission = "admitted")))
        val shown = e.gate.awaitSettled()
        assertEquals(GateRoute.Home, shown.route)
        // supabase-kt reports Initializing on every stop of the app (a trip to the dialler, WhatsApp, a browser).
        e.gateway.status.value = SessionStatus.Initializing
        val away = e.gate.state.value
        assertFalse(away.loading)
        assertEquals(GateRoute.Home, away.route)
        assertEquals(shown.me, away.me)
        // And back: the session returns, the screen stays and the account is read again.
        e.gateway.status.value = SessionStatus.Authenticated("u1")
        runBlocking { withTimeout(5_000) { while (e.fake.requestsTo("GET", "/me").size < 2) delay(10) } }
        val back = e.gate.awaitSettled()
        assertEquals(GateRoute.Home, back.route)
        assertFalse(back.loading)
    }
}
