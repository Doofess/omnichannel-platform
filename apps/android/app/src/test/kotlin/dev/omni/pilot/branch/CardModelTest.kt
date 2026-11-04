package dev.omni.pilot.branch

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.branch.BranchFixtures.cardPath
import dev.omni.pilot.staff.StaffFixtures
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class CardModelTest {
    private val fake = FakeApi()
    private var now = 1_000_000L
    private fun model(id: String = "s1") = CardModel(fake.api, StaffFixtures.acting(fake, ActingRole.member), id, { now })
    private fun name(m: CardModel) = (m.state.value as CardState.Ready).card.display_name

    @Test fun `load gives Ready with the card and sends the acting role`() = runBlocking {
        fake.on("GET", cardPath("s1"), BranchFixtures.cardAnswer(BranchFixtures.cardJson(name = "Noa")))
        val m = model()
        assertTrue(m.state.value is CardState.Loading)
        m.load()
        assertEquals("Noa", name(m))
        assertEquals("member", fake.requestsTo("GET", cardPath("s1")).single().headers["x-acting-role"])
    }

    @Test fun `NOT_FOUND gives NotFound, not Failed`() = runBlocking {
        fake.on("GET", cardPath("s9"), Answer.problem(404, "NOT_FOUND"))
        val m = model("s9")
        m.load()
        assertEquals(CardState.NotFound, m.state.value)
    }

    @Test fun `another error gives Failed with its code and load again recovers`() = runBlocking {
        fake.on("GET", cardPath("s1"), Answer.problem(500, "INTERNAL"), BranchFixtures.cardAnswer(BranchFixtures.cardJson()))
        val m = model()
        m.load()
        assertEquals("INTERNAL", (m.state.value as CardState.Failed).code)
        m.load()
        assertEquals("Noa", name(m))
    }

    @Test fun `onMediaExpired reads once per 60 seconds and keeps Ready until the answer`() = runBlocking {
        fake.on("GET", cardPath("s1"), BranchFixtures.cardAnswer(BranchFixtures.cardJson(name = "First")))
        val m = model()
        m.load()
        fake.on("GET", cardPath("s1"), BranchFixtures.cardAnswer(BranchFixtures.cardJson(name = "Second")))
        val hold = fake.hold("GET", cardPath("s1"))
        val refresh = async(Dispatchers.Default) { m.onMediaExpired() }
        while (!hold.isReached) Thread.sleep(5)
        assertEquals("First", name(m))
        hold.release()
        refresh.await()
        m.onMediaExpired()
        assertEquals(2, fake.requestsTo("GET", cardPath("s1")).size)
        assertEquals("Second", name(m))
        now += 61_000
        fake.on("GET", cardPath("s1"), Answer.NetworkFailure)
        m.onMediaExpired()
        assertEquals(3, fake.requestsTo("GET", cardPath("s1")).size)
        assertEquals("a failed re-read keeps what is on screen", "Second", name(m))
    }
}
