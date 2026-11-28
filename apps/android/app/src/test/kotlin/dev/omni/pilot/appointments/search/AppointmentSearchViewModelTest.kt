package dev.omni.pilot.appointments.search

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.MemberFixtures.query
import dev.omni.pilot.appointments.search.SearchFixtures.PATH
import dev.omni.pilot.appointments.search.SearchFixtures.appointmentHit
import dev.omni.pilot.appointments.search.SearchFixtures.page
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.appointments.member.awaitUntil
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class AppointmentSearchViewModelTest {
    private val fake = FakeApi()

    private fun vm(debounceMs: Long = 0) =
        AppointmentSearchViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meStaff(ActingRole.manager)), debounceMs)

    private fun asked() = fake.requestsTo("GET", PATH).map { query(it.query) }

    private fun ids(v: AppointmentSearchViewModel) = v.state.value.hits.map { it.appointment?.id }

    @Test fun `one character sends nothing`() = runTest {
        fake.on("GET", PATH, page(emptyList()))
        val v = vm(300)
        val job = launch { v.setQuery(" d ") }
        runCurrent()
        advanceTimeBy(1_000)
        runCurrent()
        job.join()
        assertTrue(asked().isEmpty())
        assertTrue(!v.state.value.searched)
    }

    @Test fun `two characters send one request after 300 ms`() = runTest {
        fake.on("GET", PATH, page(listOf(appointmentHit("a1"))))
        val v = vm(300)
        val job = launch { v.setQuery("da") }
        runCurrent()
        advanceTimeBy(299)
        runCurrent()
        assertTrue("nothing before the pause ends", asked().isEmpty())
        advanceTimeBy(1)
        runCurrent()
        job.join()
        assertEquals("da", asked().single()["search"])
        assertEquals("30", asked().single()["limit"])
        assertEquals(listOf<String?>("a1"), ids(v))
        assertEquals(300L, currentTime)
    }

    @Test fun `typing within 300 ms sends only the last term`() = runTest {
        fake.on("GET", PATH, page(listOf(appointmentHit("a1"))))
        val v = vm(300)
        val first = launch { v.setQuery("da") }
        runCurrent()
        advanceTimeBy(200)
        val second = launch { v.setQuery("dan") }
        runCurrent()
        advanceTimeBy(299)
        runCurrent()
        assertTrue(asked().isEmpty())
        advanceTimeBy(1)
        runCurrent()
        first.join()
        second.join()
        assertEquals(listOf("dan"), asked().map { it["search"] })
        assertEquals(500L, currentTime)
    }

    @Test fun `an older term's late answer never replaces a newer term's results`() = runBlocking {
        fake.on("GET", PATH) { r -> if (query(r.query)["search"] == "da") page(listOf(appointmentHit("old"))) else page(listOf(appointmentHit("new"))) }
        val hold = fake.hold("GET", PATH, once = true)
        val v = vm(0)
        val older = launch(Dispatchers.Default) { v.setQuery("da") }
        awaitUntil { hold.isReached }
        v.setQuery("dan")
        assertEquals(listOf<String?>("new"), ids(v))
        hold.release()
        older.join()
        assertEquals("the older answer was dropped", listOf<String?>("new"), ids(v))
        assertEquals("dan", v.state.value.query)
    }

    @Test fun `load more appends the next page and stops when has_more is false`() = runBlocking {
        fake.on("GET", PATH, page(listOf(appointmentHit("a1")), "c2"), page(listOf(appointmentHit("a2"), appointmentHit("a1")), null))
        val v = vm(0)
        v.setQuery("da")
        assertEquals("c2", v.state.value.nextCursor)
        v.loadMore()
        assertEquals("c2", asked().last()["cursor"])
        assertEquals("da", asked().last()["search"])
        assertEquals(listOf<String?>("a1", "a2"), ids(v))
        assertEquals(null, v.state.value.nextCursor)
        v.loadMore()
        assertEquals("no request without a cursor", 2, asked().size)
    }

    @Test fun `a hit of an unknown kind is skipped`() = runBlocking {
        fake.on("GET", PATH, page(listOf(SearchFixtures.unknownHit(), appointmentHit("a1"))))
        val v = vm(0)
        v.setQuery("da")
        assertEquals(listOf<String?>("a1"), ids(v))
    }

    @Test fun `clearing empties the results and sends nothing`() = runBlocking {
        fake.on("GET", PATH, page(listOf(appointmentHit("a1"))))
        val v = vm(0)
        v.setQuery("da")
        assertEquals(1, v.state.value.hits.size)
        v.clear()
        assertTrue(v.state.value.hits.isEmpty())
        assertEquals("", v.state.value.query)
        assertTrue(!v.state.value.searched)
        v.setQuery("")
        assertEquals(1, asked().size)
    }

    @Test fun `refresh reads the first page again for the same term at once`() = runTest {
        fake.on("GET", PATH, page(listOf(appointmentHit("a1"), appointmentHit("a2")), "c2"), page(listOf(appointmentHit("a2"))))
        val v = vm(300)
        val job = launch { v.setQuery("da") }
        runCurrent()
        advanceTimeBy(300)
        runCurrent()
        job.join()
        assertEquals(listOf<String?>("a1", "a2"), ids(v))
        val before = currentTime
        v.refresh()
        assertEquals("no debounce", before, currentTime)
        assertEquals(listOf("da", "da"), asked().map { it["search"] })
        assertEquals("the first page again, no cursor", null, asked().last()["cursor"])
        assertEquals("the hit that is gone no longer shows", listOf<String?>("a2"), ids(v))
        assertEquals(null, v.state.value.nextCursor)
    }

    @Test fun `refresh before any answer sends nothing`() = runBlocking {
        fake.on("GET", PATH, page(emptyList()))
        val v = vm(0)
        v.refresh()
        v.setQuery("d")
        v.refresh()
        assertTrue(asked().isEmpty())
    }

    @Test fun `resume with a term the model has not answered searches it at once`() = runTest {
        fake.on("GET", PATH, page(listOf(appointmentHit("a1"))))
        val v = vm(300)
        v.resume("da")
        assertEquals("no pause", 0L, currentTime)
        assertEquals(listOf("da"), asked().map { it["search"] })
        assertEquals(listOf<String?>("a1"), ids(v))
        assertEquals("da", v.state.value.query)
        assertTrue(v.state.value.searched)
        assertTrue(!v.state.value.loading)
    }

    @Test fun `resume with the answered term only refreshes`() = runBlocking {
        fake.on("GET", PATH, page(listOf(appointmentHit("a1")), "c2"), page(listOf(appointmentHit("a2")), "c3"))
        val v = vm(0)
        v.setQuery("da")
        val hold = fake.hold("GET", PATH, once = true)
        val job = launch(Dispatchers.Default) { v.resume("da ") }
        awaitUntil { hold.isReached }
        // A refresh keeps what shows (and the typed text) until the new first page lands; a new search would drop the cursor first.
        assertEquals("c2", v.state.value.nextCursor)
        assertEquals("da", v.state.value.query)
        hold.release()
        job.join()
        assertEquals(listOf<String?>("a2"), ids(v))
        assertEquals("c3", v.state.value.nextCursor)
    }

    @Test fun `a request cancelled with its scope does not leave the page loading`() = runBlocking {
        fake.on("GET", PATH, page(listOf(appointmentHit("a1"))))
        val hold = fake.hold("GET", PATH, once = true)
        val v = vm(0)
        val job = launch(Dispatchers.Default) { v.resume("da") }
        awaitUntil { hold.isReached }
        assertTrue(v.state.value.loading)
        job.cancel()
        hold.release()
        job.join()
        assertTrue(!v.state.value.loading)
    }

    @Test fun `a refresh that takes over a search in flight does not leave the page loading`() = runBlocking {
        fake.on("GET", PATH, page(listOf(appointmentHit("a1"))))
        val v = vm(0)
        v.setQuery("da")
        // the next term's first page is held; the page then comes back with that term in its field, so resume refreshes it
        val hold = fake.hold("GET", PATH, once = true)
        val typing = launch(Dispatchers.Default) { v.setQuery("dan") }
        awaitUntil { hold.isReached }
        assertTrue(v.state.value.loading)
        v.resume("dan")
        hold.release()
        typing.join()
        assertEquals(listOf("a1"), ids(v))
        assertTrue("still loading after the refresh answered", !v.state.value.loading)
    }

    @Test fun `a refresh that fails while Load more is on its way leaves Load more usable`() = runBlocking {
        var firstPages = 0
        fake.on("GET", PATH) { r ->
            when {
                query(r.query)["cursor"] != null -> page(listOf(appointmentHit("a2")), null)
                firstPages++ == 0 -> page(listOf(appointmentHit("a1")), "c2")
                else -> Answer.NetworkFailure
            }
        }
        val v = vm(0)
        v.setQuery("da")
        // Load more is held; the page comes back meanwhile and its refresh fails
        val hold = fake.hold("GET", PATH, once = true)
        val more = launch(Dispatchers.Default) { v.loadMore() }
        awaitUntil { hold.isReached }
        v.refresh()
        hold.release()
        more.join()
        val s = v.state.value
        assertEquals("c2", s.nextCursor)
        assertTrue("Load more still busy after the failed refresh", !s.loadingMore)
    }
}
