package dev.omni.pilot.auth

import android.content.Context
import android.content.SharedPreferences
import androidx.test.core.app.ApplicationProvider
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.FormOfAddress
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

    private val branch = BranchName("סניף", "Branch")

    @Test fun branchSurvivesANewStore() = runBlocking {
        val s = store()
        s.remember("a1", "+972509700001", "Dana")
        s.setBranch("a1", branch)
        assertEquals(branch, store().account.value!!.branch)
        // The same account keeps it through a new remember().
        s.remember("a1", "+972509700001", "Dana L")
        assertEquals(branch, store().account.value!!.branch)
        s.setBranch("a1", null)
        assertNull(store().account.value!!.branch)
    }

    @Test fun oldEntryWithoutBranchLoads() = runBlocking {
        val box = FakeSecretBox()
        val old = """{"accountId":"a1","phoneE164":"+972509700001","name":"Dana"}"""
        prefs.edit().putString("remembered.sealed.v1", android.util.Base64.encodeToString(box.seal(old.toByteArray()), android.util.Base64.NO_WRAP)).commit()
        val loaded = SealedRememberedAccountStore(prefs, box).account.value!!
        assertEquals("Dana", loaded.name)
        assertNull(loaded.branch)
    }

    @Test fun anotherAccountStartsWithoutABranch() = runBlocking {
        val s = store()
        s.remember("a1", "+972509700001", "Dana")
        s.setBranch("a1", branch)
        s.remember("a2", "+972509700002", "Eli")
        assertNull(s.account.value!!.branch)
        assertNull(store().account.value!!.branch)
        val m = InMemoryRememberedAccountStore()
        m.remember("a1", "+972509700001", "Dana")
        m.setBranch("a1", branch)
        m.remember("a2", "+972509700002", "Eli")
        assertNull(m.account.value!!.branch)
    }

    @Test fun setBranchForAnotherAccountIsIgnored() = runBlocking {
        val s = store()
        s.setBranch("a1", branch)
        assertNull(s.account.value)
        s.remember("a1", "+972509700001", "Dana")
        s.setBranch("a2", branch)
        assertNull(s.account.value!!.branch)
        assertNull(store().account.value!!.branch)
        val m = InMemoryRememberedAccountStore()
        m.remember("a1", "+972509700001", "Dana")
        m.setBranch("a2", branch)
        assertNull(m.account.value!!.branch)
    }
    private fun sealedOld(json: String): SealedRememberedAccountStore {
        val box = FakeSecretBox()
        prefs.edit().putString("remembered.sealed.v1", android.util.Base64.encodeToString(box.seal(json.toByteArray()), android.util.Base64.NO_WRAP)).commit()
        return SealedRememberedAccountStore(prefs, box)
    }

    @Test fun roleAndFormSurviveANewStore() = runBlocking {
        val s = store()
        s.remember("a1", "+972509700001", "Dana", ActingRole.manager, FormOfAddress.feminine)
        val again = store().account.value!!
        assertEquals(ActingRole.manager, again.role)
        assertEquals(FormOfAddress.feminine, again.form)
        // Every call writes both from the call: a member answer clears the role.
        s.remember("a1", "+972509700001", "Dana", null, FormOfAddress.prefer_not_to_say)
        assertNull(store().account.value!!.role)
        assertEquals(FormOfAddress.prefer_not_to_say, store().account.value!!.form)
        val m = InMemoryRememberedAccountStore()
        m.remember("a1", "+972509700001", "Dana", ActingRole.trainer, FormOfAddress.masculine)
        assertEquals(ActingRole.trainer, m.account.value!!.role)
        assertEquals(FormOfAddress.masculine, m.account.value!!.form)
        m.remember("a1", "+972509700001", "Dana")
        assertNull(m.account.value!!.role)
        assertNull(m.account.value!!.form)
    }

    @Test fun anOldEntryWithoutRoleOrFormLoadsWithBothNull() = runBlocking {
        val loaded = sealedOld("""{"accountId":"a1","phoneE164":"+972509700001","name":"Dana"}""").account.value!!
        assertEquals("Dana", loaded.name)
        assertNull(loaded.role)
        assertNull(loaded.form)
    }

    @Test fun anUnknownRoleOrFormLoadsNullAndKeepsTheEntry() = runBlocking {
        val loaded = sealedOld("""{"accountId":"a1","phoneE164":"+972509700001","name":"Dana","role":"astronaut","form":"robot"}""").account.value!!
        assertEquals("a1", loaded.accountId)
        assertNull(loaded.role)
        assertNull(loaded.form)
    }

    @Test fun setRoleChangesOnlyTheRememberedAccountsRole() = runBlocking {
        val s = store()
        s.setRole("a1", ActingRole.manager)
        assertNull(s.account.value)
        s.remember("a1", "+972509700001", "Dana", ActingRole.manager, FormOfAddress.feminine)
        s.setRole("a2", ActingRole.trainer)
        assertEquals(ActingRole.manager, s.account.value!!.role)
        s.setRole("a1", ActingRole.trainer)
        assertEquals(ActingRole.trainer, store().account.value!!.role)
        assertEquals(FormOfAddress.feminine, store().account.value!!.form)
        s.setRole("a1", null)
        assertNull(store().account.value!!.role)
        val m = InMemoryRememberedAccountStore()
        m.setRole("a1", ActingRole.manager)
        assertNull(m.account.value)
        m.remember("a1", "+972509700001", "Dana", ActingRole.manager, null)
        m.setRole("a2", ActingRole.trainer)
        assertEquals(ActingRole.manager, m.account.value!!.role)
        m.setRole("a1", null)
        assertNull(m.account.value!!.role)
    }

    @Test fun equalityComparesRoleAndForm() {
        val a = RememberedAccount("a1", "p", "Dana", null, null, ActingRole.manager, FormOfAddress.feminine)
        assertEquals(a, RememberedAccount("a1", "p", "Dana", null, null, ActingRole.manager, FormOfAddress.feminine))
        assertNotEquals(a, RememberedAccount("a1", "p", "Dana", null, null, ActingRole.trainer, FormOfAddress.feminine))
        assertNotEquals(a, RememberedAccount("a1", "p", "Dana", null, null, ActingRole.manager, FormOfAddress.masculine))
    }

    /** A store holding an account with every field set; the sealed one is checked through a new store, so the disk matches. */
    private suspend fun full(s: RememberedAccountStore): RememberedAccountStore {
        s.remember("a1", "+972509700001", "Dana", ActingRole.manager, FormOfAddress.feminine)
        s.setPhoto("a1", photo)
        s.setBranch("a1", branch)
        return s
    }

    private fun seen(s: RememberedAccountStore) = if (s is SealedRememberedAccountStore) store().account.value!! else s.account.value!!

    @Test fun setPhotoKeepsNameBranchRoleAndForm() = runBlocking {
        for (s in listOf(store(), InMemoryRememberedAccountStore())) {
            full(s).setPhoto("a1", byteArrayOf(9, 9))
            val a = seen(s)
            assertArrayEquals(byteArrayOf(9, 9), a.photo)
            assertEquals("+972509700001", a.phoneE164)
            assertEquals("Dana", a.name)
            assertEquals(branch, a.branch)
            assertEquals(ActingRole.manager, a.role)
            assertEquals(FormOfAddress.feminine, a.form)
        }
    }

    @Test fun setBranchKeepsNamePhotoRoleAndForm() = runBlocking {
        for (s in listOf(store(), InMemoryRememberedAccountStore())) {
            val other = BranchName("אחר", "Other")
            full(s).setBranch("a1", other)
            val a = seen(s)
            assertEquals(other, a.branch)
            assertEquals("+972509700001", a.phoneE164)
            assertEquals("Dana", a.name)
            assertArrayEquals(photo, a.photo)
            assertEquals(ActingRole.manager, a.role)
            assertEquals(FormOfAddress.feminine, a.form)
        }
    }

    @Test fun setRoleKeepsNamePhotoBranchAndForm() = runBlocking {
        for (s in listOf(store(), InMemoryRememberedAccountStore())) {
            full(s).setRole("a1", ActingRole.trainer)
            val a = seen(s)
            assertEquals(ActingRole.trainer, a.role)
            assertEquals("+972509700001", a.phoneE164)
            assertEquals("Dana", a.name)
            assertArrayEquals(photo, a.photo)
            assertEquals(branch, a.branch)
            assertEquals(FormOfAddress.feminine, a.form)
        }
    }
}
