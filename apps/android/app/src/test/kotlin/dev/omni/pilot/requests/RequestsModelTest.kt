package dev.omni.pilot.requests

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.requests.RequestFixtures.BASE
import dev.omni.pilot.requests.RequestFixtures.json
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

// The list of requests is the Activity model's now (ActivityModelTest); this holds the request opened by its id.
class RequestsModelTest {
    private val fake = FakeApi()
    private val managerMe = RequestFixtures.me(
        ActingRole.manager, "s1",
        "requests.decide_free_workout", "requests.decide_no_charge", "credits.grant_free_workout", "credits.cancel_no_charge",
    )

    @Test fun `a request opened by id reads it, shows a decided one and treats NOT_FOUND as gone`() = runBlocking {
        fake.on("GET", "$BASE/r1", Answer.ok(json(state = "approved", decidedBy = "Maya", note = "ok", decidedAt = "2026-11-02T00:00:00Z")))
        val acting = ActingContext(fake.api, "b1", ActingRole.manager, managerMe)
        val d = RequestDetailModel(fake.api, acting, "r1")
        assertEquals(RequestDetailState.Loading, d.state.value)
        d.load()
        val loaded = d.state.value as RequestDetailState.Loaded
        assertEquals("approved", loaded.request.state.value)
        assertEquals("manager", fake.requestsTo("GET", "$BASE/r1").single().headers["x-acting-role"])

        val missing = RequestDetailModel(fake.api, acting, "r9")
        missing.load()
        assertEquals(RequestDetailState.Gone, missing.state.value)

        fake.on("GET", "$BASE/r2", Answer.NetworkFailure)
        val failed = RequestDetailModel(fake.api, acting, "r2")
        failed.load()
        assertEquals(RequestDetailState.Failed("common.networkError"), failed.state.value)
        assertFalse(failed.state.value is RequestDetailState.Loaded)
    }
}
