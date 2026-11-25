package dev.omni.pilot.gate

import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.auth.SessionStatus
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.TestEnv
import dev.omni.pilot.testing.branchJson
import dev.omni.pilot.testing.meJson
import dev.omni.pilot.testing.meJsonBranches
import kotlinx.coroutines.async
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
    @Test fun `me with signed_out for the app's branch does the same`() {
        val e = env(SessionStatus.Authenticated("u1"))
        e.fake.on("GET", "/me", Answer.ok(meJson(admission = "admitted", signedOut = true)))
        e.fake.on("POST", "/auth/signout", Answer.ok("""{"signed_out":true}"""))
        val s = e.gate.awaitSettled()
        assertEquals(GateRoute.PhoneSignIn, s.route)
        assertEquals(SessionStatus.NotAuthenticated, e.gateway.status.value)
        // The person's own sign-out: the card-keeping flag stays down, the sign-in screen's own notice goes up.
        assertFalse(e.auth.sessionEnded.value)
        assertTrue(e.auth.branchSignedOut.value)
        assertEquals(listOf("signOutLocal"), e.gateway.calls)
        // Like the person's own sign-out, the server is told (its session and this installation's push token close).
        assertEquals(1, e.fake.requestsTo("POST", "/auth/signout").size)
    }

    @Test fun `me with signed_out for another branch, or false for this one, keeps the session`() {
        val e = env(SessionStatus.Authenticated("u1"))
        // Another branch signed out while this one is usable: the session stays and this branch opens.
        e.fake.on("GET", "/me", Answer.ok(meJsonBranches(branchJson("b1"), branchJson("b2", signedOut = true))))
        assertEquals(GateRoute.Home, e.gate.awaitSettled().route)
        assertFalse(e.auth.branchSignedOut.value)
        e.fake.on("GET", "/me", Answer.ok(meJson(admission = "admitted", signedOut = false)))
        runBlocking { e.gate.refreshMe() }
        assertEquals(GateRoute.Home, e.gate.state.value.route)
        assertFalse(e.auth.branchSignedOut.value)
        assertEquals(SessionStatus.Authenticated("u1"), e.gateway.status.value)
    }

    @Test fun `access off wins over signed_out when both are on the branch entry`() {
        val e = env(SessionStatus.Authenticated("u1"))
        e.fake.on("GET", "/me", Answer.ok(meJson(staffAccessOff = true, signedOut = true)))
        e.gate.awaitSettled()
        runBlocking { withTimeout(5_000) { e.auth.sessionEnded.first { it } } }
        assertEquals(dev.omni.pilot.auth.SessionEndReason.AccessOff, e.auth.endReason.value)
        assertFalse(e.auth.branchSignedOut.value)
    }

    @Test fun `a me read from before a new sign-in cannot sign the fresh session out again`() {
        val e = env(SessionStatus.Authenticated("u1"))
        e.fake.on(
            "GET", "/me",
            Answer.ok(meJson(admission = "admitted")),
            Answer.ok(meJson(admission = "admitted", signedOut = true)),
            Answer.ok(meJson(admission = "admitted", signedOut = false)),
        )
        assertEquals(GateRoute.Home, e.gate.awaitSettled().route)
        // A read that was asked for outside the session watcher is in flight, and its answer says "signed out".
        val hold = e.fake.hold("GET", "/me", once = true)
        e.scope.launch { e.gate.refreshMe() }
        runBlocking { withTimeout(5_000) { while (!hold.isReached) delay(10) } }
        // Meanwhile the session ended (a request answered BRANCH_SIGNED_OUT) and the person signed in again with a new code.
        e.fake.on("POST", "/auth/signout", Answer.ok("""{"signed_out":true}"""))
        e.auth.onProblem(dev.omni.pilot.api.ApiProblem(403, "BRANCH_SIGNED_OUT", sessionStamp = e.auth.sessionStamp))
        runBlocking { withTimeout(5_000) { e.gateway.status.first { it == SessionStatus.NotAuthenticated } } }
        // The gate's own watcher must have seen the ended session (it shows the sign-in screen the person signs in from). The new
        // session below has the same user id, so a watcher that had not looked yet would see no change at all and never read `/me` for it.
        runBlocking { withTimeout(5_000) { e.gate.state.first { it.route == GateRoute.PhoneSignIn } } }
        e.auth.consumeSessionEnded()
        runBlocking { e.auth.adoptVerified(dev.omni.pilot.api.model.SessionTokens(access_token = "acc", refresh_token = "ref", expires_in = 3600)) }
        hold.release()
        // The stale answer is dropped; the fresh session's own read (signed_out false) decides.
        runBlocking { withTimeout(5_000) { e.gate.state.first { it.route == GateRoute.Home && !it.loading } } }
        runBlocking { withTimeout(5_000) { while (e.fake.requestsTo("GET", "/me").size < 3) delay(10) } }
        assertEquals(SessionStatus.Authenticated("u1"), e.gateway.status.value)
        assertFalse(e.auth.branchSignedOut.value)
        assertEquals(1, e.gateway.calls.count { it == "signOutLocal" })
    }

    // ---- Task 7: the branch decision ----

    private fun twoUsable() = Answer.ok(meJsonBranches(branchJson("b1"), branchJson("b2")))

    private fun GateViewModel.awaitHome(branch: String): GateState =
        runBlocking { withTimeout(5_000) { state.first { it.route == GateRoute.Home && it.branchId == branch && !it.loading } } }

    private fun TestEnv.waitForMeReads(n: Int) =
        runBlocking { withTimeout(5_000) { while (fake.requestsTo("GET", "/me").size < n) delay(10) } }

    @Test fun `choose writes the last branch and routes Home there`() {
        val e = env(SessionStatus.Authenticated("u1"))
        e.fake.on("GET", "/me", twoUsable())
        // A cold start with two usable branches and no last-used one asks.
        val first = e.gate.awaitSettled()
        assertEquals(GateRoute.Chooser, first.route)
        assertNull(first.branchId)
        assertNotNull(first.me)
        runBlocking { e.gate.choose("b2") }
        val s = e.gate.state.value
        assertEquals(GateRoute.Home, s.route)
        assertEquals("b2", s.branchId)
        assertEquals(listOf("a1:b2"), e.memory.writes)
    }

    @Test fun `choose for a branch that is not usable in the last me reads again`() {
        val e = env(SessionStatus.Authenticated("u1"))
        e.fake.on("GET", "/me", Answer.ok(meJsonBranches(branchJson("b1"), branchJson("b2"), branchJson("b3", signedOut = true))))
        assertEquals(GateRoute.Chooser, e.gate.awaitSettled().route)
        // The person signed in to b3 elsewhere, so the next read shows it usable.
        e.fake.on("GET", "/me", Answer.ok(meJsonBranches(branchJson("b1"), branchJson("b2"), branchJson("b3"))))
        runBlocking { e.gate.choose("b3") }
        val s = e.gate.state.value
        assertEquals(GateRoute.Home, s.route)
        assertEquals("b3", s.branchId)
        assertEquals(2, e.fake.requestsTo("GET", "/me").size)
    }

    @Test fun `choosing a branch that is not usable does not store it as the last branch`() {
        val e = env(SessionStatus.Authenticated("u1"))
        e.fake.on("GET", "/me", Answer.ok(meJsonBranches(branchJson("b1"), branchJson("b2"), branchJson("b3", signedOut = true))))
        assertEquals(GateRoute.Chooser, e.gate.awaitSettled().route)
        runBlocking { e.gate.choose("b3") }
        // b3 is still signed out in the re-read: nothing stored, the chooser stays.
        assertEquals(GateRoute.Chooser, e.gate.state.value.route)
        assertEquals(emptyList<String>(), e.memory.writes)
        assertNull(runBlocking { e.memory.lastBranch("a1") })
        // Usable in the re-read: it opens, and is stored then.
        e.fake.on("GET", "/me", Answer.ok(meJsonBranches(branchJson("b1"), branchJson("b2"), branchJson("b3"))))
        runBlocking { e.gate.choose("b3") }
        assertEquals("b3", e.gate.state.value.branchId)
        assertEquals(listOf("a1:b3"), e.memory.writes)
    }

    @Test fun `Home writes the last branch when it differs from the stored one`() {
        val e = env(SessionStatus.Authenticated("u1"))
        e.fake.on("GET", "/me", Answer.ok(meJsonBranches(branchJson("b1"))))
        e.gate.awaitHome("b1")
        assertEquals(listOf("a1:b1"), e.memory.writes)
        runBlocking { e.gate.refreshMe() }
        assertEquals(listOf("a1:b1"), e.memory.writes)
    }

    @Test fun `a cold start with a usable last branch enters it and a fresh sign-in asks`() {
        val e = env(SessionStatus.Authenticated("u1"))
        e.memory.preload("a1", "b2")
        e.fake.on("GET", "/me", twoUsable())
        assertEquals("b2", e.gate.awaitHome("b2").branchId)
        e.gate.freshSignIn()
        runBlocking { e.gate.refreshMe() }
        assertEquals(GateRoute.Chooser, e.gate.state.value.route)
        // A refresh while the chooser is up keeps it, whatever the last-used branch says.
        runBlocking { e.gate.refreshMe() }
        assertEquals(GateRoute.Chooser, e.gate.state.value.route)
    }

    @Test fun `a late BRANCH_SIGNED_OUT of the branch left before does not leave the current branch`() {
        val e = env(SessionStatus.Authenticated("u1"))
        e.memory.preload("a1", "b1")
        e.fake.on("GET", "/me", twoUsable())
        e.gate.awaitHome("b1")
        runBlocking { e.gate.choose("b2") }
        assertEquals("b2", e.gate.state.value.branchId)
        // A request for b1 was in flight during the switch; the manager had signed the person out of b1.
        e.fake.on("GET", "/me", Answer.ok(meJsonBranches(branchJson("b1", signedOut = true), branchJson("b2"))))
        e.fake.on("POST", "/auth/signout", Answer.ok("""{"signed_out":true}"""))
        val reads = e.fake.requestsTo("GET", "/me").size
        e.auth.onProblem(ApiProblem(403, "BRANCH_SIGNED_OUT", sessionStamp = e.auth.sessionStamp))
        e.waitForMeReads(reads + 1)
        runBlocking { delay(300) }
        val s = e.gate.state.value
        assertEquals(GateRoute.Home, s.route)
        assertEquals("b2", s.branchId)
        assertEquals(SessionStatus.Authenticated("u1"), e.gateway.status.value)
        assertEquals(0, e.fake.requestsTo("POST", "/auth/signout").size)
        assertFalse(e.auth.branchSignedOut.value)
        assertFalse(e.auth.sessionEnded.value)
    }

    @Test fun `MEMBER_NOW_STAFF at the branch in use shows the fresh account and keeps the branch`() {
        val e = env(SessionStatus.Authenticated("u1"))
        e.memory.preload("a1", "b1")
        e.fake.on("GET", "/me", twoUsable())
        e.gate.awaitHome("b1")
        assertEquals(0, e.gate.state.value.me!!.branches.first { it.branch_id == "b1" }.staff_roles.size)
        // A manager added a staff grant at b1: the member calls are refused, and the fresh account lists it.
        e.fake.on("GET", "/me", Answer.ok(meJsonBranches(branchJson("b1", staff = listOf("trainer")), branchJson("b2"))))
        assertTrue(runBlocking { e.gate.branchEnded("MEMBER_NOW_STAFF", e.auth.sessionStamp) })
        val s = e.gate.state.value
        assertEquals(GateRoute.Home, s.route)
        assertEquals("b1", s.branchId)
        assertEquals(1, s.me!!.branches.first { it.branch_id == "b1" }.staff_roles.size)
        assertEquals(SessionStatus.Authenticated("u1"), e.gateway.status.value)
    }

    @Test fun `access off at the branch in use for a person who is also a client there shows the fresh account`() {
        val e = env(SessionStatus.Authenticated("u1"))
        e.memory.preload("a1", "b1")
        e.fake.on("GET", "/me", Answer.ok(meJsonBranches(branchJson("b1", staff = listOf("trainer"), memberId = "m1"), branchJson("b2"))))
        e.gate.awaitHome("b1")
        e.fake.on("GET", "/me", Answer.ok(meJsonBranches(branchJson("b1", accessOff = true, memberId = "m1"), branchJson("b2"))))
        assertTrue(runBlocking { e.gate.branchEnded("STAFF_ACCESS_OFF", e.auth.sessionStamp) })
        val s = e.gate.state.value
        assertEquals(GateRoute.Home, s.route)
        assertEquals("b1", s.branchId)
        assertEquals(true, s.me!!.branches.first { it.branch_id == "b1" }.staff_access_off)
        assertEquals(SessionStatus.Authenticated("u1"), e.gateway.status.value)
    }

    @Test fun `a refusal answered during a chooser code sign-in still opens the target`() {
        val e = env(SessionStatus.Authenticated("u1"))
        e.fake.on("GET", "/me", Answer.ok(meJsonBranches(branchJson("b1"), branchJson("b2"), branchJson("b3", signedOut = true))))
        assertEquals(GateRoute.Chooser, e.gate.awaitSettled().route)
        // The chooser's Send code sign-in: it marks the target inside holdRouting, and a refusal handler queued meanwhile waits on the lock.
        e.fake.on("GET", "/me", Answer.ok(meJsonBranches(branchJson("b1"), branchJson("b2"), branchJson("b3"))))
        var refusal: kotlinx.coroutines.Deferred<Boolean>? = null
        runBlocking {
            e.gate.holdRouting {
                e.gate.freshSignIn("b3")
                refusal = e.scope.async { e.gate.branchEnded("BRANCH_SIGNED_OUT", e.auth.sessionStamp) }
                delay(200)
            }
        }
        assertTrue(runBlocking { withTimeout(5_000) { refusal!!.await() } })
        val s = e.gate.awaitHome("b3")
        assertEquals(GateRoute.Home, s.route)
        // fresh and target are used up: a later refresh with several usable branches stays where it is.
        e.fake.on("GET", "/me", Answer.ok(meJsonBranches(branchJson("b1"), branchJson("b2"), branchJson("b3"))))
        runBlocking { e.gate.refreshMe() }
        assertEquals(GateRoute.Home, e.gate.state.value.route)
        assertEquals("b3", e.gate.state.value.branchId)
    }

    @Test fun `a refusal with nothing usable left publishes nothing and returns false`() {
        val e = env(SessionStatus.Authenticated("u1"))
        e.memory.preload("a1", "b1")
        e.fake.on("GET", "/me", twoUsable())
        e.gate.awaitHome("b1")
        val before = e.gate.state.value
        e.fake.on("GET", "/me", Answer.ok(meJsonBranches(branchJson("b1", signedOut = true), branchJson("b2", admission = null, accessOff = true))))
        assertFalse(runBlocking { e.gate.branchEnded("BRANCH_SIGNED_OUT", e.auth.sessionStamp) })
        assertEquals(before, e.gate.state.value)
        assertEquals(SessionStatus.Authenticated("u1"), e.gateway.status.value)
        assertEquals(0, e.fake.requestsTo("POST", "/auth/signout").size)
    }

    @Test fun `current branch signed out with another usable - Chooser, session kept`() {
        val e = env(SessionStatus.Authenticated("u1"))
        e.memory.preload("a1", "b1")
        e.fake.on("GET", "/me", twoUsable())
        e.gate.awaitHome("b1")
        e.fake.on("GET", "/me", Answer.ok(meJsonBranches(branchJson("b1", signedOut = true), branchJson("b2"))))
        runBlocking { e.gate.refreshMe() }
        val s = e.gate.state.value
        assertEquals(GateRoute.Chooser, s.route)
        assertNull(s.branchId)
        assertEquals(SessionStatus.Authenticated("u1"), e.gateway.status.value)
        assertEquals(0, e.fake.requestsTo("POST", "/auth/signout").size)
        assertFalse(e.auth.branchSignedOut.value)
    }

    @Test fun `the chooser stays through a refresh when one usable branch is left`() {
        val e = env(SessionStatus.Authenticated("u1"))
        e.memory.preload("a1", "b1")
        e.fake.on("GET", "/me", twoUsable())
        e.gate.awaitHome("b1")
        // b1 ends while b2 is the only usable branch left: the chooser, as the person has not picked.
        e.fake.on("GET", "/me", Answer.ok(meJsonBranches(branchJson("b1", signedOut = true), branchJson("b2"))))
        runBlocking { e.gate.refreshMe() }
        assertEquals(GateRoute.Chooser, e.gate.state.value.route)
        // A later refresh (resume, token refresh) keeps the chooser, with the account it just read.
        e.fake.on("GET", "/me", Answer.ok(meJsonBranches(branchJson("b1", signedOut = true), branchJson("b2"), branchJson("b3", accessOff = true, admission = null))))
        runBlocking { e.gate.refreshMe() }
        val s = e.gate.state.value
        assertEquals(GateRoute.Chooser, s.route)
        assertNull(s.branchId)
        assertEquals(3, s.me?.branches?.size)
        assertEquals(SessionStatus.Authenticated("u1"), e.gateway.status.value)
        // The pick still opens the branch.
        runBlocking { e.gate.choose("b2") }
        assertEquals(GateRoute.Home, e.gate.state.value.route)
        assertEquals("b2", e.gate.state.value.branchId)
    }

    @Test fun `current branch signed out with nothing else - endForBranchSignedOut as before`() {
        val e = env(SessionStatus.Authenticated("u1"))
        e.fake.on("GET", "/me", Answer.ok(meJsonBranches(branchJson("b1"), branchJson("b2", admission = null))))
        e.gate.awaitHome("b1")
        e.fake.on("GET", "/me", Answer.ok(meJsonBranches(branchJson("b1", signedOut = true), branchJson("b2", admission = null))))
        e.fake.on("POST", "/auth/signout", Answer.ok("""{"signed_out":true}"""))
        runBlocking { e.gate.refreshMe() }
        assertEquals(SessionStatus.NotAuthenticated, e.gateway.status.value)
        assertTrue(e.auth.branchSignedOut.value)
        assertFalse(e.auth.sessionEnded.value)
        assertEquals(1, e.fake.requestsTo("POST", "/auth/signout").size)
    }

    @Test fun `single branch signed out at cold start ends as before`() {
        val e = env(SessionStatus.Authenticated("u1"))
        e.fake.on("GET", "/me", Answer.ok(meJsonBranches(branchJson("b1", signedOut = true))))
        e.fake.on("POST", "/auth/signout", Answer.ok("""{"signed_out":true}"""))
        assertEquals(GateRoute.PhoneSignIn, e.gate.awaitSettled().route)
        runBlocking { withTimeout(5_000) { e.auth.branchSignedOut.first { it } } }
        assertEquals(SessionStatus.NotAuthenticated, e.gateway.status.value)
        assertFalse(e.auth.sessionEnded.value)
    }

    @Test fun `access off with another usable - Chooser`() {
        val e = env(SessionStatus.Authenticated("u1"))
        e.memory.preload("a1", "b1")
        e.fake.on("GET", "/me", twoUsable())
        e.gate.awaitHome("b1")
        e.fake.on("GET", "/me", Answer.ok(meJsonBranches(branchJson("b1", admission = null, accessOff = true), branchJson("b2"))))
        runBlocking { e.gate.refreshMe() }
        val s = e.gate.state.value
        assertEquals(GateRoute.Chooser, s.route)
        assertNull(s.branchId)
        assertEquals(SessionStatus.Authenticated("u1"), e.gateway.status.value)
        assertFalse(e.auth.sessionEnded.value)
    }

    @Test fun `a branch-ended answer with another usable branch goes to the Chooser and keeps the session`() {
        val e = env(SessionStatus.Authenticated("u1"))
        e.memory.preload("a1", "b1")
        e.fake.on("GET", "/me", twoUsable())
        e.gate.awaitHome("b1")
        e.fake.on("GET", "/me", Answer.ok(meJsonBranches(branchJson("b1", signedOut = true), branchJson("b2"))))
        assertTrue(runBlocking { e.gate.branchEnded("BRANCH_SIGNED_OUT", e.auth.sessionStamp) })
        assertEquals(GateRoute.Chooser, e.gate.state.value.route)
        assertNull(e.gate.state.value.branchId)
        assertEquals(SessionStatus.Authenticated("u1"), e.gateway.status.value)
    }

    @Test fun `a branch-ended answer with nothing else usable is false and ends nothing itself`() {
        val e = env(SessionStatus.Authenticated("u1"))
        e.fake.on("GET", "/me", Answer.ok(meJsonBranches(branchJson("b1"))))
        e.gate.awaitHome("b1")
        e.fake.on("GET", "/me", Answer.ok(meJsonBranches(branchJson("b1", signedOut = true))))
        assertFalse(runBlocking { e.gate.branchEnded("BRANCH_SIGNED_OUT", e.auth.sessionStamp) })
        // The caller ends the session with the code's own reason; the gate did not.
        assertEquals(SessionStatus.Authenticated("u1"), e.gateway.status.value)
        assertEquals(0, e.fake.requestsTo("POST", "/auth/signout").size)
    }
}
