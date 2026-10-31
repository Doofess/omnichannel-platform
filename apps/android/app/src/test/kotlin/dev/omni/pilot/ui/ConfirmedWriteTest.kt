package dev.omni.pilot.ui

import dev.omni.pilot.api.ApiNetworkError
import dev.omni.pilot.api.ApiProblem
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestCoroutineScheduler
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The scope runs on a test dispatcher that only moves when the test advances it, so nothing starts between two presses. */
@OptIn(ExperimentalCoroutinesApi::class)
class ConfirmedWriteTest {
    private val scheduler = TestCoroutineScheduler()
    private val scope = CoroutineScope(StandardTestDispatcher(scheduler))
    private val sent = mutableListOf<Pair<String, String>>()
    private val outcomes = mutableListOf<WriteOutcome>()
    private val busyCalls = mutableListOf<Boolean>()
    private var counter = 0
    private var failWith: Exception? = null
    private var gate: CompletableDeferred<Unit>? = null

    private fun write() = ConfirmedWrite<String>(
        scope,
        send = { body, key ->
            sent += body to key
            gate?.await()
            failWith?.let { throw it }
        },
        newKey = { "k${counter++}" },
        onBusy = { busyCalls += it },
        onOutcome = { _, outcome -> outcomes += outcome },
    )

    private fun network() = ApiNetworkError("dropped")

    private fun conflict() = ApiProblem(409, "VERSION_CONFLICT")

    @Test fun `a second confirm during the send sends nothing`() {
        val w = write()
        assertTrue(w.submit("a"))
        // Same frame, the dispatcher has not run: busy is already up, so the second press is refused.
        assertTrue(w.busy.value)
        assertFalse(w.submit("a"))
        assertEquals(listOf(true), busyCalls)
        scheduler.advanceUntilIdle()
        assertEquals(1, sent.size)
        assertFalse(w.busy.value)
        assertTrue(w.done.value)
        assertEquals(listOf(true, false), busyCalls)
        assertEquals(listOf<WriteOutcome>(WriteOutcome.Success), outcomes)
    }

    @Test fun `a press while the send is waiting on the network sends nothing either`() {
        val w = write()
        gate = CompletableDeferred()
        w.submit("a")
        scheduler.advanceUntilIdle()
        assertTrue(w.busy.value)
        assertFalse(w.submit("b"))
        gate!!.complete(Unit)
        scheduler.advanceUntilIdle()
        assertEquals(listOf("a"), sent.map { it.first })
    }

    @Test fun `retry after a network error resends the same body and key`() {
        val w = write()
        failWith = network()
        w.submit("v1")
        scheduler.advanceUntilIdle()
        assertTrue(outcomes.single() is WriteOutcome.Failed)
        assertFalse(w.done.value)
        failWith = null
        // The press builds a new body (a version read again); the held one goes, with its key.
        assertTrue(w.submit("v2"))
        scheduler.advanceUntilIdle()
        assertEquals(2, sent.size)
        assertEquals("v1", sent[1].first)
        assertEquals(sent[0].second, sent[1].second)
        assertTrue(w.done.value)
    }

    @Test fun `changed inputs renew the key`() {
        val w = write()
        failWith = network()
        w.submit("v1")
        scheduler.advanceUntilIdle()
        w.inputsChanged()
        failWith = null
        w.submit("v2")
        scheduler.advanceUntilIdle()
        assertEquals("v2", sent[1].first)
        assertNotEquals(sent[0].second, sent[1].second)
    }

    @Test fun `an edit during the send wins over a network error that follows`() {
        val w = write()
        gate = CompletableDeferred()
        failWith = network()
        w.submit("v1")
        scheduler.advanceUntilIdle()
        w.inputsChanged()
        gate!!.complete(Unit)
        scheduler.advanceUntilIdle()
        gate = null
        failWith = null
        w.submit("v2")
        scheduler.advanceUntilIdle()
        assertEquals("v2", sent[1].first)
        assertNotEquals(sent[0].second, sent[1].second)
    }

    @Test fun `an answer from the server renews the key`() {
        val w = write()
        failWith = ApiProblem(422, "VALIDATION")
        w.submit("a")
        scheduler.advanceUntilIdle()
        failWith = null
        w.submit("a")
        scheduler.advanceUntilIdle()
        assertNotEquals(sent[0].second, sent[1].second)
        assertEquals("a", sent[1].first)
    }

    @Test fun `after a version conflict confirm is blocked until a reload succeeds`() {
        val w = write()
        failWith = conflict()
        w.submit("v1")
        scheduler.advanceUntilIdle()
        assertTrue(outcomes.single() is WriteOutcome.Conflict)
        assertFalse(w.busy.value)
        failWith = null
        // The reload failed or has not happened: the stale body is not sent again.
        assertFalse(w.ready)
        assertFalse(w.submit("v1"))
        scheduler.advanceUntilIdle()
        assertEquals(1, sent.size)
        w.reloaded()
        assertTrue(w.ready)
        assertTrue(w.submit("v2"))
        scheduler.advanceUntilIdle()
        assertEquals("v2", sent[1].first)
        assertNotEquals(sent[0].second, sent[1].second)
    }

    @Test fun `run waits for the outcome and leaves done alone`() {
        val w = write()
        var result: WriteOutcome? = null
        scope.launch { result = w.run("a") }
        scheduler.advanceUntilIdle()
        assertEquals(WriteOutcome.Success, result)
        assertFalse(w.done.value)
        assertEquals(1, outcomes.size)
    }
}
