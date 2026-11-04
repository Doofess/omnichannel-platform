package dev.omni.pilot.branch

import dev.omni.pilot.branch.BranchFixtures.PATH
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class BranchModelTest {
    private val fake = FakeApi()
    private var now = 1_000_000L
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
    private fun model() = BranchModel(fake.api, "b1", { now }, scope)

    @Test fun `load gives Ready with the branch`() = runBlocking {
        fake.on("GET", PATH, Answer.ok(BranchFixtures.json()))
        val m = model()
        assertTrue(m.state.value is BranchState.Loading)
        m.load().join()
        assertEquals("Test Branch", (m.state.value as BranchState.Ready).info.name_en)
    }

    @Test fun `a failure gives Failed and load again recovers`() = runBlocking {
        fake.on("GET", PATH, Answer.NetworkFailure, Answer.ok(BranchFixtures.json()))
        val m = model()
        m.load().join()
        assertTrue(m.state.value is BranchState.Failed)
        m.load().join()
        assertTrue(m.state.value is BranchState.Ready)
    }

    @Test fun `onMediaExpired twice within 60 seconds reads once more and keeps the old branch until the answer`() = runBlocking {
        fake.on("GET", PATH, Answer.ok(BranchFixtures.json("First")))
        val m = model()
        m.load().join()
        fake.on("GET", PATH, Answer.ok(BranchFixtures.json("Second")))
        val hold = fake.hold("GET", PATH)
        val refresh = m.onMediaExpired()
        // While the re-read is out, the old branch stays on screen (never Loading).
        assertEquals("First", (m.state.value as BranchState.Ready).info.name_en)
        hold.release()
        refresh.join()
        m.onMediaExpired().join()
        assertEquals(2, fake.requestsTo("GET", PATH).size)
        assertEquals("Second", (m.state.value as BranchState.Ready).info.name_en)
        now += 61_000
        fake.on("GET", PATH, Answer.NetworkFailure)
        m.onMediaExpired().join()
        assertEquals(3, fake.requestsTo("GET", PATH).size)
        // A failed re-read keeps what is on screen.
        assertEquals("Second", (m.state.value as BranchState.Ready).info.name_en)
    }

    @Test fun `replace shows the saved branch at once`() = runBlocking {
        fake.on("GET", PATH, Answer.ok(BranchFixtures.json("First")))
        val m = model()
        m.load().join()
        m.replace(BranchFixtures.info().copy(name_en = "Saved"))
        assertEquals("Saved", (m.state.value as BranchState.Ready).info.name_en)
    }

    @Test fun `a read that started before replace cannot put the old page back`() = runBlocking {
        fake.on("GET", PATH, Answer.ok(BranchFixtures.json("Old")))
        val m = model()
        val hold = fake.hold("GET", PATH)
        val read = m.load()
        // The read is out; the manager's save lands first.
        while (fake.requestsTo("GET", PATH).isEmpty()) Thread.sleep(5)
        m.replace(BranchFixtures.info().copy(name_en = "Saved"))
        hold.release()
        read.join()
        assertEquals("Saved", (m.state.value as BranchState.Ready).info.name_en)
        // A later read still wins over the replaced page.
        fake.on("GET", PATH, Answer.ok(BranchFixtures.json("Newest")))
        m.load().join()
        assertEquals("Newest", (m.state.value as BranchState.Ready).info.name_en)
    }
}
