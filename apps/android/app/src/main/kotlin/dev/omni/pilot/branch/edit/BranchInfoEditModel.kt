package dev.omni.pilot.branch.edit

import android.net.Uri
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.model.BranchInfo
import dev.omni.pilot.api.model.BranchInfoBody
import dev.omni.pilot.api.publicBranch
import dev.omni.pilot.api.saveBranchInfo
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.onboarding.readPhoneField
import dev.omni.pilot.strings.K
import dev.omni.pilot.ui.ConfirmedWrite
import dev.omni.pilot.ui.Feedback
import dev.omni.pilot.ui.phoneForEditing
import dev.omni.pilot.upload.CropRect
import dev.omni.pilot.upload.MediaPrep
import dev.omni.pilot.upload.PhotoPurpose
import dev.omni.pilot.upload.Prep
import dev.omni.pilot.upload.PrepFailure
import dev.omni.pilot.upload.PreparedFile
import dev.omni.pilot.upload.UploadBatch
import dev.omni.pilot.upload.UploadFailed
import java.io.File
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/** The branch's two phones: customer service and the reception's WhatsApp number (D411). */
enum class BranchPhone { Service, Whatsapp }

/** What the form holds. The phones are the text typed (an E.164 number to start with); [background] is what Save will do. */
data class BranchDraft(
    val addressHe: String,
    val addressEn: String,
    val service: String,
    val whatsapp: String,
    val background: PictureSlot = PictureSlot.Keep,
)

data class BranchInfoEditState(
    /** The branch as last read; null until [BranchInfoEditModel.load] has an answer. */
    val info: BranchInfo? = null,
    val draft: BranchDraft = BranchDraft("", "", "", ""),
    /** The server says pictures cannot be changed right now (`media_complete: false`); text still saves. */
    val mediaLocked: Boolean = false,
    /** A Save is out. */
    val busy: Boolean = false,
    /** An errorRef (an API error code or a catalog key) of the load or the save. */
    val error: String? = null,
    /** The phones the last Save refused; a mark goes when its field is edited. */
    val invalidPhones: Set<BranchPhone> = emptySet(),
    /** Grows each time a Save found a bad phone, so a second press brings the first one into view again. */
    val focusTick: Int = 0,
    val pick: PickState = PickState(),
    val done: Boolean = false,
)

const val ADDRESS_MAX = 300

private fun BranchDraft.phone(which: BranchPhone) = when (which) {
    BranchPhone.Service -> service
    BranchPhone.Whatsapp -> whatsapp
}

private fun BranchInfo.phone(which: BranchPhone): String? = when (which) {
    BranchPhone.Service -> phones.customer_service?.e164
    BranchPhone.Whatsapp -> phones.whatsapp?.e164
}

/** What the typed [text] means as a phone: null is "no number"; a [Phone.Bad] cannot be sent. WhatsApp is required (ruling 13). */
private sealed interface Phone {
    data class Number(val e164: String?) : Phone
    data object Bad : Phone
}

private fun parsePhone(text: String, which: BranchPhone, stored: String?): Phone {
    val typed = text.trim()
    if (typed.isEmpty()) return if (which == BranchPhone.Whatsapp) Phone.Bad else Phone.Number(null)
    return readPhoneField(typed, stored)?.let { Phone.Number(it) } ?: Phone.Bad
}

/** Whether the typed phone says what the branch already has (so an unchanged field is not a change). */
private fun phoneUnchanged(text: String, stored: String?): Boolean =
    if (text.isBlank()) stored == null else readPhoneField(text.trim(), stored) == stored

private fun addressOk(text: String) = text.trim().length in 1..ADDRESS_MAX

/** Both addresses are 1-300 characters once trimmed. The field also stops typing at 300; this is the model's own check. */
fun BranchInfoEditState.addressesOk(): Boolean = addressOk(draft.addressHe) && addressOk(draft.addressEn)

/** Whether Save has anything to send (the button is off while it has not). */
fun BranchInfoEditState.hasChanges(): Boolean {
    val i = info ?: return false
    val d = draft
    return d.addressHe.trim() != i.address_he.trim() ||
        d.addressEn.trim() != i.address_en.trim() ||
        BranchPhone.entries.any { !phoneUnchanged(d.phone(it), i.phone(it)) } ||
        (d.background != PictureSlot.Keep && !mediaLocked)
}

/** Everything one Save sends, fixed when it is pressed so a resend after a dropped connection sends the same body. */
private class BranchSnapshot(
    val expectedVersion: Int,
    val addressHe: String,
    val addressEn: String,
    val service: String?,
    val whatsapp: String?,
    val background: PreparedFile?,
    val removeBackground: Boolean,
)

/**
 * The branch information editor (port of `BranchInfoDialog.tsx`, plan 37b): the two addresses, the three phones and the
 * background. Save sends every text field; the background key only when it changed. A new background uploads inside the write
 * ([UploadBatch] remembers a finished one), so a retry reserves only what failed and a retry after a lost answer resends the
 * same body under the same idempotency key. A conflict re-reads the branch and keeps only the fields the user changed
 * (ruling 12). It is [AutoCloseable]: [close] deletes every temp file and cancels a pick in flight; the app calls it when the
 * editor's back stack entry is released. [onSaved] gets the branch the server answered.
 */
class BranchInfoEditModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    private val prep: MediaPrep,
    private val batch: UploadBatch,
    private val onSaved: (BranchInfo) -> Unit,
    private val scope: CoroutineScope,
    private val loadSaved: suspend (mediaId: String, url: String) -> ByteArray? = { _, _ -> null },
    private val discardPick: (Uri) -> Unit = {},
) : AutoCloseable {
    private val _state = MutableStateFlow(BranchInfoEditState())
    val state: StateFlow<BranchInfoEditState> = _state.asStateFlow()

    private val answer = AtomicReference<BranchInfo?>(null)

    private val picker = PhotoPicker(
        state = _state,
        view = { it.pick },
        with = { s, p -> s.copy(pick = p) },
        prep = prep,
        scope = scope,
        discardPick = discardPick,
        purpose = PhotoPurpose.BranchBackground,
        slot = SLOT_BACKGROUND,
        ready = { it.info != null },
        canPick = { it.info != null && !it.mediaLocked && !it.busy },
        accept = ::acceptBackground,
    )

    private val write = ConfirmedWrite(
        scope,
        prepare = ::prepareSave,
        send = ::sendSave,
        onSuccess = { snapshot -> saved(snapshot) },
        onError = ::failed,
        reload = ::reread,
        onBusy = { busy -> _state.update { if (busy) it.copy(busy = true, error = null, invalidPhones = emptySet()) else it.copy(busy = false) } },
    )

    private fun edit(change: (BranchInfoEditState) -> BranchInfoEditState) {
        _state.update(change)
        write.inputsChanged()
    }

    /** Reads the branch and starts the draft from it. A second call keeps what the user changed and takes the rest from the newer branch. */
    suspend fun load() {
        try {
            val info = api.publicBranch(acting.branchId)
            // Under the picker's lock, so a pick cannot be held after the replay below has already looked for it.
            synchronized(picker.lock) { _state.update { s -> if (s.info == null) fresh(s, info) else rebase(s, info, reload = true) } }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (_state.value.info == null) _state.update { it.copy(error = errorRef(e)) }
            return
        }
        picker.replay()
    }

    private fun draftOf(info: BranchInfo, background: PictureSlot = PictureSlot.Keep) = BranchDraft(
        addressHe = info.address_he,
        addressEn = info.address_en,
        service = info.phone(BranchPhone.Service)?.let(::phoneForEditing).orEmpty(),
        whatsapp = info.phone(BranchPhone.Whatsapp)?.let(::phoneForEditing).orEmpty(),
        background = background,
    )

    private fun fresh(s: BranchInfoEditState, info: BranchInfo) =
        s.copy(info = info, error = null, mediaLocked = info.media_complete == false, draft = draftOf(info))

    /**
     * The newer [info] replaces the old one; the draft keeps only the fields the user changed against the old branch (ruling
     * 12) and takes every other field from the newer one, so a Save never sends the other side's fields back with their old
     * values. A prepared background and the error text stay.
     */
    private fun rebase(s: BranchInfoEditState, newer: BranchInfo, reload: Boolean = false): BranchInfoEditState {
        val old = s.info ?: return fresh(s, newer)
        // A reload (not the answer to a conflict) under the user's changes keeps the version they started from, so the next
        // Save meets VERSION_CONFLICT if someone saved meanwhile instead of overwriting it silently (ruling 12). A prepared
        // background counts even while the media lock hides it from Save: it is sent once a complete read lifts the lock.
        val changed = s.hasChanges() || s.draft.background != PictureSlot.Keep
        val info = if (reload && changed) newer.copy(version = old.version) else newer
        val d = s.draft
        val fresher = draftOf(info)
        fun phone(which: BranchPhone) = if (phoneUnchanged(d.phone(which), old.phone(which))) fresher.phone(which) else d.phone(which)
        return s.copy(
            info = info,
            mediaLocked = info.media_complete == false,
            draft = d.copy(
                addressHe = if (d.addressHe.trim() != old.address_he.trim()) d.addressHe else fresher.addressHe,
                addressEn = if (d.addressEn.trim() != old.address_en.trim()) d.addressEn else fresher.addressEn,
                service = phone(BranchPhone.Service),
                whatsapp = phone(BranchPhone.Whatsapp),
            ),
        )
    }

    /**
     * The branch was saved by another editor on top of this one (the gallery or location editor, D413) and answered [saved]. It
     * replaces the branch this editor started from, so the next Save here sends the version that save made instead of failing on
     * a stale one; the draft keeps the fields typed so far and takes the rest from [saved] (the same rule as a conflict). A
     * branch that is not newer than the one held, or one called before the first read, changes nothing.
     */
    fun adopt(saved: BranchInfo) {
        synchronized(picker.lock) {
            _state.update { s ->
                val held = s.info
                if (held == null || saved.version <= held.version) s else rebase(s, saved)
            }
        }
    }

    fun setAddressHe(text: String) = edit { it.copy(draft = it.draft.copy(addressHe = text)) }

    fun setAddressEn(text: String) = edit { it.copy(draft = it.draft.copy(addressEn = text)) }

    /** Types into a phone field; the field's "invalid" mark goes. */
    fun setPhone(which: BranchPhone, text: String) = edit {
        val d = it.draft
        it.copy(
            draft = when (which) {
                BranchPhone.Service -> d.copy(service = text)
                BranchPhone.Whatsapp -> d.copy(whatsapp = text)
            },
            invalidPhones = it.invalidPhones - which,
        )
    }

    // The background ------------------------------------------------------------------------------------------------

    /** The phone has no camera app to open. */
    fun noCamera() = picker.noCamera()

    /**
     * A picture was chosen or taken ([slot] must be [SLOT_BACKGROUND]). It is copied into media-prep at once (a picker grant
     * is short-lived), the capture file dropped, and the crop screen opens on the copy ([BranchInfoEditState.pick]). A pick
     * that cannot be used now is dropped; one that arrives before the branch is loaded is held and replayed.
     */
    fun picked(slot: String, uri: Uri) {
        if (slot == SLOT_BACKGROUND) picker.picked(uri) else discardPick(uri)
    }

    /** The crop was chosen ([rect]) or skipped (null, the whole picture): prepare the file and show it in the slot. */
    fun cropApplied(rect: CropRect?) = picker.cropApplied(rect)

    /** Back from the crop screen: the pick is dropped. */
    fun cropCancelled() = picker.cropCancelled()

    /** Called under the picker's lock with a prepared file; the replaced one's files go before the new one is shown. */
    private fun acceptBackground(file: PreparedFile, thumb: androidx.compose.ui.graphics.ImageBitmap?): Boolean {
        val s = _state.value
        if (s.info == null || s.mediaLocked || s.busy) return false
        discardSlot(s.draft.background)
        _state.update { it.copy(draft = it.draft.copy(background = PictureSlot.New(file, thumb))) }
        write.inputsChanged()
        return true
    }

    private fun discardSlot(slot: PictureSlot) {
        if (slot is PictureSlot.New) {
            batch.forget(slot.file)
            prep.discard(slot.file)
        }
    }

    /**
     * Crops the background again (S28): a new pick in the draft from a copy of its prepared file, the saved photo from its bytes
     * ([loadSaved]: the image cache or the network). The crop screen opens on the staged copy with no whole-picture choice
     * (see [CropRequest.recrop]); [cropApplied] puts the result in the draft and [cropCancelled] leaves the draft as it was. A
     * saved photo that cannot be fetched shows `viewer.loadFailed`. Ignored when a pick could not start now, or when the slot has
     * no picture.
     */
    fun recropBackground() = picker.recrop { s ->
        when (val slot = s.draft.background) {
            is PictureSlot.New -> suspend { withContext(NonCancellable) { prep.stage(Uri.fromFile(slot.file.file)) } }
            PictureSlot.Keep -> s.info?.background?.let { stored -> suspend { stageSaved(stored.media_id, stored.url) } }
            PictureSlot.Remove -> null
        }
    }

    private suspend fun stageSaved(mediaId: String, url: String): Prep<File> {
        val bytes = loadSaved(mediaId, url) ?: return Prep.Failed(PrepFailure.LoadFailed)
        return withContext(NonCancellable) { prep.stageBytes(bytes) }
    }

    /** Marks the stored background for removal on Save (a prepared file in the slot is dropped). */
    fun removeBackground() {
        val old = AtomicReference<PictureSlot>(PictureSlot.Keep)
        var changed = false
        synchronized(picker.lock) {
            _state.update { s ->
                old.set(s.draft.background)
                val has = s.draft.background is PictureSlot.New || (s.draft.background == PictureSlot.Keep && s.info?.background != null)
                changed = s.info != null && !s.mediaLocked && !s.busy && !s.pick.preparing && has
                if (changed) s.copy(draft = s.draft.copy(background = PictureSlot.Remove)) else s
            }
        }
        if (!changed) return
        discardSlot(old.get())
        write.inputsChanged()
    }

    // Save ----------------------------------------------------------------------------------------------------------

    /** Starts a Save. Nothing is sent with a refused address or phone, or with nothing changed. */
    fun save() {
        val s = _state.value
        if (s.info == null || s.pick.preparing || s.pick.cropping != null) return
        write.submit()
    }

    private fun prepareSave(): BranchSnapshot? {
        val s = _state.value
        val info = s.info ?: return null
        if (!s.addressesOk()) return null
        val parsed = BranchPhone.entries.associateWith { parsePhone(s.draft.phone(it), it, info.phone(it)) }
        val bad = parsed.filterValues { it is Phone.Bad }.keys
        if (bad.isNotEmpty()) {
            _state.update { it.copy(invalidPhones = bad, focusTick = it.focusTick + 1) }
            return null
        }
        if (!s.hasChanges()) return null
        fun e164(which: BranchPhone) = (parsed.getValue(which) as Phone.Number).e164
        val background = s.draft.background.takeIf { !s.mediaLocked }
        return BranchSnapshot(
            expectedVersion = info.version,
            addressHe = s.draft.addressHe.trim(),
            addressEn = s.draft.addressEn.trim(),
            service = e164(BranchPhone.Service),
            whatsapp = e164(BranchPhone.Whatsapp),
            background = (background as? PictureSlot.New)?.file,
            removeBackground = background == PictureSlot.Remove,
        )
    }

    private suspend fun sendSave(snapshot: BranchSnapshot, key: String) {
        val ids = batch.ensure(acting.role, listOfNotNull(snapshot.background))
        val body = BranchInfoBody(
            address_he = snapshot.addressHe,
            address_en = snapshot.addressEn,
            customer_service_phone_e164 = snapshot.service,
            whatsapp_phone_e164 = snapshot.whatsapp,
            background_media_id = ids.firstOrNull(),
            expected_version = snapshot.expectedVersion,
        )
        answer.set(api.saveBranchInfo(acting.branchId, acting.role, body, snapshot.removeBackground, Mutation(key)))
    }

    private fun saved(snapshot: BranchSnapshot) {
        val info = answer.getAndSet(null) ?: return
        snapshot.background?.let { batch.forget(it); prep.discard(it) }
        _state.update { it.copy(info = info, draft = draftOf(info), mediaLocked = info.media_complete == false, done = true) }
        onSaved(info)
        Feedback.show(K.BRANCH_EDIT_SAVED)
    }

    private fun failed(e: Exception) {
        _state.update { it.copy(error = if (e is UploadFailed) K.MEDIA_UPLOAD_FAILED else errorRef(e)) }
    }

    /** After a conflict: the newer branch replaces the old one; the user's changes stay. True when the read worked. */
    private suspend fun reread(): Boolean = try {
        val info = api.publicBranch(acting.branchId)
        synchronized(picker.lock) { _state.update { s -> rebase(s, info) } }
        picker.replay()
        true
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        false
    }

    // Leaving -------------------------------------------------------------------------------------------------------

    /** The editor is gone: cancels a pick in flight and deletes every temp file this editor made. Safe to call twice. */
    override fun close() {
        picker.close()
        discardSlot(_state.value.draft.background)
    }
}
