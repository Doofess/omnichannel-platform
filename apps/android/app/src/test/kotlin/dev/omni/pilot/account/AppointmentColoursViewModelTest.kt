package dev.omni.pilot.account

import dev.omni.pilot.api.model.Key
import dev.omni.pilot.appointments.AppointmentChanges
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AppointmentColoursViewModelTest {
    private val fake = FakeApi()
    private val vm = AppointmentColoursViewModel(fake.api, CoroutineScope(Dispatchers.Unconfined))

    private fun colours(key: String, source: String) = Answer.ok(
        """{"types":[{"appointment_type_id":"t1","kind":"trainer_session","name_he":"x","name_en":"Session","colour":{"key":"$key","source":"$source"}}]}""",
    )

    @Test fun `a type pick sends the key, reads again, announces all and sends no role or branch`() {
        fake.on("GET", "/me/colours", colours("blue", "default"), colours("orange", "type"))
        fake.on("PUT", "/me/colours/types/t1", Answer.ok("{}"))
        runBlocking { vm.load() }
        val before = AppointmentChanges.version.value
        vm.open("t1")
        assertEquals("t1", vm.state.value.open?.appointment_type_id)
        runBlocking { vm.pick(Key.ORANGE)!!.join() }
        val put = fake.requestsTo("PUT", "/me/colours/types/t1").single()
        assertEquals("""{"colour_key":"orange"}""", put.body)
        assertNull(put.headers["X-Acting-Role"])
        assertNull(vm.state.value.open)
        assertEquals(Key.ORANGE, vm.state.value.types.single().colour.key)
        assertEquals(before + 1, AppointmentChanges.version.value)
        assertEquals(2, fake.requestsTo("GET", "/me/colours").size)
    }

    @Test fun `a second pick while one is out waits, is sent after it and ends as the colour shown`() {
        fake.on("GET", "/me/colours", colours("blue", "default"), colours("blue", "type"), colours("teal", "type"))
        fake.on("PUT", "/me/colours/types/t1", Answer.ok("{}"))
        val hold = fake.hold("PUT", "/me/colours/types/t1")
        runBlocking { vm.load() }
        vm.open("t1")
        val first = vm.pick(Key.BLUE)
        vm.open("t1")
        val second = vm.pick(Key.TEAL)
        assertNotNull(second)
        hold.release()
        runBlocking { first?.join(); second?.join() }
        assertEquals(
            listOf("""{"colour_key":"blue"}""", """{"colour_key":"teal"}"""),
            fake.requestsTo("PUT", "/me/colours/types/t1").map { it.body },
        )
        assertEquals(Key.TEAL, vm.state.value.types.single().colour.key)
    }

    @Test fun `a failed pick keeps the old list and shows the error`() {
        fake.on("GET", "/me/colours", colours("blue", "default"))
        fake.on("PUT", "/me/colours/types/t1", Answer.problem(500, "INTERNAL"))
        runBlocking { vm.load() }
        val before = AppointmentChanges.version.value
        vm.open("t1")
        runBlocking { vm.pick(Key.TEAL)!!.join() }
        assertNotNull(vm.state.value.error)
        assertEquals(Key.BLUE, vm.state.value.types.single().colour.key)
        assertEquals(before, AppointmentChanges.version.value)
        assertTrue(!vm.state.value.busy)
    }

    @Test fun `a pick sent while the list shows a failed read keeps the banner for Retry`() {
        fake.on("GET", "/me/colours", colours("blue", "default"), Answer.problem(500, "INTERNAL"))
        fake.on("PUT", "/me/colours/types/t1", Answer.ok("{}"))
        val hold = fake.hold("PUT", "/me/colours/types/t1")
        runBlocking { vm.load(); vm.load() }
        assertTrue(vm.state.value.readFailed)
        vm.open("t1")
        val job = vm.pick(Key.TEAL)
        // The pick is out: the banner that Retry belongs to is still up.
        assertTrue(vm.state.value.readFailed)
        assertNotNull(vm.state.value.error)
        hold.release()
        runBlocking { job?.join() }
    }

    @Test fun `a failed first read is not loaded and keeps the error`() {
        fake.on("GET", "/me/colours", Answer.problem(500, "INTERNAL"))
        runBlocking { vm.load() }
        assertTrue(!vm.state.value.loaded)
        assertNotNull(vm.state.value.error)
    }

    @Test fun `a pick with no window open does nothing`() {
        assertNull(vm.pick(Key.TEAL))
        assertTrue(fake.requestsTo("PUT", "/me/colours/types/t1").isEmpty())
    }

    @Test fun `busy stays true from the first pick to the end of the last queued write`() {
        fake.on("GET", "/me/colours", colours("blue", "default"), colours("blue", "type"), colours("teal", "type"))
        fake.on("PUT", "/me/colours/types/t1", Answer.ok("{}"))
        val hold = fake.hold("PUT", "/me/colours/types/t1")
        runBlocking { vm.load() }
        val seen = java.util.Collections.synchronizedList(mutableListOf<Boolean>())
        val lastSeen = MutableStateFlow<ColoursState?>(null)
        val watch = CoroutineScope(Dispatchers.Unconfined).launch(start = CoroutineStart.UNDISPATCHED) {
            vm.state.collect {
                if (seen.lastOrNull() != it.busy) seen += it.busy
                lastSeen.value = it
            }
        }
        vm.open("t1")
        val first = vm.pick(Key.BLUE)
        vm.open("t1")
        val second = vm.pick(Key.TEAL)
        hold.release()
        runBlocking {
            first?.join()
            second?.join()
            // The picks can end before the watcher has run for their last state: wait until it has.
            withTimeout(5_000) { lastSeen.first { it == vm.state.value } }
        }
        watch.cancel()
        assertEquals("busy does not drop between the queued writes", listOf(false, true, false), seen.toList())
    }

    @Test fun `a failed reload after a good pick is a read failure`() {
        fake.on("GET", "/me/colours", colours("blue", "default"), Answer.problem(500, "INTERNAL"))
        fake.on("PUT", "/me/colours/types/t1", Answer.ok("{}"))
        runBlocking { vm.load() }
        assertTrue(!vm.state.value.readFailed)
        vm.open("t1")
        runBlocking { vm.pick(Key.ORANGE)!!.join() }
        assertTrue(vm.state.value.readFailed)
        assertNotNull(vm.state.value.error)
        assertEquals("the old list stays", Key.BLUE, vm.state.value.types.single().colour.key)
    }
}
