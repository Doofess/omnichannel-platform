package dev.omni.pilot.onboarding

import dev.omni.pilot.api.model.SessionTokens
import dev.omni.pilot.auth.IdempotentCall
import dev.omni.pilot.auth.SessionStatus
import dev.omni.pilot.gate.GateRoute
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.TestEnv
import dev.omni.pilot.testing.meJson
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class SignInFinisherTest {
    private val env = TestEnv(SessionStatus.NotAuthenticated)
    private val session = SessionTokens(access_token = "A", refresh_token = "R", expires_in = 3600)
    private val admitted = Answer.ok("""{"state":"admitted","member":{"id":"m1","branch_id":"b1","active":true},"branch_whatsapp_url":null}""")

    @After fun tearDown() {
        env.close()
    }

    private fun finisher() =
        SignInFinisher(env.auth, AdmissionChecker(env.fake.api, IdempotentCall(), "b1") { env.gate.refreshMe() }, env.gate, env.scope)

    @Test fun `the gate routes once, to Home, with no Pending in between`() = runBlocking {
        // Before the admission check the account has no branch entry (Pending); after it the member is admitted.
        env.fake.on("GET", "/me") {
            Answer.ok(if (env.fake.requestsTo("POST", "/me/admission-checks").isEmpty()) meJson(admission = null) else meJson())
        }
        env.fake.on("POST", "/me/admission-checks", admitted)
        val routes = CopyOnWriteArrayList<GateRoute>()
        env.scope.launch { env.gate.state.collect { routes += it.route } }
        finisher().finish(session)
        withTimeout(10_000) { env.gate.state.first { it.route == GateRoute.Home } }
        assertEquals(listOf("import:A:R"), env.gateway.calls)
        assertFalse(routes.contains(GateRoute.Pending))
        assertEquals(GateRoute.PhoneSignIn, routes.first())
        assertEquals(GateRoute.Home, routes.last())
    }

    @Test fun `a failed admission check is ignored and the gate still routes`() = runBlocking {
        env.fake.on("GET", "/me", Answer.ok(meJson(admission = null)))
        env.fake.on("POST", "/me/admission-checks", Answer.NetworkFailure)
        finisher().finish(session)
        val s = withTimeout(10_000) { env.gate.state.first { it.route == GateRoute.Pending } }
        assertTrue(s.me != null)
        assertEquals(1, env.fake.requestsTo("POST", "/me/admission-checks").size)
    }
}

@RunWith(RobolectricTestRunner::class)
class SignInFinisherBranchTest {
    private val env = TestEnv(SessionStatus.NotAuthenticated)
    private val session = SessionTokens(access_token = "A", refresh_token = "R", expires_in = 3600)

    @After fun tearDown() {
        env.close()
    }

    private fun finisher() =
        SignInFinisher(env.auth, AdmissionChecker(env.fake.api, IdempotentCall(), "b1") { env.gate.refreshMe() }, env.gate, env.scope)

    private fun twoBranches() {
        env.fake.on("GET", "/me", Answer.ok(dev.omni.pilot.testing.meJsonBranches(dev.omni.pilot.testing.branchJson("b1"), dev.omni.pilot.testing.branchJson("b2"))))
        env.fake.on("POST", "/me/admission-checks", Answer.ok("""{"state":"admitted","member":{"id":"m1","branch_id":"b1","active":true},"branch_whatsapp_url":null}"""))
    }

    @Test fun `finish marks a fresh sign-in with its target before routing`() = runBlocking {
        twoBranches()
        // The last-used branch would be entered on a cold start; a fresh sign-in with a target goes to the target.
        env.memory.preload("a1", "b1")
        val routes = CopyOnWriteArrayList<GateRoute>()
        env.scope.launch { env.gate.state.collect { routes += it.route } }
        finisher().finish(session, target = "b2")
        val s = withTimeout(10_000) { env.gate.state.first { it.route == GateRoute.Home } }
        assertEquals("b2", s.branchId)
        assertFalse(routes.contains(GateRoute.Pending))
        assertFalse(routes.contains(GateRoute.Chooser))
    }

    @Test fun `finish without a target asks even when a last branch is stored`() = runBlocking {
        twoBranches()
        env.memory.preload("a1", "b1")
        finisher().finish(session)
        val s = withTimeout(10_000) { env.gate.state.first { it.route == GateRoute.Chooser } }
        assertEquals(null, s.branchId)
    }
}
