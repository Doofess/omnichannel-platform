package dev.omni.pilot.auth

import android.content.SharedPreferences
import android.util.Base64
import dev.omni.pilot.strings.Lang
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/**
 * The account the sign-in screen offers again (L19, D455): who it was, the verified number, the name Settings shows and,
 * for staff, a small JPEG of the card photo. [equals] compares [photo] by content; [toString] never shows the entry.
 */
class RememberedAccount(
    val accountId: String,
    val phoneE164: String,
    val name: String?,
    val photo: ByteArray?,
    val branch: BranchName? = null,
) {
    override fun equals(other: Any?): Boolean =
        other is RememberedAccount && accountId == other.accountId && phoneE164 == other.phoneE164 &&
            name == other.name && photo.contentEquals(other.photo) && branch == other.branch

    override fun hashCode(): Int = (((accountId.hashCode() * 31 + phoneE164.hashCode()) * 31 + (name?.hashCode() ?: 0)) * 31 +
        (photo?.contentHashCode() ?: 0)) * 31 + (branch?.hashCode() ?: 0)

    override fun toString(): String = "RememberedAccount(<redacted>)"
}

/** The pilot branch's names in both languages, as the public branch page gives them (D456). */
data class BranchName(val he: String, val en: String)

/** The name in the screen's language; a blank one falls back to the other, both blank gives null. */
fun BranchName.shownIn(lang: Lang): String? {
    val (first, second) = if (lang == Lang.he) he to en else en to he
    return first.takeIf { it.isNotBlank() } ?: second.takeIf { it.isNotBlank() }
}

/** The one remembered account of this phone. */
interface RememberedAccountStore {
    val account: StateFlow<RememberedAccount?>

    /**
     * Another account replaces the entry (and drops its photo); the same account keeps the photo. [onlyIf] is evaluated
     * under the store's own lock, right before the write, and nothing is written when it returns false: a caller that
     * decided earlier (a `/me` answer) uses it to withdraw if the world changed meanwhile (a session that ended).
     */
    suspend fun remember(accountId: String, phoneE164: String, name: String?, onlyIf: () -> Boolean = { true })

    /** Ignored unless [accountId] is the remembered one, so a late download for the previous account lands nowhere; null removes the photo. */
    suspend fun setPhoto(accountId: String, jpeg: ByteArray?)

    /** As [setPhoto], for the branch name; null removes it. */
    suspend fun setBranch(accountId: String, branch: BranchName?)

    suspend fun forget()
}

@Serializable
private class Blob(
    val accountId: String, val phoneE164: String, val name: String? = null, val photo: String? = null,
    val branchHe: String? = null, val branchEn: String? = null,
)

private fun Blob.toAccount() = RememberedAccount(
    accountId, phoneE164, name, photo?.let { Base64.decode(it, Base64.NO_WRAP) },
    if (branchHe == null && branchEn == null) null else BranchName(branchHe.orEmpty(), branchEn.orEmpty()),
)

/**
 * Sealed by a [SecretBox] before it reaches [prefs] (the `omni.remembered` file). The blob is read once, synchronously,
 * here in the constructor, so the sign-in screen never flashes the number view first. A blob that cannot be opened reads
 * as nothing but stays: the next remember() overwrites it and forget() removes it. Writes use `commit()`.
 */
class SealedRememberedAccountStore(private val prefs: SharedPreferences, private val box: SecretBox) : RememberedAccountStore {
    private val json = Json { ignoreUnknownKeys = true }
    private val lock = Mutex()
    private val state = MutableStateFlow(load())
    override val account: StateFlow<RememberedAccount?> = state.asStateFlow()

    private fun load(): RememberedAccount? {
        val text = prefs.getString(KEY, null) ?: return null
        return try {
            val plain = box.open(Base64.decode(text, Base64.NO_WRAP))
            json.decodeFromString(Blob.serializer(), String(plain, Charsets.UTF_8)).toAccount()
        } catch (_: Exception) {
            // Kept, as SessionStore.loadSession does: a transient Keystore failure at start must not lose the entry.
            null
        }
    }

    private fun write(entry: RememberedAccount?) {
        val editor = prefs.edit()
        if (entry == null) {
            editor.remove(KEY)
        } else {
            val blob = Blob(entry.accountId, entry.phoneE164, entry.name, entry.photo?.let { Base64.encodeToString(it, Base64.NO_WRAP) },
                entry.branch?.he, entry.branch?.en)
            val sealed = box.seal(json.encodeToString(Blob.serializer(), blob).toByteArray(Charsets.UTF_8))
            editor.putString(KEY, Base64.encodeToString(sealed, Base64.NO_WRAP))
        }
        // A failed commit leaves the disk as it was, so the screen keeps matching it (a forget that did not land must not hide the card).
        if (editor.commit()) state.value = entry
    }

    override suspend fun remember(accountId: String, phoneE164: String, name: String?, onlyIf: () -> Boolean) = lock.withLock {
        withContext(Dispatchers.IO) {
            if (!onlyIf()) return@withContext
            val current = state.value
            val same = current?.accountId == accountId
            val next = RememberedAccount(accountId, phoneE164, name, if (same) current.photo else null, if (same) current.branch else null)
            if (next != current) write(next)
        }
    }

    override suspend fun setPhoto(accountId: String, jpeg: ByteArray?) = lock.withLock {
        withContext(Dispatchers.IO) {
            val current = state.value
            if (current != null && current.accountId == accountId) {
                val next = RememberedAccount(current.accountId, current.phoneE164, current.name, jpeg, current.branch)
                if (next != current) write(next)
            }
        }
    }

    override suspend fun setBranch(accountId: String, branch: BranchName?) = lock.withLock {
        withContext(Dispatchers.IO) {
            val current = state.value
            if (current != null && current.accountId == accountId) {
                val next = RememberedAccount(current.accountId, current.phoneE164, current.name, current.photo, branch)
                if (next != current) write(next)
            }
        }
    }

    override suspend fun forget() = lock.withLock {
        withContext(Dispatchers.IO) { write(null) }
    }

    private companion object {
        const val KEY = "remembered.sealed.v1"
    }
}

/** For tests and for [dev.omni.pilot.shell.AppServices] defaults: nothing reaches disk. */
class InMemoryRememberedAccountStore(initial: RememberedAccount? = null) : RememberedAccountStore {
    private val state = MutableStateFlow(initial)
    override val account: StateFlow<RememberedAccount?> = state.asStateFlow()

    override suspend fun remember(accountId: String, phoneE164: String, name: String?, onlyIf: () -> Boolean) {
        if (!onlyIf()) return
        val current = state.value
        val same = current?.accountId == accountId
        state.value = RememberedAccount(accountId, phoneE164, name, if (same) current.photo else null, if (same) current.branch else null)
    }

    override suspend fun setPhoto(accountId: String, jpeg: ByteArray?) {
        val current = state.value ?: return
        if (current.accountId == accountId) state.value = RememberedAccount(current.accountId, current.phoneE164, current.name, jpeg, current.branch)
    }

    override suspend fun setBranch(accountId: String, branch: BranchName?) {
        val current = state.value ?: return
        if (current.accountId == accountId) state.value = RememberedAccount(current.accountId, current.phoneE164, current.name, current.photo, branch)
    }

    override suspend fun forget() {
        state.value = null
    }
}
