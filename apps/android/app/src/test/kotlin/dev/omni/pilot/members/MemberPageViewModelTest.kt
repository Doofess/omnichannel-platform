package dev.omni.pilot.members

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.AppointmentChanges
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.appointments.member.MemberFixtures.query
import dev.omni.pilot.appointments.member.awaitUntil
import dev.omni.pilot.appointments.staff.StaffFixtures
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MemberPageViewModelTest {
    private val fake = FakeApi()
    private val memberPath = "/branches/b1/members/m1"
    private val appointments = "/branches/b1/appointments"
    private val packages = "/branches/b1/members/m1/packages"

    private fun program(member: String = MemberPageFixtures.json()) {
        fake.on("GET", memberPath, Answer.ok(member))
        fake.on("GET", appointments, page(listOf(MemberFixtures.appointment("a1"))))
        fake.on("GET", packages, page(emptyList()))
        fake.on("GET", "/branches/b1/me/card", Answer.ok(StaffFixtures.cardOk))
    }

    private fun vm(role: ActingRole = ActingRole.manager) =
        MemberPageViewModel(fake.api, ActingContext(fake.api, "b1", role, MemberFixtures.meFor(role)), appScope(), "m1")

    @Test fun `reads the member and twenty upcoming`() = runBlocking {
        program()
        val v = vm()
        v.load()
        val q = query(fake.requestsTo("GET", appointments).single().query)
        assertEquals("m1", q["member_id"])
        assertEquals("upcoming", q["view"])
        assertEquals("20", q["limit"])
        val s = v.state.value
        assertEquals("m1", s.member?.id)
        assertEquals(listOf("a1"), s.upcoming?.map { it.id })
        assertNotNull(s.gates)
        assertTrue(s.gates!!.canBook)
        assertEquals(1, fake.requestsTo("GET", packages).size)
        assertNull(s.error)
    }

    @Test fun `null credits make no packages call`() = runBlocking {
        program(MemberPageFixtures.json(credit = null))
        val v = vm()
        v.load()
        assertTrue(fake.requestsTo("GET", packages).isEmpty())
        assertNull(v.state.value.packages)
        assertNotNull(v.state.value.member)
    }

    @Test fun `a trainer reads their own card for the gates`() = runBlocking {
        program()
        val v = vm(ActingRole.trainer)
        v.load()
        assertEquals("s1", v.state.value.ownStaffId)
        assertTrue(v.state.value.gates!!.canBook)
    }

    @Test fun `a second load without a change reads nothing`() = runBlocking {
        program()
        val v = vm()
        v.load()
        v.load()
        assertEquals(1, fake.requestsTo("GET", memberPath).size)
    }

    @Test fun `a member change for this member reloads`() = runBlocking {
        program()
        val v = vm()
        v.load()
        val job = launch(Dispatchers.Default) { v.watch() }
        try {
            awaitUntil { MemberChanges.subscribers.value > 0 }
            MemberChanges.changed("m1")
            awaitUntil { fake.requestsTo("GET", appointments).size == 2 }
        } finally {
            job.cancel()
        }
        assertEquals(2, fake.requestsTo("GET", memberPath).size)
    }

    @Test fun `a change for another member does not`() = runBlocking {
        program()
        val v = vm()
        v.load()
        val job = launch(Dispatchers.Default) { v.watch() }
        try {
            awaitUntil { MemberChanges.subscribers.value > 0 }
            // The collector takes events in order. The other member's event comes first and this member's after it: if the
            // filter let the first through, its reload would be the page's second read and this member's the third.
            MemberChanges.changed("m2")
            MemberChanges.changed("m1")
            awaitUntil { fake.requestsTo("GET", appointments).size == 2 && fake.requestsTo("GET", memberPath).size == 2 }
            // A second event for this member is a marker: its reload starts only after the first one has ended, so by the
            // time it is in, a reload from the other member's event could no longer be on its way.
            MemberChanges.changed("m1")
            awaitUntil { fake.requestsTo("GET", appointments).size >= 3 }
        } finally {
            job.cancel()
        }
        assertEquals("the first read and one reload for each event of this member", 3, fake.requestsTo("GET", memberPath).size)
    }

    @Test fun `returning from a booking reloads upcoming`() = runBlocking {
        program()
        val v = vm()
        v.load()
        assertEquals(1, fake.requestsTo("GET", appointments).size)
        // The page is not watching while the booking page is on top.
        AppointmentChanges.changed("a9")
        v.load()
        assertEquals(2, fake.requestsTo("GET", appointments).size)
        v.load()
        assertEquals("nothing moved since", 2, fake.requestsTo("GET", appointments).size)
    }

    @Test fun `returning after a member write reloads`() = runBlocking {
        program()
        val v = vm()
        v.load()
        MemberChanges.changed("m1")
        v.load()
        assertEquals(2, fake.requestsTo("GET", memberPath).size)
    }

    @Test fun `a failed read shows the error and the next load tries again`() = runBlocking {
        fake.on("GET", memberPath, Answer.problem(500, "INTERNAL"), Answer.ok(MemberPageFixtures.json()))
        fake.on("GET", appointments, page(emptyList()))
        fake.on("GET", packages, page(emptyList()))
        val v = vm()
        v.load()
        assertNotNull(v.state.value.error)
        assertNull(v.state.value.member)
        v.load()
        assertNull(v.state.value.error)
        assertEquals("m1", v.state.value.member?.id)
    }

    @Test fun `reload says whether it read the page, and a call a newer one replaced did not`() = runBlocking {
        program()
        val v = vm()
        assertTrue(v.reload())
        fake.on("GET", memberPath, Answer.problem(500, "INTERNAL"))
        assertEquals(false, v.reload())
        program()
        val hold = fake.hold("GET", memberPath)
        val first = async(Dispatchers.Default) { v.reload() }
        awaitUntil { hold.isReached }
        // A newer reload starts while the first waits on its read: the first no longer owns the page.
        val second = async(Dispatchers.Default) { v.reload() }
        awaitUntil { fake.requestsTo("GET", memberPath).size >= 4 }
        hold.release()
        assertEquals(false, first.await())
        assertTrue(second.await())
    }

    @Test fun `a window whose conflict reload failed is blocked until the page is read again`() = runBlocking {
        program()
        val v = vm()
        v.load()
        v.openAddPackage("counselling")
        val model = (v.packageWindow.value as PackageWindow.Add).model
        val post = "/branches/b1/members/m1/packages"
        fake.on("POST", post, Answer.problem(409, "VERSION_CONFLICT"), Answer.ok("""{"package":${MemberPageFixtures.packageJson(kind = "counselling")},"member":${MemberPageFixtures.json()}}"""))
        fake.on("GET", memberPath, Answer.problem(500, "INTERNAL"))
        model.setCount("2")
        assertEquals(false, model.confirm())
        assertEquals(1, fake.requestsTo("POST", post).size)
        // The page could not be read: the next press tries that again and sends nothing.
        assertEquals(false, model.confirm())
        assertEquals(1, fake.requestsTo("POST", post).size)
        assertNotNull(model.state.value.error)
        program()
        assertEquals(false, model.confirm())
        assertEquals(1, fake.requestsTo("POST", post).size)
        // Read again: the window sends the reloaded version.
        assertTrue(model.confirm())
        assertEquals(2, fake.requestsTo("POST", post).size)
    }

    @Test fun `the stop window stays blocked while the series list could not be read again`() = runBlocking {
        program()
        StandingFixtures.program(fake, StandingFixtures.seriesJson(version = 3))
        val v = vm()
        v.load()
        v.openStop("sr1")
        val model = (v.packageWindow.value as PackageWindow.Stop).model
        val stop = "${StandingFixtures.SERIES}/sr1/stop"
        fake.on("POST", stop, Answer.problem(409, "VERSION_CONFLICT"), StandingFixtures.written(StandingFixtures.seriesJson(state = "stopped")))
        // The member and the packages read fine, the standing list does not: the page is read, but not the series.
        fake.on("GET", StandingFixtures.SERIES, Answer.problem(500, "INTERNAL"))
        model.setReason("x")
        assertEquals(false, model.confirm())
        assertEquals(false, model.confirm())
        assertEquals(1, fake.requestsTo("POST", stop).size)
        StandingFixtures.program(fake, StandingFixtures.seriesJson(version = 4))
        assertEquals(false, model.confirm())
        assertEquals(1, fake.requestsTo("POST", stop).size)
        assertTrue(model.confirm())
        assertEquals(2, fake.requestsTo("POST", stop).size)
        assertTrue(fake.requestsTo("POST", stop)[1].body.contains("\"expected_version\":4"))
    }
}
