package dev.omni.pilot.appointments.staff

import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.AppointmentChanges
import dev.omni.pilot.appointments.CalendarView
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.appointments.member.MemberFixtures.query
import dev.omni.pilot.appointments.member.awaitUntil
import dev.omni.pilot.appointments.staff.StaffFixtures.availabilityJson
import dev.omni.pilot.appointments.staff.StaffFixtures.freeJson
import dev.omni.pilot.appointments.staff.StaffFixtures.providerJson
import dev.omni.pilot.appointments.staff.StaffFixtures.typeJson
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.shell.Prefs
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import java.io.File
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

// Robolectric only for the DataStore file handling on Windows, as PrefsTest.
@RunWith(RobolectricTestRunner::class)
class StaffCalendarViewModelTest {
    private val fake = FakeApi()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
    private val file = File(System.getProperty("java.io.tmpdir"), "staff-cal-${UUID.randomUUID()}.preferences_pb")
    private val prefs = Prefs(PreferenceDataStoreFactory.create(scope = scope) { file })
    private val calendar = "/branches/b1/calendar"
    private val availability = "/branches/b1/availability"
    private val providers = "/branches/b1/providers"
    private val types = "/branches/b1/appointment-types"
    private val appointments = "/branches/b1/appointments"
    private val card = "/branches/b1/me/card"

    @After fun tearDown() {
        scope.cancel()
        file.delete()
    }

    /** A manager's server: two trainers, one trainer-session type, one confirmed appointment on the calendar. */
    private fun serve() {
        fake.on("GET", providers, page(listOf(providerJson("s1", "trainer", "Noa"), providerJson("s2", "trainer", "Dan"))))
        fake.on("GET", types, page(listOf(typeJson("t1", "trainer_session"))))
        fake.on("GET", calendar, page(listOf(MemberFixtures.appointment("a1"))))
        fake.on(
            "GET", availability,
            Answer.ok(
                availabilityJson(
                    free = listOf(freeJson("2026-11-04T07:00:00Z", "2026-11-04T09:00:00Z")),
                    starts = listOf(MemberFixtures.start("2026-11-04T07:30:00.000Z")),
                ),
            ),
        )
        fake.on("GET", appointments, page(listOf(MemberFixtures.appointment("a1"))))
    }

    private fun vm(role: ActingRole = ActingRole.manager) =
        StaffCalendarViewModel(fake.api, ActingContext(fake.api, "b1", role, MemberFixtures.meStaff(role)), prefs)

    private val wed = LocalDate.of(2026, 11, 4)

    @Test fun `staff start on day`() = runBlocking {
        serve()
        val vm = vm()
        vm.start()
        assertEquals(CalendarView.day, vm.state.value.view)
        assertEquals(JerusalemTime.today(), vm.state.value.selected)
        assertEquals("s1", vm.state.value.provider?.id)
        assertEquals(listOf("s1", "s2"), vm.state.value.providers.map { it.id })
        // A remembered view wins on the next visit.
        vm.setView(CalendarView.month)
        val again = vm()
        again.start()
        assertEquals(CalendarView.month, again.state.value.view)
    }

    @Test fun `day asks the week's calendar and the day's availability`() = runBlocking {
        serve()
        val vm = vm()
        vm.start()
        vm.select(wed)
        val cal = fake.requestsTo("GET", calendar).last()
        val week = query(cal.query)
        assertEquals("2026-10-31T22:00:00Z", week["from"])
        assertEquals("2026-11-07T22:00:00Z", week["to"])
        assertEquals("s1", week["provider_staff_id"])
        assertEquals("manager", cal.headers["x-acting-role"])
        val av = query(fake.requestsTo("GET", availability).last().query)
        assertEquals(
            mapOf(
                "provider_staff_id" to "s1", "appointment_type_id" to "t1",
                "from" to "2026-11-03T22:00:00Z", "to" to "2026-11-04T22:00:00Z",
            ),
            av,
        )
        assertEquals(listOf("a1"), vm.state.value.appts.map { it.id })
        assertEquals(1, vm.state.value.free.size)
        assertEquals(listOf("2026-11-04T07:30:00.000Z"), vm.state.value.offered.map { it.starts_at })

        // Another day of the same week asks availability again but not the calendar.
        val calendarCalls = fake.requestsTo("GET", calendar).size
        val availabilityCalls = fake.requestsTo("GET", availability).size
        vm.select(wed.plusDays(1))
        assertEquals(calendarCalls, fake.requestsTo("GET", calendar).size)
        assertEquals(availabilityCalls + 1, fake.requestsTo("GET", availability).size)
        assertEquals("2026-11-04T22:00:00Z", query(fake.requestsTo("GET", availability).last().query)["from"])
    }

    @Test fun `free time is read only when a type exists for the role`() = runBlocking {
        serve()
        fake.on("GET", types, page(listOf(typeJson("c1", "consultant_meeting"))))
        val vm = vm()
        vm.start()
        vm.select(wed)
        assertTrue(fake.requestsTo("GET", availability).isEmpty())
        assertTrue(vm.state.value.free.isEmpty())
        assertTrue(vm.state.value.offered.isEmpty())
    }

    @Test fun `the October 2027 month asks in two ranges`() = runBlocking {
        serve()
        val vm = vm()
        vm.start()
        vm.setView(CalendarView.month)
        val before = fake.requestsTo("GET", calendar).size
        vm.select(LocalDate.of(2027, 10, 15))
        val asked = fake.requestsTo("GET", calendar).drop(before).map { query(it.query) }
        assertEquals("one month across the autumn clock change is 745 hours: two requests", 2, asked.size)
        // The month's own days only: 1 October 00:00 to 1 November 00:00, Jerusalem time (UTC+3, then UTC+2).
        assertEquals("2027-09-30T21:00:00Z", asked.first()["from"])
        assertEquals("2027-10-31T22:00:00Z", asked.last()["to"])
        // The two ranges meet at a local midnight.
        val meet = asked[0]["to"]
        assertEquals(meet, asked[1]["from"])
        val local = Instant.parse(meet).atZone(JerusalemTime.ZONE)
        assertEquals(LocalTime.MIDNIGHT, local.toLocalTime())
        assertTrue(local.toLocalDate().isAfter(LocalDate.of(2027, 10, 1)) && local.toLocalDate().isBefore(LocalDate.of(2027, 11, 1)))
        for (r in asked) {
            assertTrue(Duration.between(Instant.parse(r["from"]), Instant.parse(r["to"])).toHours() <= 744)
            assertEquals("s1", r["provider_staff_id"])
        }
        // The same appointment answered in both halves shows once.
        assertEquals(1, vm.state.value.appts.size)
    }

    @Test fun `tapping a week day opens day and keeps the remembered view`() = runBlocking {
        serve()
        val vm = vm()
        vm.start()
        vm.setView(CalendarView.week)
        vm.openDay(wed)
        assertEquals(CalendarView.day, vm.state.value.view)
        assertEquals(wed, vm.state.value.selected)
        assertEquals(CalendarView.week, prefs.calendarView(ActingRole.manager).first())
        // Moving about while on that day does not change what is remembered either.
        vm.next()
        assertEquals(CalendarView.day, vm.state.value.view)
        assertEquals(CalendarView.week, prefs.calendarView(ActingRole.manager).first())
        val again = vm()
        again.start()
        assertEquals(CalendarView.week, again.state.value.view)
    }

    @Test fun `next in month view moves one month`() = runBlocking {
        serve()
        val vm = vm()
        vm.start()
        vm.setView(CalendarView.month)
        vm.select(LocalDate.of(2026, 11, 15))
        vm.next()
        assertEquals(LocalDate.of(2026, 12, 15), vm.state.value.selected)
        assertEquals("2026-11-30T22:00:00Z", query(fake.requestsTo("GET", calendar).last().query)["from"])
        vm.prev()
        vm.prev()
        assertEquals(LocalDate.of(2026, 10, 15), vm.state.value.selected)
    }

    @Test fun `next moves a day in day view and a week in week view`() = runBlocking {
        serve()
        val vm = vm()
        vm.start()
        vm.select(wed)
        vm.next()
        assertEquals(wed.plusDays(1), vm.state.value.selected)
        vm.setView(CalendarView.week)
        vm.next()
        assertEquals(wed.plusDays(8), vm.state.value.selected)
        vm.prev()
        assertEquals(wed.plusDays(1), vm.state.value.selected)
    }

    @Test fun `a change event refreshes`() = runBlocking {
        serve()
        val vm = vm()
        vm.start()
        val before = fake.requestsTo("GET", calendar).size
        val watching = launch(Dispatchers.Unconfined) { vm.watch() }
        AppointmentChanges.changed("a1")
        awaitUntil { fake.requestsTo("GET", calendar).size > before }
        watching.cancel()
    }

    @Test fun `a trainer cannot pick another provider`() = runBlocking {
        serve()
        fake.on("GET", card, Answer.ok(StaffFixtures.cardOk))
        val vm = vm(ActingRole.trainer)
        vm.start()
        assertEquals("s1", vm.state.value.provider?.id)
        assertTrue(vm.state.value.locked)
        vm.setProvider("s2")
        assertEquals("s1", vm.state.value.provider?.id)
        assertNull(prefs.calendarProvider(ActingRole.trainer).first())
        assertTrue("a trainer is never offered the provider list", fake.requestsTo("GET", providers).isEmpty())
        assertEquals(setOf("s1"), fake.requestsTo("GET", calendar).map { query(it.query)["provider_staff_id"] }.toSet())
    }

    @Test fun `the provider choice is remembered per role`() = runBlocking {
        serve()
        val vm = vm()
        vm.start()
        vm.setProvider("s2")
        assertEquals("s2", vm.state.value.provider?.id)
        assertEquals("s2", prefs.calendarProvider(ActingRole.manager).first())
        assertNull(prefs.calendarProvider(ActingRole.receptionist).first())
        assertEquals("s2", query(fake.requestsTo("GET", calendar).last().query)["provider_staff_id"])
        val again = vm()
        again.start()
        assertEquals("s2", again.state.value.provider?.id)
        // A stored provider that is no longer listed falls back to the first one.
        prefs.setCalendarProvider(ActingRole.manager, "gone")
        val third = vm()
        third.start()
        assertEquals("s1", third.state.value.provider?.id)
    }

    @Test fun `list shows the provider's upcoming appointments and pages`() = runBlocking {
        serve()
        fake.on("GET", appointments, page(listOf(MemberFixtures.appointment("a1")), "c1"), page(listOf(MemberFixtures.appointment("a2"))))
        val vm = vm()
        vm.start()
        vm.setView(CalendarView.list)
        val first = query(fake.requestsTo("GET", appointments).first().query)
        assertEquals(mapOf("view" to "upcoming", "provider_staff_id" to "s1", "limit" to "50"), first)
        assertTrue(vm.state.value.list.hasMore)
        vm.loadMore()
        assertEquals(listOf("a1", "a2"), vm.state.value.list.items.map { it.id })
        assertEquals("c1", query(fake.requestsTo("GET", appointments).last().query)["cursor"])
    }

    @Test fun `a write heard in another view makes the list read again`() = runBlocking {
        serve()
        fake.on("GET", appointments, page(listOf(MemberFixtures.appointment("a1"))), page(listOf(MemberFixtures.appointment("a1"), MemberFixtures.appointment("a2"))))
        val vm = vm()
        vm.start()
        vm.setView(CalendarView.list)
        vm.setView(CalendarView.week)
        // Booked elsewhere while the week was on show: the week reads again at once, the list when it is shown.
        AppointmentChanges.changed("a2")
        vm.refresh()
        vm.setView(CalendarView.list)
        assertEquals(2, fake.requestsTo("GET", appointments).size)
        assertEquals(listOf("a1", "a2"), vm.state.value.list.items.map { it.id })
    }

    @Test fun `a write heard in the list makes the day and its free times read again`() = runBlocking {
        serve()
        val vm = vm()
        vm.start()
        vm.select(wed)
        vm.setView(CalendarView.day)
        val calendarCalls = fake.requestsTo("GET", calendar).size
        val availabilityCalls = fake.requestsTo("GET", availability).size
        vm.setView(CalendarView.list)
        AppointmentChanges.changed("a2")
        vm.refresh()
        vm.setView(CalendarView.day)
        assertEquals(calendarCalls + 1, fake.requestsTo("GET", calendar).size)
        assertEquals(availabilityCalls + 1, fake.requestsTo("GET", availability).size)
    }

    @Test fun `refresh in the week view makes the day view read only the free times`() = runBlocking {
        serve()
        val vm = vm()
        vm.start()
        vm.select(wed)
        vm.setView(CalendarView.week)
        AppointmentChanges.changed("a2")
        vm.refresh()
        val calendarCalls = fake.requestsTo("GET", calendar).size
        val availabilityCalls = fake.requestsTo("GET", availability).size
        vm.setView(CalendarView.day)
        // The week's calendar was just read by the refresh, so the day view reuses it; only the free times were stale.
        assertEquals(calendarCalls, fake.requestsTo("GET", calendar).size)
        assertEquals(availabilityCalls + 1, fake.requestsTo("GET", availability).size)
        assertEquals(1, vm.state.value.free.size)
    }

    @Test fun `start after a change refreshes`() = runBlocking {
        serve()
        val vm = vm()
        vm.start()
        val calls = fake.requestsTo("GET", calendar).size
        // A write made on another screen: the calendar was not composed, so it heard nothing.
        AppointmentChanges.changed("a1")
        vm.start()
        assertEquals(calls + 1, fake.requestsTo("GET", calendar).size)
    }

    @Test fun `start after a failed load retries`() = runBlocking {
        serve()
        fake.on("GET", calendar, Answer.problem(500, "INTERNAL"), page(listOf(MemberFixtures.appointment("a1"))))
        val vm = vm()
        vm.start()
        assertTrue(vm.state.value.error != null)
        assertTrue(vm.state.value.appts.isEmpty())
        vm.start()
        assertNull(vm.state.value.error)
        assertEquals(listOf("a1"), vm.state.value.appts.map { it.id })
    }

    @Test fun `start with nothing new does nothing`() = runBlocking {
        serve()
        val vm = vm()
        vm.start()
        // A write the calendar heard while it was on screen (watch refreshes) is not news to the next start.
        AppointmentChanges.changed("a1")
        vm.refresh()
        val total = fake.requests.size
        vm.start()
        assertEquals(total, fake.requests.size)
    }

    @Test fun `a grid made stale by a write keeps its appointments until the read returns`() = runBlocking {
        serve()
        val vm = vm()
        vm.start()
        vm.setView(CalendarView.week)
        assertEquals(listOf("a1"), vm.state.value.appts.map { it.id })
        // A write heard in the list drops the week cache; the week comes back on show with its last appointments.
        vm.setView(CalendarView.list)
        AppointmentChanges.changed("a2")
        vm.refresh()
        val hold = fake.hold("GET", calendar)
        val back = async(Dispatchers.Default) { vm.setView(CalendarView.week) }
        awaitUntil { hold.isReached }
        assertEquals("not a blank grid while the read is out", listOf("a1"), vm.state.value.appts.map { it.id })
        hold.release()
        back.await()
        assertEquals(listOf("a1"), vm.state.value.appts.map { it.id })
    }

    @Test fun `a real period change still empties the grid until the read returns`() = runBlocking {
        serve()
        val vm = vm()
        vm.start()
        vm.setView(CalendarView.week)
        assertEquals(1, vm.state.value.appts.size)
        val hold = fake.hold("GET", calendar)
        val next = async(Dispatchers.Default) { vm.next() }
        awaitUntil { hold.isReached }
        assertTrue("another week does not show this week", vm.state.value.appts.isEmpty())
        hold.release()
        next.await()
        assertEquals(1, vm.state.value.appts.size)
    }
}
