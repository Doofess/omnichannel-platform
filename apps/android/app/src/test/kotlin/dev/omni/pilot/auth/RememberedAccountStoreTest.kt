package dev.omni.pilot.auth

import android.content.Context
import android.content.SharedPreferences
import androidx.test.core.app.ApplicationProvider
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class RememberedAccountStoreTest {
    private val prefs = ApplicationProvider.getApplicationContext<Context>().getSharedPreferences("remembered-test", Context.MODE_PRIVATE)
    private val photo = byteArrayOf(1, 2, 3, 4)

    @Before fun clean() {
        prefs.edit().clear().commit()
    }

    private fun store() = SealedRememberedAccountStore(prefs, FakeSecretBox())

    @Test fun rememberedEntrySurvivesANewStore() = runBlocking {
        val first = store()
        first.remember("a1", "+972509700001", "Dana")
        first.setPhoto("a1", photo)
        val again = store().account.value!!
        assertEquals("a1", again.accountId)
        assertEquals("+972509700001", again.phoneE164)
        assertEquals("Dana", again.name)
        assertArrayEquals(photo, again.photo)
        assertFalse(prefs.all.values.joinToString().contains("972509700001"))
    }

    @Test fun anotherAccountReplacesAndDropsThePhoto() = runBlocking {
        val s = store()
        s.remember("a1", "+972509700001", "Dana")
        s.setPhoto("a1", photo)
        s.remember("a2", "+972509700002", "Eli")
        val now = s.account.value!!
        assertEquals("a2", now.accountId)
        assertEquals("Eli", now.name)
        assertNull(now.photo)
        assertNull(store().account.value!!.photo)
    }

    @Test fun sameAccountKeepsPhotoAndUpdatesNameAndNumber() = runBlocking {
        val s = store()
        s.remember("a1", "+972509700001", "Dana")
        s.setPhoto("a1", photo)
        s.remember("a1", "+972509700009", null)
        val now = store().account.value!!
        assertEquals("+972509700009", now.phoneE164)
        assertNull(now.name)
        assertArrayEquals(photo, now.photo)
    }

    @Test fun photoForAnotherAccountIsIgnored() = runBlocking {
        val s = store()
        s.setPhoto("a1", photo)
        assertNull(s.account.value)
        s.remember("a1", "+972509700001", "Dana")
        s.setPhoto("a2", photo)
        assertNull(s.account.value!!.photo)
        assertNull(store().account.value!!.photo)
        s.setPhoto("a1", photo)
        s.setPhoto("a1", null)
        assertNull(s.account.value!!.photo)
    }

    @Test fun forgetRemovesTheEntryForANewStoreToo() = runBlocking {
        val s = store()
        s.remember("a1", "+972509700001", "Dana")
        s.forget()
        assertNull(s.account.value)
        assertNull(store().account.value)
        assertFalse(prefs.contains("remembered.sealed.v1"))
    }

    @Test fun unopenableBlobReadsAsNothingButStaysUntilReplaced() = runBlocking {
        store().remember("a1", "+972509700001", "Dana")
        val before = prefs.getString("remembered.sealed.v1", null)
        val broken = object : SecretBox {
            override fun seal(plain: ByteArray): ByteArray = plain
            override fun open(sealed: ByteArray): ByteArray = throw IllegalStateException("key gone")
        }
        assertNull(SealedRememberedAccountStore(prefs, broken).account.value)
        // A transient Keystore failure must not lose the entry.
        assertEquals(before, prefs.getString("remembered.sealed.v1", null))
        // The next remember() overwrites it.
        val s = store()
        s.remember("a2", "+972509700002", "Eli")
        assertNotEquals(before, prefs.getString("remembered.sealed.v1", null))
        assertEquals("a2", store().account.value!!.accountId)
    }

    /** Delegates to [real]; while [failCommit] is set an editor's commit() returns false and writes nothing. */
    private class FailingCommitPrefs(private val real: SharedPreferences) : SharedPreferences by real {
        var failCommit = false

        override fun edit(): SharedPreferences.Editor {
            val editor = real.edit()
            return object : SharedPreferences.Editor by editor {
                override fun commit(): Boolean = if (failCommit) false else editor.commit()
            }
        }
    }

    @Test fun forgetWhoseCommitFailsLeavesTheStateMatchingTheDisk() = runBlocking {
        val failing = FailingCommitPrefs(prefs)
        val s = SealedRememberedAccountStore(failing, FakeSecretBox())
        s.remember("a1", "+972509700001", "Dana")
        val before = s.account.value
        failing.failCommit = true
        s.forget()
        assertEquals(before, s.account.value)
        assertEquals("a1", store().account.value!!.accountId)
    }

    @Test fun rememberWhoseCommitFailsLeavesTheStateMatchingTheDisk() = runBlocking {
        val failing = FailingCommitPrefs(prefs)
        val s = SealedRememberedAccountStore(failing, FakeSecretBox())
        s.remember("a1", "+972509700001", "Dana")
        val before = s.account.value
        failing.failCommit = true
        s.remember("a2", "+972509700002", "Eli")
        assertEquals(before, s.account.value)
        assertEquals("a1", store().account.value!!.accountId)
    }

    @Test fun rememberOnlyIfFalseWritesNothing() = runBlocking {
        val s = store()
        s.remember("a1", "+972509700001", "Dana", onlyIf = { false })
        assertNull(s.account.value)
        assertFalse(prefs.contains("remembered.sealed.v1"))
        s.remember("a1", "+972509700001", "Dana")
        val before = prefs.getString("remembered.sealed.v1", null)
        s.remember("a2", "+972509700002", "Eli", onlyIf = { false })
        assertEquals("a1", s.account.value!!.accountId)
        assertEquals(before, prefs.getString("remembered.sealed.v1", null))
        assertEquals("a1", store().account.value!!.accountId)
    }

    @Test fun inMemoryRememberOnlyIfFalseWritesNothing() = runBlocking {
        val s = InMemoryRememberedAccountStore()
        s.remember("a1", "+972509700001", "Dana", onlyIf = { false })
        assertNull(s.account.value)
        s.remember("a1", "+972509700001", "Dana")
        s.remember("a2", "+972509700002", "Eli", onlyIf = { false })
        assertEquals("a1", s.account.value!!.accountId)
    }

    @Test fun equalityComparesPhotoBytes() {
        val a = RememberedAccount("a1", "+972509700001", "Dana", byteArrayOf(1, 2))
        val b = RememberedAccount("a1", "+972509700001", "Dana", byteArrayOf(1, 2))
        assertEquals(a, b)
        assertEquals(a.hashCode(), b.hashCode())
        assertNotEquals(a, RememberedAccount("a1", "+972509700001", "Dana", byteArrayOf(1, 3)))
        assertNotEquals(a, RememberedAccount("a1", "+972509700001", "Dana", null))
        assertEquals(RememberedAccount("a1", "p", null, null), RememberedAccount("a1", "p", null, null))
    }
}
