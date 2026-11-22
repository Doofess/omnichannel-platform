package dev.omni.pilot.gate

import dev.omni.pilot.auth.SessionStatus
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.TestEnv
import dev.omni.pilot.testing.meJson
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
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
        assertEquals(GateRoute.PhoneSignIn, s.route)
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

    @Test fun `routing_waits_for_hold_routing`() {
        val e = env(SessionStatus.NotAuthenticated)
        // The account has no branch entry (Pending) until the block has run its admission step.
        var admitted = false
        e.fake.on("GET", "/me") { Answer.ok(if (admitted) meJson() else meJson(admission = null)) }
        assertEquals(GateRoute.PhoneSignIn, e.gate.awaitSettled().route)
        val routes = java.util.concurrent.CopyOnWriteArrayList<GateRoute>()
        e.scope.launch { e.gate.state.collect { routes += it.route } }
        var routeInside: GateRoute? = null
        var readsInside = -1
        runBlocking {
            e.gate.holdRouting {
                // The session arrives, as when a sign-in imports it: the gate must not read me or move yet.
                e.gateway.status.value = SessionStatus.Authenticated("u1")
                delay(300)
                routeInside = e.gate.state.value.route
                readsInside = e.fake.requestsTo("GET", "/me").size
                admitted = true
            }
        }
        assertEquals(GateRoute.PhoneSignIn, routeInside)
        assertEquals(0, readsInside)
        val s = runBlocking { withTimeout(5_000) { e.gate.state.first { it.route == GateRoute.Home } } }
        assertNotNull(s.me)
        // The route changed once: a repeat of the same route (the gate's loading flag) is not a change.
        assertEquals(listOf(GateRoute.PhoneSignIn, GateRoute.Home), routes.toList().fold(emptyList<GateRoute>()) { acc, r -> if (acc.lastOrNull() == r) acc else acc + r })
    }

    @Test fun `one_me_read_when_a_session_arrives_inside_hold_routing`() {
        val e = env(SessionStatus.NotAuthenticated)
        e.fake.on("GET", "/me") { Answer.ok(meJson()) }
        assertEquals(GateRoute.PhoneSignIn, e.gate.awaitSettled().route)
        runBlocking {
            e.gate.holdRouting {
                // The arriving session asks for a read, and so does the block's end: one read after the block answers both.
                e.gateway.status.value = SessionStatus.Authenticated("u1")
                delay(300)
            }
        }
        runBlocking { withTimeout(5_000) { e.gate.state.first { it.route == GateRoute.Home } } }
        runBlocking { delay(500) }
        assertEquals(1, e.fake.requestsTo("GET", "/me").size)
    }

    @Test fun `a_refresh_after_a_finished_read_reads_again`() {
        val e = env(SessionStatus.Authenticated("u1"))
        e.fake.on("GET", "/me") { Answer.ok(meJson()) }
        assertEquals(GateRoute.Home, e.gate.awaitSettled().route)
        runBlocking { withTimeout(5_000) { while (e.fake.requestsTo("GET", "/me").isEmpty()) delay(10) } }
        val before = e.fake.requestsTo("GET", "/me").size
        runBlocking { e.gate.refreshMe() }
        assertEquals(before + 1, e.fake.requestsTo("GET", "/me").size)
    }

    @Test fun `signing out clears me and returns to sign-in`() {
        val e = env(SessionStatus.Authenticated("u1"))
        e.fake.on("GET", "/me", Answer.ok(meJson(admission = "admitted")))
        assertEquals(GateRoute.Home, e.gate.awaitSettled().route)
        e.gateway.status.value = SessionStatus.NotAuthenticated
        val s = runBlocking { withTimeout(5_000) { e.gate.state.first { it.route == GateRoute.PhoneSignIn } } }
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

    @Test fun `a branch entry with access off and no member part ends the session with the access-off reason`() {
        val e = env(SessionStatus.Authenticated("u1"))
        e.fake.on("GET", "/me", Answer.ok(meJson(staffAccessOff = true)))
        val s = e.gate.awaitSettled()
        assertEquals(GateRoute.PhoneSignIn, s.route)
        runBlocking { withTimeout(5_000) { e.auth.sessionEnded.first { it } } }
        assertEquals(dev.omni.pilot.auth.SessionEndReason.AccessOff, e.auth.endReason.value)
        assertEquals(SessionStatus.NotAuthenticated, e.gateway.status.value)
    }

    @Test fun `a branch entry with access off and a member part keeps the session`() {
        val e = env(SessionStatus.Authenticated("u1"))
        e.fake.on("GET", "/me", Answer.ok(meJson(staffAccessOff = true, memberId = "m1")))
        val s = e.gate.awaitSettled()
        assertEquals(GateRoute.Home, s.route)
        assertFalse(e.auth.sessionEnded.value)
    }
}
