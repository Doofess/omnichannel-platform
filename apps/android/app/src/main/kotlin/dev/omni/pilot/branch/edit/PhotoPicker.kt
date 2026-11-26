package dev.omni.pilot.branch.edit

import android.net.Uri
import androidx.compose.ui.graphics.ImageBitmap
import dev.omni.pilot.strings.K
import dev.omni.pilot.upload.CropRect
import dev.omni.pilot.upload.MediaPrep
import dev.omni.pilot.upload.PhotoPurpose
import dev.omni.pilot.upload.Prep
import dev.omni.pilot.upload.PrepFailure
import dev.omni.pilot.upload.PreparedFile
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private const val THUMB_PX = 256

/**
 * The picture pipeline of the branch and gallery editors, one purpose each: a pick is copied into media-prep at once, the crop
 * screen opens on the copy ([PickState.cropping]), and [cropApplied] prepares the file and hands it to [accept]. It owns the
 * lessons of the card editor:
 *
 * - A pick that arrives while [ready] says the editor has no data yet (the camera or picker result is delivered in the first
 *   composition after process death, before the load returns) is held under [lock] and replayed by [replay]; a second pick
 *   replaces it and [close] discards it.
 * - Every preparation step runs [NonCancellable] and a `finally` deletes what was not accepted, so [close] mid-copy leaves
 *   nothing behind. A failure is published only from that `finally`, after the copies are deleted.
 * - A pick job starts [CoroutineStart.ATOMIC], so a cancel before it begins still reaches its cleanup.
 *
 * The editor keeps its [PickState] inside its own state [state] (read and written through [view] and [with]). Its own state
 * changes that must be atomic with a pick (its load, and [accept]) run under [lock].
 *
 * [canPick] says whether a pick may start now (not locked, not busy, room left); [accept] is called under [lock] with a
 * prepared file and thumbnail and returns whether it took them (false: the file is deleted).
 */
internal class PhotoPicker<S>(
    private val state: MutableStateFlow<S>,
    private val view: (S) -> PickState,
    private val with: (S, PickState) -> S,
    private val prep: MediaPrep,
    private val scope: CoroutineScope,
    private val discardPick: (Uri) -> Unit,
    private val purpose: PhotoPurpose,
    private val slot: String,
    private val ready: (S) -> Boolean,
    private val canPick: (S) -> Boolean,
    private val accept: (PreparedFile, ImageBitmap?) -> Boolean,
) {
    val lock = Any()
    private var closed = false
    private var pickJob: Job? = null
    private var staged: File? = null
    private var held: Uri? = null

    private fun update(change: (PickState) -> PickState) = state.update { s -> with(s, change(view(s))) }

    /** The phone has no camera app to open. */
    fun noCamera() = update { it.copy(error = K.MEDIA_NO_CAMERA, noCameraTick = it.noCameraTick + 1) }

    /** A picture was chosen or taken. A pick that cannot be used now (closed, locked, busy, full, another pick open) is dropped. */
    fun picked(uri: Uri) {
        val replaced = mutableListOf<Uri>()
        var keep = false
        val started = synchronized(lock) {
            val s = state.value
            val v = view(s)
            if (!closed && !ready(s)) {
                held?.let { replaced += it }
                held = uri
                keep = true
                false
            } else if (closed || !canPick(s) || v.preparing || v.cropping != null) {
                false
            } else {
                update { it.copy(preparing = true, error = null) }
                pickJob = scope.launch(start = CoroutineStart.ATOMIC) {
                    stageAndCrop(uri, recrop = false) { withContext(NonCancellable) { prep.stage(uri) } }
                }
                true
            }
        }
        replaced.forEach(discardPick)
        if (!started && !keep) discardPick(uri)
    }

    /**
     * Crops the picture the editor already has once more. [source] is asked under [lock] with the editor's state and gives the
     * step that makes a staged copy of that picture (null: nothing to crop); the editor's own file is never the one cropped, so
     * Back leaves it as it was and [accept] replaces it only after the new file is prepared. The step may be cancelled (a
     * download); whatever copy it made is deleted on every path, as for a pick. Ignored like a pick that cannot start.
     */
    fun recrop(source: (S) -> (suspend () -> Prep<File>)?) {
        synchronized(lock) {
            val s = state.value
            val v = view(s)
            if (closed || !ready(s) || !canPick(s) || v.preparing || v.cropping != null) return
            val stage = source(s) ?: return
            update { it.copy(preparing = true, error = null) }
            pickJob = scope.launch(start = CoroutineStart.ATOMIC) { stageAndCrop(null, recrop = true, stage) }
        }
    }

    /** The editor has its data now: run the held pick again through [picked], outside [lock]. */
    fun replay() {
        val uri = synchronized(lock) { held.also { held = null } } ?: return
        picked(uri)
    }

    private suspend fun stageAndCrop(uri: Uri?, recrop: Boolean, stage: suspend () -> Prep<File>) {
        var file: File? = null
        var handedOver = false
        // Shown only after the finally below has deleted the copy, so whoever sees it finds nothing left.
        var failure: PrepFailure? = null
        try {
            val copy = stage()
            uri?.let(discardPick)
            val copied = when (copy) {
                is Prep.Failed -> {
                    failure = copy.reason
                    return
                }

                is Prep.Ok -> copy.value
            }
            file = copied
            currentCoroutineContext().ensureActive()
            val fileUri = Uri.fromFile(copied)
            val image = withContext(NonCancellable) { prep.cropPreview(fileUri) }
            if (image == null) {
                failure = PrepFailure.Unreadable
                return
            }
            currentCoroutineContext().ensureActive()
            synchronized(lock) {
                if (closed) return
                staged = copied
                handedOver = true
                update { it.copy(cropping = CropRequest(slot, fileUri, purpose, image, recrop), preparing = false) }
            }
        } finally {
            uri?.let(discardPick)
            if (!handedOver) file?.delete()
            failure?.let { fail(it) }
        }
    }

    private fun fail(reason: PrepFailure) {
        synchronized(lock) { if (!closed) update { it.copy(error = reason.key, preparing = false) } }
    }

    /** The crop was chosen ([rect]) or skipped (null, the whole picture): prepare the file and give it to [accept]. */
    fun cropApplied(rect: CropRect?) {
        synchronized(lock) {
            val pending = staged ?: return
            staged = null
            update { it.copy(cropping = null, preparing = true) }
            pickJob = scope.launch(start = CoroutineStart.ATOMIC) { prepare(pending, rect) }
        }
    }

    private suspend fun prepare(pending: File, rect: CropRect?) {
        var made: PreparedFile? = null
        var accepted = false
        var failure: PrepFailure? = null
        try {
            when (val result = withContext(NonCancellable) { prep.photo(Uri.fromFile(pending), purpose, rect) }) {
                is Prep.Failed -> failure = result.reason
                is Prep.Ok -> made = result.value
            }
            val done = made ?: return
            val thumb = withContext(NonCancellable) { prep.thumbnail(done, THUMB_PX) }
            currentCoroutineContext().ensureActive()
            accepted = synchronized(lock) { !closed && accept(done, thumb) }
        } finally {
            pending.delete()
            if (!accepted) made?.let { prep.discard(it) }
            synchronized(lock) {
                if (!closed) update { it.copy(preparing = false, error = failure?.key ?: it.error) }
            }
        }
    }

    /** Back from the crop screen: the pick is dropped. */
    fun cropCancelled() {
        synchronized(lock) {
            dropStaged()
            update { it.copy(cropping = null) }
        }
    }

    private fun dropStaged() {
        staged?.delete()
        staged = null
    }

    /** The editor is gone: cancels a pick in flight and deletes the crop copy and a held pick. Safe to call twice. */
    fun close() {
        val heldPick = synchronized(lock) {
            closed = true
            pickJob?.cancel()
            dropStaged()
            held.also { held = null }
        }
        heldPick?.let(discardPick)
        update { it.copy(cropping = null, preparing = false) }
    }
}
