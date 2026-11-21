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
import dev.omni.pilot.branch.edit.PhotoPicker
import dev.omni.pilot.branch.edit.PickState
import dev.omni.pilot.onboarding.DetailsUploads
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.strings.K
import dev.omni.pilot.ui.Feedback
import dev.omni.pilot.upload.CropRect
import dev.omni.pilot.upload.PhotoPurpose
import dev.omni.pilot.upload.PreparedFile
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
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
    @Volatile private var loaded = false
    private var closed = false

    // The shared pick pipeline: a pick before the member has loaded is held and replayed by load(). A prepared file is written at once.
    private val picker = PhotoPicker(
        state = _state,
        view = { PickState(it.preparing, it.cropping, it.error) },
        with = { s, p -> s.copy(preparing = p.preparing, cropping = p.cropping, error = p.error) },
        prep = uploads.prep,
        scope = scope,
        discardPick = uploads.discardPick,
        purpose = PhotoPurpose.MemberPhoto,
        slot = SLOT,
        ready = { loaded },
        canPick = { !it.busy },
        accept = { file, _ ->
            // Claimed here, under the picker's lock and before the picker clears `preparing`, so no second pick or a removal
            // starts between this pick's end and its write. Not claimed (no member): the picker discards the file.
            // ATOMIC: the write starts even if the scope is cancelled first, so its finally discards the file and ends busy.
            val id = claim()
            if (id != null) scope.launch(start = CoroutineStart.ATOMIC) { write(id, file) }
            id != null
        },
    )

    /** Reads the member for the photo that shows; a failed read leaves the frame empty and is shown as the error. */
    suspend fun load() {
        val id = memberId
        if (id == null) {
            loaded = true
            picker.replay()
            return
        }
        try {
            val member = api.member(branchId, ActingRole.member, id)
            _state.update { it.copy(photo = member.photo) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _state.update { it.copy(error = errorRef(e)) }
        }
        // The load landed (a failed read too: the write reads the member again): a pick held until now runs.
        loaded = true
        picker.replay()
    }

    fun clearError() = _state.update { it.copy(error = null) }

    /** The phone has no camera app to open. */
    fun noCamera() = picker.noCamera()

    /** A picture was chosen or taken: copied into media-prep at once (a picker grant is short-lived), then the crop screen opens on it. */
    fun photoPicked(uri: Uri) = picker.picked(uri)

    /** The crop was chosen ([rect]) or skipped (null, the whole picture): prepare the file, upload it and set it as the photo. */
    fun cropApplied(rect: CropRect?) = picker.cropApplied(rect)

    /** Back from the crop screen: the pick is dropped. */
    fun cropCancelled() = picker.cropCancelled()

    /** Removes the stored photo. */
    fun remove() {
        // Checked and claimed under the picker's lock: from here the state is busy, so no pick starts until the removal ends.
        val id = synchronized(picker.lock) {
            val s = _state.value
            if (!closed && !s.busy && !s.preparing && s.cropping == null && s.photo != null) claim() else null
        } ?: return
        scope.launch(start = CoroutineStart.ATOMIC) { write(id, null) }
    }

    /** Marks a write as running (busy) unless one already is or there is no member; called under the picker's lock. */
    private fun claim(): String? {
        val id = memberId ?: return null
        if (!inFlight.compareAndSet(false, true)) return null
        _state.update { it.copy(busy = true, error = null) }
        return id
    }

    /** Uploads [file] (null: no file, the photo is removed) and sets it, after [claim]; its finally ends the claim. */
    private suspend fun write(id: String, file: PreparedFile?) {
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
        synchronized(picker.lock) { closed = true }
        picker.close()
    }

    companion object {
        const val SLOT = "my-photo"
    }
}
