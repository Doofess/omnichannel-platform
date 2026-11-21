package dev.omni.pilot.account

import android.net.Uri
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.member
import dev.omni.pilot.api.model.MemberPhoto
import dev.omni.pilot.api.model.MemberPhotoBody
import dev.omni.pilot.api.putMyPhoto
import dev.omni.pilot.auth.IdempotentCall
import dev.omni.pilot.branch.edit.CropRequest
import dev.omni.pilot.onboarding.DetailsUploads
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.strings.K
import dev.omni.pilot.ui.Feedback
import dev.omni.pilot.upload.CropRect
import dev.omni.pilot.upload.PhotoPurpose
import dev.omni.pilot.upload.Prep
import dev.omni.pilot.upload.PrepFailure
import dev.omni.pilot.upload.PreparedFile
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** [photo] is the stored photo (null: none); [error] is an errorRef or a catalog key. */
data class MyPhotoState(
    val photo: MemberPhoto? = null,
    val cropping: CropRequest? = null,
    val preparing: Boolean = false,
    val busy: Boolean = false,
    val error: String? = null,
)

/**
 * A member's own photo in Settings (D467): choose or take, crop, prepare, upload and set at once; Remove clears it. It uses the same
 * media steps as the first-sign-in details form ([DetailsUploads]: stage, crop preview, prepare as `member_photo`, the upload batch)
 * and the same write, `PUT members/me/photo` against the member row's version, read just before the write. After a
 * `VERSION_CONFLICT` the member is read again once and the write is sent again (the file is not uploaded twice). [close] deletes the
 * temp files and cancels a pick in flight.
 */
class MyPhotoModel(
    private val api: ApiClient,
    private val branchId: String,
    private val memberId: String?,
    private val uploads: DetailsUploads,
    private val scope: CoroutineScope,
    private val calls: IdempotentCall = IdempotentCall(),
) : AutoCloseable {
    private val _state = MutableStateFlow(MyPhotoState())
    val state: StateFlow<MyPhotoState> = _state.asStateFlow()

    private val inFlight = AtomicBoolean(false)
    private val lock = Any()
    private var closed = false
    private var pickJob: Job? = null
    private var staged: File? = null

    /** Reads the member for the photo that shows; a failed read leaves the frame empty and is shown as the error. */
    suspend fun load() {
        val id = memberId ?: return
        try {
            val member = api.member(branchId, ActingRole.member, id)
            _state.update { it.copy(photo = member.photo) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _state.update { it.copy(error = errorRef(e)) }
        }
    }

    fun clearError() = _state.update { it.copy(error = null) }

    /** The phone has no camera app to open. */
    fun noCamera() = _state.update { it.copy(error = K.MEDIA_NO_CAMERA) }

    private val idle: Boolean get() = _state.value.let { !it.busy && !it.preparing && it.cropping == null }

    /** A picture was chosen or taken: copied into media-prep at once (a picker grant is short-lived), then the crop screen opens on it. */
    fun photoPicked(uri: Uri) {
        val started = synchronized(lock) {
            if (closed || !idle) {
                false
            } else {
                _state.update { it.copy(preparing = true, error = null) }
                pickJob = scope.launch { stageAndCrop(uri) }
                true
            }
        }
        if (!started) uploads.discardPick(uri)
    }

    private suspend fun stageAndCrop(uri: Uri) {
        var file: File? = null
        var handedOver = false
        try {
            val copy = uploads.prep.stage(uri)
            uploads.discardPick(uri)
            when (copy) {
                is Prep.Failed -> return fail(copy.reason)
                is Prep.Ok -> file = copy.value
            }
            val fileUri = Uri.fromFile(file)
            val image = uploads.prep.cropPreview(fileUri) ?: return fail(PrepFailure.Unreadable)
            synchronized(lock) {
                if (closed) return
                staged = file
                handedOver = true
                _state.update { it.copy(cropping = CropRequest(SLOT, fileUri, PhotoPurpose.MemberPhoto, image), preparing = false) }
            }
        } finally {
            uploads.discardPick(uri)
            if (!handedOver) file?.delete()
        }
    }

    private fun fail(reason: PrepFailure) {
        synchronized(lock) { if (!closed) _state.update { it.copy(error = reason.key, preparing = false) } }
    }

    /** The crop was chosen ([rect]) or skipped (null, the whole picture): prepare the file, upload it and set it as the photo. */
    fun cropApplied(rect: CropRect?) {
        synchronized(lock) {
            val pending = staged ?: return
            staged = null
            _state.update { it.copy(cropping = null, preparing = true) }
            pickJob = scope.launch {
                var prepared: PreparedFile? = null
                try {
                    when (val result = uploads.prep.photo(Uri.fromFile(pending), PhotoPurpose.MemberPhoto, rect)) {
                        is Prep.Failed -> fail(result.reason)
                        is Prep.Ok -> prepared = result.value
                    }
                } finally {
                    pending.delete()
                    synchronized(lock) { if (!closed) _state.update { it.copy(preparing = false) } }
                }
                if (prepared != null) write(prepared)
            }
        }
    }

    /** Back from the crop screen: the pick is dropped. */
    fun cropCancelled() {
        synchronized(lock) {
            staged?.delete()
            staged = null
            _state.update { it.copy(cropping = null) }
        }
    }

    /** Removes the stored photo. */
    fun remove() {
        if (!synchronized(lock) { !closed && idle && _state.value.photo != null }) return
        scope.launch { write(null) }
    }

    /** Uploads [file] (null: no file, the photo is removed) and sets it. At most one write runs. */
    private suspend fun write(file: PreparedFile?) {
        val id = memberId
        if (id == null || !inFlight.compareAndSet(false, true)) {
            file?.let { uploads.prep.discard(it) }
            return
        }
        _state.update { it.copy(busy = true, error = null) }
        try {
            val mediaId = file?.let { uploads.batch.ensure(ActingRole.member, listOf(it)).single() }
            for (attempt in 0..1) {
                val member = api.member(branchId, ActingRole.member, id)
                try {
                    val saved = calls.run("photo:$mediaId:${member.version}") { key ->
                        api.putMyPhoto(branchId, MemberPhotoBody(mediaId, member.version), Mutation(key))
                    }
                    _state.update { it.copy(photo = saved.photo) }
                    Feedback.show(K.FEEDBACK_SAVED)
                    return
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    if (attempt == 0 && e is ApiProblem && e.code == "VERSION_CONFLICT") continue
                    throw e
                }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _state.update { it.copy(error = errorRef(e)) }
        } finally {
            file?.let {
                uploads.batch.forget(it)
                uploads.prep.discard(it)
            }
            _state.update { it.copy(busy = false) }
            inFlight.set(false)
        }
    }

    override fun close() {
        synchronized(lock) {
            closed = true
            pickJob?.cancel()
            staged?.delete()
            staged = null
            _state.update { it.copy(cropping = null, preparing = false) }
        }
    }

    companion object {
        const val SLOT = "my-photo"
    }
}
