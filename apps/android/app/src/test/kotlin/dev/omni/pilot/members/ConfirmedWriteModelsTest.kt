package dev.omni.pilot.members

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.OmniJson
import dev.omni.pilot.api.model.Package
import dev.omni.pilot.api.model.Provider
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.awaitUntil
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestCoroutineScheduler
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The seven windows share [dev.omni.pilot.ui.ConfirmedWrite] (issue #42): the press marks the window busy before any
 * coroutine has started, so a second press in the same frame finds it busy. The scope here only runs when the test advances
 * it, which is the gap the app scope on `Dispatchers.Default` had.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class ConfirmedWriteModelsTest {
    private val fake = FakeApi()
    private val scheduler = TestCoroutineScheduler()
    private val scope = CoroutineScope(StandardTestDispatcher(scheduler))
    private fun acting(role: ActingRole = ActingRole.manager) = ActingContext(fake.api, "b1", role, MemberFixtures.me)

    private fun provider(id: String) = OmniJson.json.decodeFromString(
        Provider.serializer(),
        """{"id":"$id","display_name":"T$id","provider_profiles":[{"id":"pp$id","branch_id":"b1","kind":"trainer","enabled":true}]}""",
    )

    /** After [press] ran twice nothing had been sent; once the scope runs, exactly one request goes to [path]. */
    private suspend fun check(path: String, busy: () -> Boolean, press: () -> Unit) {
        press()
        assertTrue("busy right after the first press", busy())
        press()
        assertTrue(fake.requests.none { it.method == "POST" })
        scheduler.advanceUntilIdle()
        // The write ends when the window is no longer busy; by then the one request is the only one there was.
        awaitUntil {
            scheduler.advanceUntilIdle()
            fake.requestsTo("POST", path).isNotEmpty() && !busy()
        }
        assertEquals(1, fake.requestsTo("POST", path).size)
    }

    @Test fun `the add package window is busy before its coroutine starts`() = runBlocking {
        val path = "/branches/b1/members/m1/packages"
        fake.on("POST", path, Answer.ok("""{"package":${MemberPageFixtures.packageJson()},"member":${MemberPageFixtures.json()}}"""))
        val m = AddPackageModel(fake.api, acting(), scope, { MemberPageFixtures.member() }, "counselling", emptyList(), { true })
        m.setCount("5")
        check(path, { m.state.value.busy }) { m.submit() }
    }

    @Test fun `the extend window is busy before its coroutine starts`() = runBlocking {
        val path = "/branches/b1/members/m1/packages/p1/extend-expiry"
        fake.on("POST", path, Answer.ok(MemberPageFixtures.packageJson(expires = "2027-01-15", version = 5)))
        val pkg = OmniJson.json.decodeFromString(Package.serializer(), MemberPageFixtures.packageJson())
        val m = ExtendExpiryModel(fake.api, acting(), scope, "m1", { pkg }, { true })
        m.setReason("late")
        check(path, { m.state.value.busy }) { m.submit() }
    }

    @Test fun `the reassign window is busy before its coroutine starts`() = runBlocking {
        val path = "/branches/b1/members/m1/trainer-assignments"
        fake.on(
            "POST", path,
            Answer.ok(
                """{"assignment":{"id":"a1","member_id":"m1","trainer_staff_id":"s2","trainer_display_name":"Ron","valid_from":"2026-10-30","valid_until":null,"reason":"x"},"member":${MemberPageFixtures.json(trainer = "s2")}}""",
            ),
        )
        val m = ReassignModel(fake.api, acting(), scope, { MemberPageFixtures.member() }, listOf(provider("s2")), { true })
        m.pick("s2")
        m.setReason("moved")
        check(path, { m.state.value.busy }) { m.submit() }
    }

    @Test fun `the request window is busy before its coroutine starts`() = runBlocking {
        val path = "/branches/b1/couple-requests/r1/withdraw"
        fake.on(
            "POST", path,
            Answer.ok(
                """{"id":"r1","state":"withdrawn","member_a":{"member_id":"m1","display_name":"Dana","answer":null,"via":null},"member_b":{"member_id":"m2","display_name":"Lior","answer":null,"via":null},"requested_by_staff_id":"s9","requested_at":"2026-11-01T08:00:00.000Z","expires_at":"2026-11-08T08:00:00.000Z","couple_id":null,"version":3}""",
            ),
        )
        val member = MemberPageFixtures.member(request = MemberPageFixtures.requestJson(version = 2))
        val m = RequestAnswerModel(fake.api, acting(ActingRole.consultant), scope, { member }, RequestAction.Withdraw, { true })
        check(path, { m.state.value.busy }) { m.submit() }
    }

    @Test fun `the unlink window is busy before its coroutine starts`() = runBlocking {
        val couple = """{"id":"c1","member_a":{"member_id":"m1","display_name":"Dana"},"member_b":{"member_id":"m2","display_name":"Lior"},"linked_at":"2026-10-01T08:00:00.000Z","unlinked_at":null,"version":4}"""
        fake.on("GET", "/branches/b1/couples/c1", Answer.ok(couple))
        fake.on(
            "POST", "/branches/b1/couples/c1/unlink",
            Answer.ok("""{"couple":$couple,"members":[${MemberPageFixtures.json()},${MemberPageFixtures.json(id = "m2", name = "Lior")}]}"""),
        )
        val m = UnlinkModel(fake.api, acting(), scope, { MemberPageFixtures.member(partner = "m2" to "Lior") })
        m.load()
        m.setReason("moved away")
        check("/branches/b1/couples/c1/unlink", { m.state.value.busy }) { m.submit() }
    }

    @Test fun `the stop window is busy before its coroutine starts`() = runBlocking {
        val path = "${StandingFixtures.SERIES}/sr1/stop"
        fake.on("POST", path, StandingFixtures.written(StandingFixtures.seriesJson(state = "stopped")))
        val series = StandingFixtures.series()
        val m = StopSeriesModel(fake.api, acting(ActingRole.trainer), scope, "p-s1", { series })
        check(path, { m.state.value.busy }) { m.submit() }
    }

    @Test fun `the series form is busy before its coroutine starts`() = runBlocking {
        fake.on("GET", "/branches/b1/members/m1", Answer.ok(MemberPageFixtures.json()))
        StandingFixtures.program(fake)
        fake.on("POST", StandingFixtures.SERIES, StandingFixtures.written())
        val v = SeriesFormViewModel(fake.api, acting(ActingRole.trainer), scope, "m1", null)
        v.load()
        v.setWeekday(0, 0)
        v.setTime(0, "19:00")
        check(StandingFixtures.SERIES, { v.state.value.busy }) { v.submit() }
    }

    // The next two are the "version on retry" and "stale version after a conflict" items of #42, on one window.

    @Test fun `a retry after a dropped connection sends the old version with the old key`() = runBlocking {
        val path = "/branches/b1/members/m1/packages"
        fake.on("POST", path, Answer.NetworkFailure, Answer.ok("""{"package":${MemberPageFixtures.packageJson()},"member":${MemberPageFixtures.json()}}"""))
        var version = 1
        val m = AddPackageModel(fake.api, acting(), CoroutineScope(kotlinx.coroutines.Dispatchers.Unconfined), { MemberPageFixtures.member(version = version) }, "counselling", emptyList(), { true })
        m.setCount("5")
        assertFalse(m.confirm())
        version = 2
        assertTrue(m.confirm())
        val sent = fake.requestsTo("POST", path)
        assertEquals("1", Json.parseToJsonElement(sent[1].body).jsonObject["expected_member_version"]!!.jsonPrimitive.content)
        assertEquals(sent[0].headers["idempotency-key"], sent[1].headers["idempotency-key"])
    }

    @Test fun `after a conflict whose reload failed the next press sends nothing`() = runBlocking {
        val path = "/branches/b1/members/m1/packages"
        fake.on("POST", path, Answer.problem(409, "VERSION_CONFLICT"), Answer.ok("""{"package":${MemberPageFixtures.packageJson()},"member":${MemberPageFixtures.json()}}"""))
        val reload: suspend () -> Boolean = { false }
        val m = AddPackageModel(
            fake.api, acting(), CoroutineScope(kotlinx.coroutines.Dispatchers.Unconfined), { MemberPageFixtures.member() }, "counselling", emptyList(), reload,
        )
        m.setCount("5")
        assertFalse(m.confirm())
        assertFalse(m.confirm())
        assertEquals(1, fake.requestsTo("POST", path).size)
    }
}
