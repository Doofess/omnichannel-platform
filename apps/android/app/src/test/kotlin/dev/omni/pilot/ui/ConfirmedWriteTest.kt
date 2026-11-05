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
    private val succeeded = mutableListOf<String>()
    private val errors = mutableListOf<Exception>()
    private val busyCalls = mutableListOf<Boolean>()
    private val busyDuringRelease = mutableListOf<Boolean>()
    private val doneDuringRelease = mutableListOf<Boolean>()
    private var counter = 0
    private var next: String? = "v1"
    private var failWith: Exception? = null
    private var gate: CompletableDeferred<Unit>? = null
    private var reloads = 0
    private var reloadResult: suspend () -> Boolean = { true }
    private lateinit var w: ConfirmedWrite<String>

    private fun write(): ConfirmedWrite<String> {
        w = ConfirmedWrite(
            scope,
            prepare = { next },
            send = { body, key ->
                sent += body to key
                gate?.await()
                failWith?.let { throw it }
            },
            onSuccess = { succeeded += it },
            onError = { errors += it },
            reload = {
                reloads++
                reloadResult()
            },
            onBusy = {
                busyCalls += it
                if (!it) {
                    busyDuringRelease += w.busy.value
                    doneDuringRelease += w.done.value
                }
            },
            newKey = { "k${counter++}" },
        )
        return w
    }

    private fun network() = ApiNetworkError("dropped")

    private fun conflict() = ApiProblem(409, "VERSION_CONFLICT")

    private fun settle() = scheduler.advanceUntilIdle()

    @Test fun `a second confirm during the send sends nothing`() {
        val w = write()
        w.submit()
        // Same frame, the dispatcher has not run: busy is already up, so the second press is refused.
        assertTrue(w.busy.value)
        w.submit()
        assertEquals(listOf(true), busyCalls)
        settle()
        assertEquals(1, sent.size)
        assertFalse(w.busy.value)
        assertTrue(w.done.value)
        assertEquals(listOf(true, false), busyCalls)
        assertEquals(listOf("v1"), succeeded)
    }

    @Test fun `a press while the send is waiting on the network sends nothing either`() {
        val w = write()
        gate = CompletableDeferred()
        w.submit()
        settle()
        assertTrue(w.busy.value)
        next = "v2"
        w.submit()
        gate!!.complete(Unit)
        settle()
        assertEquals(listOf("v1"), sent.map { it.first })
    }

    @Test fun `a press that finds nothing to send does not go busy`() {
        val w = write()
        next = null
        w.submit()
        assertFalse(w.busy.value)
        assertTrue(busyCalls.isEmpty())
        settle()
        assertTrue(sent.isEmpty())
    }

    @Test fun `the key and the body are taken together at the press, before the coroutine runs`() {
        val w = write()
        w.submit()
        // An edit between the press and the coroutine: the send still carries the old body with the old key.
        next = "v2"
        w.inputsChanged()
        settle()
        assertEquals(listOf("v1" to "k0"), sent)
    }

    @Test fun `an edit between the press and a failed send does not bring the old body back`() {
        val w = write()
        failWith = network()
        w.submit()
        next = "v2"
        w.inputsChanged()
        settle()
        failWith = null
        w.submit()
        settle()
        assertEquals(listOf("v1" to "k0", "v2" to "k1"), sent)
    }

    @Test fun `retry after a network error resends the same body and key`() {
        val w = write()
        failWith = network()
        w.submit()
        settle()
        assertTrue(errors.single() is ApiNetworkError)
        assertFalse(w.done.value)
        failWith = null
        // The press would build a new body (a version read again); the held one goes, with its key.
        next = "v2"
        w.submit()
        settle()
        assertEquals(listOf("v1" to "k0", "v1" to "k0"), sent)
        assertTrue(w.done.value)
    }

    @Test fun `retry after a 5xx resends the same body and key`() {
        // The server leaves a 5xx unpinned: a write that committed before it failed (a link it could not sign) answers
        // again under the same key, so the retry reads the result instead of meeting its own write as a refusal.
        val w = write()
        failWith = ApiProblem(503, "TEMPORARILY_UNAVAILABLE")
        w.submit()
        settle()
        assertTrue(errors.single() is ApiProblem)
        assertFalse(w.done.value)
        failWith = null
        next = "v2"
        w.submit()
        settle()
        assertEquals(listOf("v1" to "k0", "v1" to "k0"), sent)
        assertTrue(w.done.value)
    }

    @Test fun `retry after OPERATION_IN_PROGRESS resends the same body and key`() {
        val w = write()
        failWith = ApiProblem(409, "OPERATION_IN_PROGRESS")
        w.submit()
        settle()
        assertFalse(w.done.value)
        failWith = null
        next = "v2"
        w.submit()
        settle()
        assertEquals(listOf("v1" to "k0", "v1" to "k0"), sent)
        assertTrue(w.done.value)
    }

    @Test fun `CODE_UNAVAILABLE renews the key like a refusal`() {
        val w = write()
        failWith = ApiProblem(503, "CODE_UNAVAILABLE")
        w.submit()
        settle()
        failWith = null
        next = "v2"
        w.submit()
        settle()
        assertEquals(listOf("v1" to "k0", "v2" to "k1"), sent)
    }

    @Test fun `an edit after a 5xx sends the new body with a new key`() {
        val w = write()
        failWith = ApiProblem(500, "INTERNAL")
        w.submit()
        settle()
        next = "v2"
        w.inputsChanged()
        failWith = null
        w.submit()
        settle()
        // The 5xx holds k0 and mints nothing; the edit mints k1 (the old code minted one on the 5xx too and sent k2).
        assertEquals(listOf("v1" to "k0", "v2" to "k1"), sent)
    }

    @Test fun `changed inputs renew the key`() {
        val w = write()
        failWith = network()
        w.submit()
        settle()
        w.inputsChanged()
        failWith = null
        next = "v2"
        w.submit()
        settle()
        assertEquals("v2", sent[1].first)
        assertNotEquals(sent[0].second, sent[1].second)
    }

    @Test fun `an edit during the send wins over a network error that follows`() {
        val w = write()
        gate = CompletableDeferred()
        failWith = network()
        w.submit()
        settle()
        w.inputsChanged()
        gate!!.complete(Unit)
        settle()
        gate = null
        failWith = null
        next = "v2"
        w.submit()
        settle()
        assertEquals("v2", sent[1].first)
        assertNotEquals(sent[0].second, sent[1].second)
    }

    @Test fun `an answer from the server renews the key`() {
        val w = write()
        failWith = ApiProblem(422, "VALIDATION")
        w.submit()
        settle()
        failWith = null
        w.submit()
        settle()
        assertNotEquals(sent[0].second, sent[1].second)
        assertEquals(1, errors.size)
    }

    @Test fun `after a version conflict confirm is blocked until a reload succeeds`() {
        val w = write()
        failWith = conflict()
        reloadResult = { false }
        w.submit()
        settle()
        assertTrue(errors.single() is ApiProblem)
        assertEquals(1, reloads)
        failWith = null
        // The reload said no: a press reads again and sends nothing, so the stale body never goes out twice.
        next = "v2"
        reloadResult = { false }
        w.submit()
        settle()
        assertEquals(1, sent.size)
        assertEquals(2, reloads)
        assertTrue(errors.last() is PageNotReloaded)
        // The reload works now: that press lifts the block (and sends nothing); the next one sends the new body.
        reloadResult = { true }
        w.submit()
        settle()
        assertEquals(1, sent.size)
        assertEquals(3, reloads)
        w.submit()
        settle()
        assertEquals("v2", sent[1].first)
        assertNotEquals(sent[0].second, sent[1].second)
        assertEquals(3, reloads)
    }

    @Test fun `a reload that succeeds right after the conflict leaves nothing blocked`() {
        val w = write()
        failWith = conflict()
        w.submit()
        settle()
        failWith = null
        next = "v2"
        w.submit()
        settle()
        assertEquals("v2", sent[1].first)
        assertEquals(1, reloads)
    }

    @Test fun `a reload that throws keeps the write blocked`() {
        val w = write()
        failWith = conflict()
        reloadResult = { error("offline") }
        w.submit()
        settle()
        failWith = null
        w.submit()
        settle()
        assertEquals(1, sent.size)
        assertTrue(errors.last() is PageNotReloaded)
    }

    @Test fun `busy is still up while the mirror is told it is over`() {
        val w = write()
        w.submit()
        settle()
        assertEquals(listOf(true), busyDuringRelease)
        assertFalse(w.busy.value)
    }

    @Test fun `done is up before busy drops, so a press right after a success sends nothing`() {
        val w = write()
        w.submit()
        settle()
        assertEquals("done was already set when the mirror was told busy is over", listOf(true), doneDuringRelease)
        assertTrue(w.done.value)
        // The window has not closed yet; the next press lands in that frame with a changed input.
        next = "v2"
        w.inputsChanged()
        w.submit()
        settle()
        assertEquals(listOf("v1"), sent.map { it.first })
        assertEquals(listOf(true, false), busyCalls)
    }

    @Test fun `confirm waits for the outcome and leaves done alone`() {
        val w = write()
        var result: Boolean? = null
        scope.launch { result = w.confirm() }
        settle()
        assertEquals(true, result)
        assertFalse(w.done.value)
        assertEquals(listOf("v1"), succeeded)
    }
}
