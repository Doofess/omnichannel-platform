package dev.omni.pilot.branch

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.branch.BranchFixtures.TEAM
import dev.omni.pilot.staff.StaffFixtures
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class TeamModelTest {
    private val fake = FakeApi()
    private var now = 1_000_000L
    private fun model() = TeamModel(fake.api, StaffFixtures.acting(fake, ActingRole.member), { now })
    private fun names(m: TeamModel) = (m.state.value as TeamState.Ready).rows.map { it.display_name }

    @Test fun `load gives Ready with the rows and sends the acting role`() = runBlocking {
        fake.on("GET", TEAM, BranchFixtures.teamAnswer(BranchFixtures.teamRow("s1", "Noa")))
        val m = model()
        assertTrue(m.state.value is TeamState.Loading)
        m.load()
        assertEquals(listOf("Noa"), names(m))
        assertEquals("member", fake.requestsTo("GET", TEAM).single().headers["x-acting-role"])
    }

    @Test fun `a failure gives Failed with its code and load again recovers`() = runBlocking {
        fake.on("GET", TEAM, Answer.problem(500, "INTERNAL"), BranchFixtures.teamAnswer(BranchFixtures.teamRow("s1", "Noa")))
        val m = model()
        m.load()
        assertEquals("INTERNAL", (m.state.value as TeamState.Failed).code)
        m.load()
        assertEquals(listOf("Noa"), names(m))
    }

    @Test fun `onMediaExpired reads once per 60 seconds and keeps the old rows until the answer`() = runBlocking {
        fake.on("GET", TEAM, BranchFixtures.teamAnswer(BranchFixtures.teamRow("s1", "First")))
        val m = model()
        m.load()
        fake.on("GET", TEAM, BranchFixtures.teamAnswer(BranchFixtures.teamRow("s1", "Second")))
        val hold = fake.hold("GET", TEAM)
        val refresh = async(Dispatchers.Default) { m.onMediaExpired() }
        while (!hold.isReached) Thread.sleep(5)
        assertEquals(listOf("First"), names(m))
        hold.release()
        refresh.await()
        m.onMediaExpired()
        assertEquals(2, fake.requestsTo("GET", TEAM).size)
        assertEquals(listOf("Second"), names(m))
        now += 61_000
        fake.on("GET", TEAM, Answer.NetworkFailure)
        m.onMediaExpired()
        assertEquals(3, fake.requestsTo("GET", TEAM).size)
        assertEquals("a failed re-read keeps what is on screen", listOf("Second"), names(m))
    }
}
