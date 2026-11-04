package dev.omni.pilot.branch.edit

import android.net.Uri
import androidx.compose.ui.graphics.ImageBitmap
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.model.BranchGalleryBody
import dev.omni.pilot.api.model.BranchInfo
import dev.omni.pilot.api.model.BranchInfoGallery
import dev.omni.pilot.api.publicBranch
import dev.omni.pilot.api.saveBranchGallery
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.branch.GALLERY_MAX
import dev.omni.pilot.media.ExpiryThrottle
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.strings.K
import dev.omni.pilot.ui.ConfirmedWrite
import dev.omni.pilot.ui.Feedback
import dev.omni.pilot.upload.CropRect
import dev.omni.pilot.upload.MediaPrep
import dev.omni.pilot.upload.PhotoPurpose
import dev.omni.pilot.upload.PreparedFile
import dev.omni.pilot.upload.UploadBatch
import dev.omni.pilot.upload.UploadFailed
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

const val SLOT_GALLERY = "gallery"

/** One picture of the gallery list: a stored one with its signed reference, or one added in this editor with its prepared file. */
sealed interface GalleryItem {
    /** Stable for the life of the item, for tags and list keys. */
    val key: String

    data class Existing(val ref: BranchInfoGallery) : GalleryItem {
        override val key: String get() = ref.media_id
    }

    data class New(val file: PreparedFile, val thumb: ImageBitmap?) : GalleryItem {
        override val key: String get() = file.file.name
    }
}

data class GalleryEditState(
    /** The branch as last read; null until [GalleryEditModel.load] has an answer. */
    val info: BranchInfo? = null,
    val items: List<GalleryItem> = emptyList(),
    /** The server says pictures cannot be changed right now (`media_complete: false`); the stored gallery is then unknown, so nothing may replace it. */
    val mediaLocked: Boolean = false,
    /** A Save is out. */
    val busy: Boolean = false,
    /** An errorRef (an API error code or a catalog key) of the load or the save. */
    val error: String? = null,
    val pick: PickState = PickState(),
    val done: Boolean = false,
) {
    /** No more photos can be added (the add buttons give way to `gallery.full`). */
    val full: Boolean get() = items.size >= GALLERY_MAX
}

private fun storedKeys(info: BranchInfo) = info.gallery.take(GALLERY_MAX).map { it.media_id }

/** Whether the list differs from the stored gallery (the Save button is off while it does not, and while the editor is locked). */
fun GalleryEditState.hasChanges(): Boolean {
    val i = info ?: return false
    return !mediaLocked && items.map { it.key } != storedKeys(i)
}

/** The list one Save sends, fixed when it is pressed so a resend after a dropped connection sends the same body. */
private class GallerySnapshot(val expectedVersion: Int, val items: List<GalleryItem>) {
    val files: List<PreparedFile> get() = items.filterIsInstance<GalleryItem.New>().map { it.file }
}

/**
 * The gallery editor (port of `GalleryDialog.tsx`, plan 37b ruling 14): one local list of up to eight pictures, with add (a
 * square crop), remove (no confirmation) and move earlier or later; Save uploads the new photos in list order, then sends
 * every `media_id` in order. A retry reserves only what failed ([UploadBatch]); a retry after a lost answer resends the same
 * body under the same idempotency key. A conflict keeps the user's list whole when they changed it (the list is one field).
 * [AutoCloseable] like the card editor: [close] deletes every temp file and cancels a pick in flight.
 */
class GalleryEditModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    private val prep: MediaPrep,
    private val batch: UploadBatch,
    private val onSaved: (BranchInfo) -> Unit,
    private val scope: CoroutineScope,
    clock: () -> Long,
    private val discardPick: (Uri) -> Unit = {},
) : AutoCloseable {
    private val _state = MutableStateFlow(GalleryEditState())
    val state: StateFlow<GalleryEditState> = _state.asStateFlow()

    private val answer = AtomicReference<BranchInfo?>(null)

    private val throttle = ExpiryThrottle(clock)

    /** A stored picture failed (its link probably expired): read again unless one read already happened in the last minute. */
    suspend fun onMediaExpired() {
        if (throttle.tryAcquire()) load()
    }

    private val picker = PhotoPicker(
        state = _state,
        view = { it.pick },
        with = { s, p -> s.copy(pick = p) },
        prep = prep,
        scope = scope,
        discardPick = discardPick,
        purpose = PhotoPurpose.Gallery,
        slot = SLOT_GALLERY,
        ready = { it.info != null },
        canPick = ::mayAdd,
        accept = ::acceptPhoto,
    )

    private val write = ConfirmedWrite(
        scope,
        prepare = ::prepareSave,
        send = ::sendSave,
        onSuccess = { snapshot -> saved(snapshot) },
        onError = ::failed,
        reload = ::reread,
        onBusy = { busy -> _state.update { if (busy) it.copy(busy = true, error = null) else it.copy(busy = false) } },
    )

    private fun mayAdd(s: GalleryEditState) = s.info != null && !s.mediaLocked && !s.busy && !s.full

    private fun mayEdit(s: GalleryEditState) = s.info != null && !s.mediaLocked && !s.busy

    /** Reads the branch and starts the list from it. A second call keeps the user's list if they changed it, else takes the newer one. */
    suspend fun load() {
        try {
            val info = api.publicBranch(acting.branchId)
            synchronized(picker.lock) { _state.update { s -> if (s.info == null) fresh(s, info) else rebase(s, info, reload = true) } }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (_state.value.info == null) _state.update { it.copy(error = errorRef(e)) }
            return
        }
        picker.replay()
    }

    private fun existing(info: BranchInfo): List<GalleryItem> = info.gallery.take(GALLERY_MAX).map { GalleryItem.Existing(it) }

    private fun fresh(s: GalleryEditState, info: BranchInfo) =
        s.copy(info = info, error = null, mediaLocked = info.media_complete == false, items = existing(info))

    /**
     * The newer [info] replaces the old one. The list is one field: when the user changed it (against the old branch) it stays
     * whole, with the stored pictures' signed links refreshed; otherwise it follows the newer branch. After a conflict a stored
     * picture the newer branch no longer has is dropped (another manager removed it and its link cannot be refreshed), unless
     * that branch could not sign every picture; a new one stays. A [reload] under the user's changes keeps the version the list
     * started from, so the next Save meets `VERSION_CONFLICT` instead of overwriting the other manager's save silently (ruling
     * 12); it keeps such a picture until then.
     */
    private fun rebase(s: GalleryEditState, newer: BranchInfo, reload: Boolean = false): GalleryEditState {
        val old = s.info ?: return fresh(s, newer)
        val changed = s.items.map { it.key } != storedKeys(old)
        val info = if (reload && changed) newer.copy(version = old.version) else newer
        val refs = info.gallery.associateBy { it.media_id }
        // A stored picture the newer branch lacks was removed only if the newer branch signed every picture (media_complete
        // false leaves out the ones it could not sign), and the draft takes that branch's version: after a conflict, or on a
        // reload of the version it already holds. A reload of a newer version keeps it until the Save meets the conflict.
        val dropMissing = newer.media_complete != false && (!reload || newer.version == old.version)
        val items = if (!changed) {
            existing(info)
        } else {
            s.items.mapNotNull { item ->
                when {
                    item !is GalleryItem.Existing -> item
                    else -> refs[item.key]?.let { GalleryItem.Existing(it) } ?: item.takeUnless { dropMissing }
                }
            }
        }
        return s.copy(info = info, mediaLocked = info.media_complete == false, items = items)
    }

    // The list ------------------------------------------------------------------------------------------------------

    private fun editList(change: (List<GalleryItem>) -> List<GalleryItem>?) {
        var done = false
        _state.update { s ->
            val next = if (mayEdit(s)) change(s.items) else null
            done = next != null
            if (next != null) s.copy(items = next) else s
        }
        if (done) write.inputsChanged()
    }

    private fun swap(list: List<GalleryItem>, a: Int, b: Int): List<GalleryItem>? {
        if (a !in list.indices || b !in list.indices) return null
        return list.toMutableList().also { val x = it[a]; it[a] = it[b]; it[b] = x }
    }

    /** Moves picture [i] one place earlier in the list (list order, whatever the screen direction). The first stays. */
    fun moveEarlier(i: Int) = editList { swap(it, i, i - 1) }

    /** Moves picture [i] one place later in the list. The last stays. */
    fun moveLater(i: Int) = editList { swap(it, i, i + 1) }

    /** Takes picture [i] out of the list at once, with no confirmation; a photo added here has its files deleted. */
    fun remove(i: Int) {
        val removed = AtomicReference<GalleryItem?>(null)
        editList { list ->
            removed.set(list.getOrNull(i))
            if (i in list.indices) list.toMutableList().also { it.removeAt(i) } else null
        }
        (removed.get() as? GalleryItem.New)?.let { discardNew(it) }
    }

    private fun discardNew(item: GalleryItem.New) {
        batch.forget(item.file)
        prep.discard(item.file)
    }

    // Adding --------------------------------------------------------------------------------------------------------

    /** The phone has no camera app to open. */
    fun noCamera() = picker.noCamera()

    /**
     * A photo was chosen or taken ([slot] must be [SLOT_GALLERY]). It is copied into media-prep at once, the capture dropped,
     * and the square crop opens on the copy. A pick that cannot be used now (locked, busy, eight already) is dropped; one that
     * arrives before the branch is loaded is held and replayed.
     */
    fun picked(slot: String, uri: Uri) {
        if (slot == SLOT_GALLERY) picker.picked(uri) else discardPick(uri)
    }

    /** The crop was chosen ([rect]) or skipped (null, the whole picture): prepare the file and add it to the end of the list. */
    fun cropApplied(rect: CropRect?) = picker.cropApplied(rect)

    /** Back from the crop screen: the pick is dropped. */
    fun cropCancelled() = picker.cropCancelled()

    /** Called under the picker's lock with a prepared file. */
    private fun acceptPhoto(file: PreparedFile, thumb: ImageBitmap?): Boolean {
        if (!mayAdd(_state.value)) return false
        _state.update { it.copy(items = it.items + GalleryItem.New(file, thumb)) }
        write.inputsChanged()
        return true
    }

    // Save ----------------------------------------------------------------------------------------------------------

    /** Starts a Save. Nothing is sent while the editor is locked or the list is as stored. */
    fun save() {
        val s = _state.value
        if (s.info == null || s.pick.preparing || s.pick.cropping != null) return
        write.submit()
    }

    private fun prepareSave(): GallerySnapshot? {
        val s = _state.value
        val info = s.info ?: return null
        if (s.mediaLocked || !s.hasChanges()) return null
        return GallerySnapshot(info.version, s.items)
    }

    private suspend fun sendSave(snapshot: GallerySnapshot, key: String) {
        // In list order; a finished upload is remembered, so a retry reserves only what failed.
        val uploaded = batch.ensure(acting.role, snapshot.files).iterator()
        val ids = snapshot.items.map { item ->
            when (item) {
                is GalleryItem.Existing -> item.ref.media_id
                is GalleryItem.New -> uploaded.next()
            }
        }
        answer.set(api.saveBranchGallery(acting.branchId, acting.role, BranchGalleryBody(ids, snapshot.expectedVersion), Mutation(key)))
    }

    private fun saved(snapshot: GallerySnapshot) {
        val info = answer.getAndSet(null) ?: return
        snapshot.files.forEach { batch.forget(it); prep.discard(it) }
        _state.update { it.copy(info = info, items = existing(info), mediaLocked = info.media_complete == false, done = true) }
        onSaved(info)
        Feedback.show(K.BRANCH_EDIT_SAVED)
    }

    private fun failed(e: Exception) {
        _state.update { it.copy(error = if (e is UploadFailed) K.MEDIA_UPLOAD_FAILED else errorRef(e)) }
    }

    /** After a conflict: the newer branch replaces the old one; the user's list stays. True when the read worked. */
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
        _state.value.items.filterIsInstance<GalleryItem.New>().forEach { discardNew(it) }
    }
}
