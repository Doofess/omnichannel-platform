package dev.omni.pilot.shell

import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import dev.omni.pilot.auth.SessionStatus
import dev.omni.pilot.testing.TestEnv
import java.io.File
import java.nio.file.Files
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** A retained model that owns temp files (the card editor) is closed when its entry is released, so no file outlives the editor. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class RetainedModelsCloseTest {
    private lateinit var env: TestEnv
    private lateinit var dir: File

    @Before fun start() {
        env = TestEnv(SessionStatus.Authenticated("u1"))
        dir = Files.createTempDirectory("retained").toFile()
    }

    @After fun stop() {
        env.close()
        dir.deleteRecursively()
    }

    private class Owned : AutoCloseable {
        var closed = 0
        override fun close() { closed++ }
    }

    private fun services() = AppServices(
        api = env.fake.api, auth = env.auth, gate = env.gate,
        prefs = Prefs(PreferenceDataStoreFactory.create(scope = env.scope) { File(dir, "p.preferences_pb") }),
        pilotBranchId = env.branchId, googleClientId = "", scope = env.scope, clock = { 0L },
    )

    @Test fun `release closes a retained model that is closeable and drops it`() {
        val s = services()
        val a = s.retained("Home:cardEdit:trainer:1") { Owned() }
        val other = s.retained("Home:card:trainer:1") { Owned() }
        s.release(listOf("Home:cardEdit:trainer:1"))
        assertEquals(1, a.closed)
        assertEquals(0, other.closed)
        assertEquals(setOf("Home:card:trainer:1"), s.retainedKeys())
    }

    @Test fun `retainOnly closes the closeable models it drops`() {
        val s = services()
        val gone = s.retained("Home:cardEdit:trainer:1") { Owned() }
        val kept = s.retained("Account:x") { Owned() }
        s.retainOnly("Account")
        assertEquals(1, gone.closed)
        assertEquals(0, kept.closed)
    }

    @Test fun `a key held by two entries is released with the last one, not the first`() {
        val s = services()
        val a = s.hold("Home:members:trainer") { Owned() }
        val again = s.hold("Home:members:trainer") { Owned() }
        assertEquals(a, again)
        s.releaseHeld(listOf("Home:members:trainer"))
        assertEquals(0, a.closed)
        assertEquals(setOf("Home:members:trainer"), s.retainedKeys())
        s.releaseHeld(listOf("Home:members:trainer"))
        assertEquals(1, a.closed)
        assertEquals(emptySet<String>(), s.retainedKeys())
    }

    @Test fun `an entry cleared after a role switch released its key does not drop the model built since`() {
        val s = services()
        s.hold("Home:members:trainer") { Owned() }
        s.release(listOf("Home:members:trainer"))
        val rebuilt = s.retained("Home:members:trainer") { Owned() }
        s.releaseHeld(listOf("Home:members:trainer"))
        assertEquals(0, rebuilt.closed)
        assertEquals(setOf("Home:members:trainer"), s.retainedKeys())
    }
}
