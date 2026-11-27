package dev.omni.pilot.home

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.MeFixtures
import dev.omni.pilot.api.OmniJson
import dev.omni.pilot.api.model.Me
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.AppointmentChanges
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.appointments.member.MemberFixtures.query
import dev.omni.pilot.appointments.member.awaitUntil
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class HomeViewModelTest {
    private val fake = FakeApi()
    private val list = "/branches/b1/appointments"
    private val card = Answer.ok(
        """{"card":{"staff_id":"s1","display_name":"Noa","roles":["trainer"],"bio":null,"photo":null,"background":null,""" +
            """"certificates":[],"social_links":[],"phone":null,"version":0}}""",
    )
    private val me: Me = OmniJson.json.decodeFromString(Me.serializer(), MeFixtures.withAdmission("admitted"))

    private fun vm(role: ActingRole) = HomeViewModel(fake.api, ActingContext(fake.api, "b1", role, me))

    @Test fun `a member asks for one upcoming`() = runBlocking {
        fake.on("GET", list, page(listOf(MemberFixtures.appointment("a1"))))
        val vm = vm(ActingRole.member)
        vm.refresh()
        val sent = fake.requestsTo("GET", list).single()
        assertEquals(mapOf("view" to "upcoming", "limit" to "1"), query(sent.query))
        assertEquals("member", sent.headers["x-acting-role"])
        assertEquals("a1", vm.state.value.next?.id)
        assertTrue(vm.state.value.loaded)
        assertNull(vm.state.value.error)
    }

    @Test fun `a member with nothing upcoming is loaded with no card`() = runBlocking {
        fake.on("GET", list, page(emptyList()))
        val vm = vm(ActingRole.member)
        vm.refresh()
        assertNull(vm.state.value.next)
        assertTrue(vm.state.value.loaded)
    }

    @Test fun `a trainer asks with their own staff id`() = runBlocking {
        fake.on("GET", "/branches/b1/me/card", card)
        fake.on("GET", list, page(listOf(MemberFixtures.appointment("a7"))))
        val vm = vm(ActingRole.trainer)
        vm.refresh()
        val sent = fake.requestsTo("GET", list).single()
        assertEquals(mapOf("view" to "upcoming", "provider_staff_id" to "s1", "limit" to "1"), query(sent.query))
        assertEquals("trainer", sent.headers["x-acting-role"])
        assertEquals("a7", vm.state.value.next?.id)
    }

    @Test fun `a receptionist makes no call`() = runBlocking {
        fake.on("GET", list, page(listOf(MemberFixtures.appointment("a1"))))
        fake.on("GET", "/branches/b1/me/card", card)
        for (role in listOf(ActingRole.receptionist, ActingRole.manager)) {
            val vm = vm(role)
            vm.refresh()
            assertNull(vm.state.value.next)
            assertTrue(vm.state.value.loaded)
            assertFalse(vm.showsNext)
        }
        assertEquals(0, fake.requests.size)
        assertTrue(vm(ActingRole.member).showsNext && vm(ActingRole.trainer).showsNext && vm(ActingRole.consultant).showsNext)
    }

    @Test fun `a failed read shows the error and keeps the card that was shown`() = runBlocking {
        fake.on("GET", list, page(listOf(MemberFixtures.appointment("a1"))), Answer.NetworkFailure)
        val vm = vm(ActingRole.member)
        vm.refresh()
        vm.refresh()
        assertNotNull(vm.state.value.error)
        assertEquals("a1", vm.state.value.next?.id)
    }

    private val types = "/branches/b1/appointment-types"

    @Test fun `a receptionist who books tours gets New appointment with no meeting type to book`() = runBlocking {
        fake.on("GET", types, page(emptyList()))
        val me = dev.omni.pilot.appointments.staff.ToursFixtures.receptionist()
        val vm = HomeViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.receptionist, me))
        vm.refresh()
        assertTrue("the form still offers Tour", vm.state.value.canBook)
    }

    @Test fun `a failed booking read keeps the New appointment card, and the next card still updates`() = runBlocking {
        fake.on("GET", "/branches/b1/me/card", card)
        fake.on("GET", list, page(listOf(MemberFixtures.appointment("a1"))), page(listOf(MemberFixtures.appointment("a2"))))
        fake.on("GET", types, page(listOf(dev.omni.pilot.appointments.staff.StaffFixtures.typeJson("t1", "trainer_session"))), Answer.NetworkFailure)
        val me = dev.omni.pilot.appointments.staff.ToursFixtures.trainer()
        val vm = HomeViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.trainer, me))
        vm.refresh()
        assertTrue(vm.state.value.canBook)
        vm.refresh()
        assertTrue("kept on a failed read", vm.state.value.canBook)
        assertEquals("a2", vm.state.value.next?.id)
    }

    @Test fun `a failed member read keeps Book with the trainer`() = runBlocking {
        fake.on("GET", list, page(emptyList()))
        fake.on("GET", "/branches/b1/members/m1", Answer.ok(MemberFixtures.member()), Answer.NetworkFailure)
        val vm = vm(ActingRole.member)
        vm.refresh()
        assertEquals("Noa", vm.state.value.bookWith)
        vm.refresh()
        assertEquals("kept on a failed read", "Noa", vm.state.value.bookWith)
    }

    @Test fun `a change event refreshes`() = runBlocking {
        fake.on("GET", list, page(listOf(MemberFixtures.appointment("a1"))), page(listOf(MemberFixtures.appointment("a2"))))
        val vm = vm(ActingRole.member)
        vm.refresh()
        val watching = launch(Dispatchers.Unconfined) { vm.watch() }
        AppointmentChanges.changed("a2")
        awaitUntil { vm.state.value.next?.id == "a2" }
        assertEquals(2, fake.requestsTo("GET", list).size)
        watching.cancel()
    }
}
