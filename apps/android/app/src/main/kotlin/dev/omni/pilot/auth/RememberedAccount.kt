package dev.omni.pilot.auth

import android.content.SharedPreferences
import android.util.Base64
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.FormOfAddress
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
 * for staff, a small JPEG of the card photo. [role] is the staff role the person last worked as (null for a member) and
 * [form] their own form of address, which the card's role label follows (D457). [equals] compares [photo] by content;
 * [toString] never shows the entry.
 */
class RememberedAccount(
    val accountId: String,
    val phoneE164: String,
    val name: String?,
    val photo: ByteArray?,
    val branch: BranchName? = null,
    val role: ActingRole? = null,
    val form: FormOfAddress? = null,
) {
    override fun equals(other: Any?): Boolean =
        other is RememberedAccount && accountId == other.accountId && phoneE164 == other.phoneE164 &&
            name == other.name && photo.contentEquals(other.photo) && branch == other.branch && role == other.role && form == other.form

    override fun hashCode(): Int = ((((accountId.hashCode() * 31 + phoneE164.hashCode()) * 31 + (name?.hashCode() ?: 0)) * 31 +
        (photo?.contentHashCode() ?: 0)) * 31 + (branch?.hashCode() ?: 0)).let { (it * 31 + (role?.hashCode() ?: 0)) * 31 + (form?.hashCode() ?: 0) }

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
     * Another account replaces the entry (and drops its photo and branch); the same account keeps them. [role] and [form]
     * are always written from the call. [onlyIf] is evaluated
     * under the store's own lock, right before the write, and nothing is written when it returns false: a caller that
     * decided earlier (a `/me` answer) uses it to withdraw if the world changed meanwhile (a session that ended).
     */
    suspend fun remember(
        accountId: String, phoneE164: String, name: String?, role: ActingRole? = null, form: FormOfAddress? = null,
        onlyIf: () -> Boolean = { true },
    )

    /** Ignored unless [accountId] is the remembered one, so a late download for the previous account lands nowhere; null removes the photo. */
    suspend fun setPhoto(accountId: String, jpeg: ByteArray?)

    /** As [setPhoto], for the branch name; null removes it. */
    suspend fun setBranch(accountId: String, branch: BranchName?)

    /** As [setPhoto], for the role the card shows (a staff role; null for a member). */
    suspend fun setRole(accountId: String, role: ActingRole?)

    suspend fun forget()
}

@Serializable
private class Blob(
    val accountId: String, val phoneE164: String, val name: String? = null, val photo: String? = null,
    val branchHe: String? = null, val branchEn: String? = null, val role: String? = null, val form: String? = null,
)

private fun Blob.toAccount() = RememberedAccount(
    accountId, phoneE164, name, photo?.let { Base64.decode(it, Base64.NO_WRAP) },
    if (branchHe == null && branchEn == null) null else BranchName(branchHe.orEmpty(), branchEn.orEmpty()),
    // An unknown or missing value loads as null: the entry is never dropped for it.
    ActingRole.entries.firstOrNull { it.wire == role }?.takeIf { role != null },
    FormOfAddress.entries.firstOrNull { it.name == form }?.takeIf { form != null },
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
                entry.branch?.he, entry.branch?.en, entry.role?.wire, entry.form?.name)
            val sealed = box.seal(json.encodeToString(Blob.serializer(), blob).toByteArray(Charsets.UTF_8))
            editor.putString(KEY, Base64.encodeToString(sealed, Base64.NO_WRAP))
        }
        // A failed commit leaves the disk as it was, so the screen keeps matching it (a forget that did not land must not hide the card).
        if (editor.commit()) state.value = entry
    }

    override suspend fun remember(
        accountId: String, phoneE164: String, name: String?, role: ActingRole?, form: FormOfAddress?, onlyIf: () -> Boolean,
    ) = lock.withLock {
        withContext(Dispatchers.IO) {
            if (!onlyIf()) return@withContext
            val current = state.value
            val same = current?.accountId == accountId
            val next = RememberedAccount(accountId, phoneE164, name, if (same) current.photo else null, if (same) current.branch else null, role, form)
            if (next != current) write(next)
        }
    }

    override suspend fun setPhoto(accountId: String, jpeg: ByteArray?) = lock.withLock {
        withContext(Dispatchers.IO) {
            val current = state.value
            if (current != null && current.accountId == accountId) {
                val next = RememberedAccount(current.accountId, current.phoneE164, current.name, jpeg, current.branch, current.role, current.form)
                if (next != current) write(next)
            }
        }
    }

    override suspend fun setBranch(accountId: String, branch: BranchName?) = lock.withLock {
        withContext(Dispatchers.IO) {
            val current = state.value
            if (current != null && current.accountId == accountId) {
                val next = RememberedAccount(current.accountId, current.phoneE164, current.name, current.photo, branch, current.role, current.form)
                if (next != current) write(next)
            }
        }
    }

    override suspend fun setRole(accountId: String, role: ActingRole?) = lock.withLock {
        withContext(Dispatchers.IO) {
            val current = state.value
            if (current != null && current.accountId == accountId) {
                val next = RememberedAccount(current.accountId, current.phoneE164, current.name, current.photo, current.branch, role, current.form)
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

    override suspend fun remember(
        accountId: String, phoneE164: String, name: String?, role: ActingRole?, form: FormOfAddress?, onlyIf: () -> Boolean,
    ) {
        if (!onlyIf()) return
        val current = state.value
        val same = current?.accountId == accountId
        state.value = RememberedAccount(accountId, phoneE164, name, if (same) current.photo else null, if (same) current.branch else null, role, form)
    }

    override suspend fun setPhoto(accountId: String, jpeg: ByteArray?) {
        val current = state.value ?: return
        if (current.accountId == accountId) state.value = RememberedAccount(current.accountId, current.phoneE164, current.name, jpeg, current.branch, current.role, current.form)
    }

    override suspend fun setBranch(accountId: String, branch: BranchName?) {
        val current = state.value ?: return
        if (current.accountId == accountId) state.value = RememberedAccount(current.accountId, current.phoneE164, current.name, current.photo, branch, current.role, current.form)
    }

    override suspend fun setRole(accountId: String, role: ActingRole?) {
        val current = state.value ?: return
        if (current.accountId == accountId) state.value = RememberedAccount(current.accountId, current.phoneE164, current.name, current.photo, current.branch, role, current.form)
    }

    override suspend fun forget() {
        state.value = null
    }
}
