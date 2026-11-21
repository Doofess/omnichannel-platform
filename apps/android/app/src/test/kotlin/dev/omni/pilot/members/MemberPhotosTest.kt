package dev.omni.pilot.members

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.appointments.member.MemberFixtures.query
import dev.omni.pilot.appointments.member.awaitUntil
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The member list asks for the photos of the loaded page (D471, Task 14): once, in chunks of at most 50, never breaking the list. */
class MemberPhotosTest {
    private val fake = FakeApi()
    private val members = "/branches/b1/members"
    private val photos = "/branches/b1/members/photos"

    private fun vm() = MembersViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meFor(ActingRole.manager)), appScope(), 0)

    private fun rows(from: Int, n: Int) = (from until from + n).map { MemberFixtures.member(id = "m$it", name = "Dana $it") }

    private fun photoAnswer(vararg ids: String) = Answer.ok(
        "[" + ids.joinToString(",") { """{"member_id":"$it","url":"https://x/$it.jpg?sig=1","small_url":"https://x/$it-s.jpg?sig=1","expires_at":"2026-11-21T10:00:00Z"}""" } + "]",
    )

    private fun asked() = fake.requestsTo("GET", photos).map { query(it.query)["ids"].orEmpty().split(',') }

    @Test fun `photos are fetched once per page in one call`() = runBlocking {
        fake.on("GET", members, page(rows(0, 3)))
        fake.on("GET", photos, photoAnswer("m1"))
        val v = vm()
        v.load()
        awaitUntil { v.photos.value.isNotEmpty() }
        assertEquals(listOf(listOf("m0", "m1", "m2")), asked())
        assertEquals("https://x/m1-s.jpg?sig=1", v.photos.value["m1"]!!.smallUrl)
        assertNull("no entry for a member without a photo", v.photos.value["m0"])
        // The same list read again asks for nothing it already asked.
        v.setAll(true)
        delay(200)
        assertEquals(1, asked().size)
    }

    @Test fun `a page of more than 50 members asks in chunks of at most 50`() = runBlocking {
        fake.on("GET", members, page(rows(0, 120)))
        fake.on("GET", photos, photoAnswer())
        val v = vm()
        v.load()
        awaitUntil { fake.requestsTo("GET", photos).size == 3 }
        val chunks = asked()
        assertTrue(chunks.all { it.size <= 50 })
        assertEquals((0 until 120).map { "m$it" }, chunks.flatten().sortedBy { it.removePrefix("m").toInt() })
    }

    @Test fun `a later page asks only for its new ids`() = runBlocking {
        fake.on("GET", members, page(rows(0, 2), next = "c1"), page(rows(2, 2)))
        fake.on("GET", photos, photoAnswer())
        val v = vm()
        v.load()
        awaitUntil { fake.requestsTo("GET", photos).size == 1 }
        v.loadMore()
        awaitUntil { fake.requestsTo("GET", photos).size == 2 }
        assertEquals(listOf(listOf("m0", "m1"), listOf("m2", "m3")), asked())
    }

    @Test fun `a failed photos call leaves the cards without photos and the list intact`() = runBlocking {
        fake.on("GET", members, page(rows(0, 3)))
        fake.on("GET", photos, Answer.problem(500, "INTERNAL"))
        val v = vm()
        v.load()
        awaitUntil { fake.requestsTo("GET", photos).size == 1 }
        delay(100)
        assertEquals(3, v.state.value.results.size)
        assertNull("no error shows", v.state.value.error)
        assertTrue(v.photos.value.isEmpty())
        // Its ids are asked again at the next change of the list.
        fake.on("GET", photos, photoAnswer("m0"))
        v.setAll(true)
        awaitUntil { v.photos.value.isNotEmpty() }
        assertEquals(2, fake.requestsTo("GET", photos).size)
        assertFalse(v.state.value.error != null)
    }

    @Test fun `a cancelled ask gives back every id it did not get to, not only the chunk in flight`() = runBlocking {
        val hold = fake.hold("GET", photos, once = true)
        fake.on("GET", photos, photoAnswer())
        val p = MemberPhotos(fake.api, "b1", ActingRole.manager)
        val ids = (0 until 120).map { "m$it" }
        val job = launch(Dispatchers.Default) { p.ask(ids) }
        awaitUntil { hold.isReached }
        job.cancel()
        hold.release()
        job.join()
        assertEquals("only the first chunk went out", 1, fake.requestsTo("GET", photos).size)
        p.ask(ids)
        assertEquals("all 120 ids are asked again", ids.toSet(), asked().drop(1).flatten().toSet())
    }

    @Test fun `an expired link asks again for the rows on screen, at most once in the cooldown`() = runBlocking {
        fake.on("GET", members, page(rows(0, 2)))
        fake.on("GET", photos, photoAnswer("m0"))
        val v = vm()
        v.load()
        awaitUntil { fake.requestsTo("GET", photos).size == 1 }
        v.photoExpired()
        awaitUntil { fake.requestsTo("GET", photos).size == 2 }
        v.photoExpired()
        delay(200)
        assertEquals(2, fake.requestsTo("GET", photos).size)
    }

    @Test fun `an id without a photo is asked again after 60 s and not before`() = runBlocking {
        var now = 1_000L
        fake.on("GET", photos, photoAnswer())
        val p = MemberPhotos(fake.api, "b1", ActingRole.manager) { now }
        p.ask(listOf("m0"))
        now += 59_000_000_000L
        p.ask(listOf("m0"))
        assertEquals("not before 60 s", 1, fake.requestsTo("GET", photos).size)
        now += 1_000_000_000L
        p.ask(listOf("m0"))
        assertEquals("asked again at 60 s", listOf(listOf("m0"), listOf("m0")), asked())
    }

    private fun photoAnswerAt(id: String, url: String) = Answer.ok(
        """[{"member_id":"$id","url":"$url","small_url":null,"expires_at":"2026-11-21T10:00:00Z"}]""",
    )

    @Test fun `an id with a photo is asked again after 60 s and not before`() = runBlocking {
        var now = 1_000L
        fake.on("GET", photos, photoAnswer("m0"))
        val p = MemberPhotos(fake.api, "b1", ActingRole.manager) { now }
        p.ask(listOf("m0"))
        now += 59_000_000_000L
        p.ask(listOf("m0"))
        assertEquals("not before 60 s", 1, fake.requestsTo("GET", photos).size)
        now += 1_000_000_000L
        p.ask(listOf("m0"))
        assertEquals("asked again at 60 s", 2, fake.requestsTo("GET", photos).size)
    }

    @Test fun `a replaced photo shows the new link after the recheck`() = runBlocking {
        var now = 1_000L
        fake.on("GET", photos, photoAnswerAt("m0", "https://x/old.jpg"), photoAnswerAt("m0", "https://x/new.jpg"))
        val p = MemberPhotos(fake.api, "b1", ActingRole.manager) { now }
        p.ask(listOf("m0"))
        assertEquals("https://x/old.jpg", p.photos.value["m0"]!!.url)
        now += 60_000_000_000L
        p.ask(listOf("m0"))
        assertEquals("https://x/new.jpg", p.photos.value["m0"]!!.url)
    }

    @Test fun `a removed photo leaves the map after the recheck`() = runBlocking {
        var now = 1_000L
        fake.on("GET", photos, photoAnswer("m0"), photoAnswer())
        val p = MemberPhotos(fake.api, "b1", ActingRole.manager) { now }
        p.ask(listOf("m0"))
        assertTrue(p.photos.value.containsKey("m0"))
        now += 60_000_000_000L
        p.ask(listOf("m0"))
        assertFalse(p.photos.value.containsKey("m0"))
    }

    @Test fun `a failed recheck keeps the pictures already shown`() = runBlocking {
        var now = 1_000L
        fake.on("GET", photos, photoAnswer("m0"), Answer.problem(500, "INTERNAL"))
        val p = MemberPhotos(fake.api, "b1", ActingRole.manager) { now }
        p.ask(listOf("m0"))
        now += 60_000_000_000L
        p.ask(listOf("m0"))
        assertEquals(2, fake.requestsTo("GET", photos).size)
        assertTrue("the picture stays", p.photos.value.containsKey("m0"))
    }

    @Test fun `a recheck drops only the ids of its own call`() = runBlocking {
        var now = 1_000L
        fake.on("GET", photos, photoAnswer("mA", "mB"), photoAnswer())
        val p = MemberPhotos(fake.api, "b1", ActingRole.manager) { now }
        p.ask(listOf("mA", "mB"))
        now += 60_000_000_000L
        p.ask(listOf("mA")) // a recheck of A alone, answered empty
        assertFalse(p.photos.value.containsKey("mA"))
        assertTrue("B is not touched", p.photos.value.containsKey("mB"))
    }
}
