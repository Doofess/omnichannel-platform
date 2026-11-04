package dev.omni.pilot.branch.edit

import android.net.Uri
import androidx.compose.ui.graphics.ImageBitmap
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.card
import dev.omni.pilot.api.model.CardBody
import dev.omni.pilot.api.model.CardBodySocialLink
import dev.omni.pilot.api.model.SocialPlatformInput
import dev.omni.pilot.api.model.StaffCard
import dev.omni.pilot.api.saveCard
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.onboarding.errorRef
import dev.omni.pilot.strings.K
import dev.omni.pilot.ui.ConfirmedWrite
import dev.omni.pilot.ui.Feedback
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
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** One network's address in the form; [invalid] marks a row the check or the server refused, until it is edited. */
data class LinkDraft(val platform: SocialPlatformInput, val url: String, val invalid: Boolean = false)

/** What the form holds. [links] has one row per network, in [SOCIAL_PLATFORMS] order; an empty address means no link. */
data class CardDraft(
    val bio: String,
    val phoneVisible: Boolean,
    val links: List<LinkDraft>,
    val photo: PictureSlot = PictureSlot.Keep,
    val background: PictureSlot = PictureSlot.Keep,
    val reason: String = "",
)

/** A picked picture waiting for its crop: [image] is what the crop screen shows, [uri] the staged copy. */
data class CropRequest(val slot: String, val uri: Uri, val purpose: PhotoPurpose, val image: ImageBitmap)

data class CardEditState(
    /** The card as last read; null until [CardEditModel.load] has an answer. */
    val card: StaffCard? = null,
    val draft: CardDraft = CardDraft("", false, SOCIAL_PLATFORMS.map { LinkDraft(it, "") }),
    val viewer: CardViewer = CardViewer.Other,
    val mayUpload: Boolean = false,
    /** The server says pictures cannot be changed right now (`media_complete: false`); text still saves. */
    val mediaLocked: Boolean = false,
    /** A Save is out. */
    val busy: Boolean = false,
    /** A picked picture is being copied or prepared. */
    val preparing: Boolean = false,
    /** An errorRef (an API error code or a catalog key). */
    val error: String? = null,
    val reasonMissing: Boolean = false,
    val cropping: CropRequest? = null,
    val done: Boolean = false,
)

const val SLOT_PHOTO = "photo"
const val SLOT_BACKGROUND = "background"
private const val THUMB_PX = 256

/** Everything one Save sends, fixed when it is pressed so a resend after a dropped connection sends the same body. */
private class Snapshot(
    val expectedVersion: Int,
    val bio: String?,
    val clearBio: Boolean,
    val phoneVisible: Boolean?,
    val links: List<CardBodySocialLink>?,
    /** The platforms of [links], by position: a `social_links.N.url` error names N. */
    val sent: List<SocialPlatformInput>,
    val photo: PreparedFile?,
    val removePhoto: Boolean,
    val background: PreparedFile?,
    val removeBackground: Boolean,
    val reason: String?,
)

/** What differs between the draft and the card; pictures only count when this role may change them. */
private class Changes(val bio: Boolean, val phone: Boolean, val links: Boolean, val photo: PictureSlot, val background: PictureSlot) {
    val any: Boolean get() = bio || phone || links || photo != PictureSlot.Keep || background != PictureSlot.Keep
}

private fun changesOf(s: CardEditState): Changes {
    val card = s.card ?: return Changes(false, false, false, PictureSlot.Keep, PictureSlot.Keep)
    val d = s.draft
    val filled = d.links.filter { it.url.isNotBlank() }
    val before = card.social_links.map { it.platform.value to it.url }.sortedBy { it.first }
    val after = filled.map { it.platform.name to it.url.trim() }.sortedBy { it.first }
    val pictures = s.mayUpload && !s.mediaLocked
    return Changes(
        bio = d.bio.trim() != card.bio.orEmpty().trim(),
        phone = d.phoneVisible != (card.phone_visible ?: false),
        links = before != after,
        photo = d.photo.takeIf { pictures } ?: PictureSlot.Keep,
        background = d.background.takeIf { pictures } ?: PictureSlot.Keep,
    )
}

/** Whether Save has anything to send (the button is off while it has not). */
fun CardEditState.hasChanges(): Boolean = changesOf(this).any

/** The crop source copy of a pick, until it is prepared or dropped. */
private class Staged(val slot: String, val file: File, val purpose: PhotoPurpose)

/**
 * The card editor (port of `CardEditorDialog.tsx`, plan 37b). The draft keeps every field; Save sends only what changed.
 * Uploads run inside the write ([UploadBatch] remembers finished ones), so a retry after a failed upload reserves only the
 * file that failed, and a retry after a lost answer resends the same body under the same idempotency key. A conflict
 * re-reads the card and keeps the draft (ruling 12). It is [AutoCloseable]: [close] deletes the temp files of every pick
 * and cancels a pick still being copied, and the app calls it when the editor's back stack entry is released.
 *
 * [discardPick] drops a camera capture once its copy is made. [onSaved] gets the card the server answered.
 */
class CardEditModel(
    private val api: ApiClient,
    private val acting: ActingContext,
    private val staffId: String,
    private val prep: MediaPrep,
    private val batch: UploadBatch,
    private val onSaved: (StaffCard) -> Unit,
    private val scope: CoroutineScope,
    private val discardPick: (Uri) -> Unit = {},
) : AutoCloseable {
    private val _state = MutableStateFlow(
        CardEditState(
            viewer = cardViewer(acting, staffId),
            mayUpload = mayUploadCardFiles(acting.role, acting.staff),
        ),
    )
    val state: StateFlow<CardEditState> = _state.asStateFlow()

    private val answer = AtomicReference<StaffCard?>(null)

    @Volatile private var lastSent: List<SocialPlatformInput> = emptyList()
    private val lock = Any()
    private var closed = false
    private var pickJob: Job? = null
    private var staged: Staged? = null

    private val write = ConfirmedWrite(
        scope,
        prepare = ::prepareSave,
        send = ::sendSave,
        onSuccess = { snapshot -> saved(snapshot) },
        onError = ::failed,
        reload = ::reread,
        onBusy = { busy -> _state.update { if (busy) it.copy(busy = true, error = null, reasonMissing = false) else it.copy(busy = false) } },
    )

    private fun edit(change: (CardEditState) -> CardEditState) {
        _state.update(change)
        write.inputsChanged()
    }

    /** Reads the card and starts the draft from it. A second call keeps what the user changed and takes the rest from the newer card. */
    suspend fun load() {
        try {
            val card = api.card(acting.branchId, staffId, acting.role)
            _state.update { s -> if (s.card == null) fresh(s, card) else rebase(s, card) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (_state.value.card == null) _state.update { it.copy(error = errorRef(e)) }
        }
    }

    private fun fresh(s: CardEditState, card: StaffCard) = s.copy(
        card = card,
        error = null,
        mediaLocked = card.media_complete == false,
        draft = CardDraft(
            bio = card.bio.orEmpty(),
            phoneVisible = card.phone_visible ?: false,
            links = SOCIAL_PLATFORMS.map { p -> LinkDraft(p, card.social_links.firstOrNull { it.platform.value == p.name }?.url.orEmpty()) },
        ),
    )

    /**
     * The newer [card] replaces the old one; the draft keeps only the fields the user changed against the old card (ruling 12),
     * and every other field, link row included, follows the newer card, so a Save never sends the other side's fields back
     * with their old values. Prepared pictures and the reason stay.
     */
    private fun rebase(s: CardEditState, card: StaffCard): CardEditState {
        val old = s.card ?: return fresh(s, card)
        val d = s.draft
        val c = changesOf(s)
        fun linkOf(from: StaffCard, p: SocialPlatformInput) = from.social_links.firstOrNull { it.platform.value == p.name }?.url.orEmpty()
        return s.copy(
            card = card,
            mediaLocked = card.media_complete == false,
            draft = d.copy(
                bio = if (c.bio) d.bio else card.bio.orEmpty(),
                phoneVisible = if (c.phone) d.phoneVisible else card.phone_visible ?: false,
                links = d.links.map { row ->
                    if (row.url.trim() != linkOf(old, row.platform)) row else LinkDraft(row.platform, linkOf(card, row.platform))
                },
            ),
        )
    }

    fun setBio(text: String) = edit { it.copy(draft = it.draft.copy(bio = text.take(BIO_MAX))) }

    fun setReason(text: String) = edit {
        val next = text.take(REASON_MAX)
        it.copy(draft = it.draft.copy(reason = next), reasonMissing = if (next.isNotBlank()) false else it.reasonMissing)
    }

    /** The owner may set it either way; a manager only turns it off, and only while it is on (`CardEditorDialog.tsx:203,240`). */
    fun setPhoneVisible(on: Boolean) = edit {
        val allowed = when (it.viewer) {
            CardViewer.Owner -> true
            CardViewer.Manager -> !on && it.draft.phoneVisible
            CardViewer.Other -> false
        }
        if (allowed) it.copy(draft = it.draft.copy(phoneVisible = on)) else it
    }

    fun setLink(platform: SocialPlatformInput, url: String) = edit { s ->
        s.copy(draft = s.draft.copy(links = s.draft.links.map { if (it.platform == platform) LinkDraft(platform, url) else it }))
    }

    // Pictures ------------------------------------------------------------------------------------------------------

    private fun purposeOf(slot: String): PhotoPurpose? = when (slot) {
        SLOT_PHOTO -> PhotoPurpose.StaffPhoto
        SLOT_BACKGROUND -> PhotoPurpose.StaffBackground
        else -> null
    }

    private fun canChangePictures(s: CardEditState) = s.mayUpload && !s.mediaLocked && !s.busy && s.card != null

    /** The phone has no camera app to open. */
    fun noCamera() = _state.update { it.copy(error = K.MEDIA_NO_CAMERA) }

    /**
     * A picture was chosen or taken for [slot]. Its source is copied into media-prep at once (a picker grant is short-lived),
     * the capture file is dropped, and the crop screen opens on the copy ([CardEditState.cropping]). A pick that cannot be
     * used now (closed, locked, busy, or another pick still open) is dropped.
     */
    fun picked(slot: String, uri: Uri) {
        val purpose = purposeOf(slot)
        val started = synchronized(lock) {
            val s = _state.value
            if (closed || purpose == null || !canChangePictures(s) || s.preparing || s.cropping != null) {
                false
            } else {
                _state.update { it.copy(preparing = true, error = null) }
                pickJob = scope.launch { stageAndCrop(slot, uri, purpose) }
                true
            }
        }
        if (!started) discardPick(uri)
    }

    private suspend fun stageAndCrop(slot: String, uri: Uri, purpose: PhotoPurpose) {
        var file: File? = null
        var handedOver = false
        try {
            val copy = prep.stage(uri)
            discardPick(uri)
            when (copy) {
                is Prep.Failed -> return fail(copy.reason)
                is Prep.Ok -> file = copy.value
            }
            val fileUri = Uri.fromFile(file)
            val image = prep.cropPreview(fileUri) ?: return fail(PrepFailure.Unreadable)
            synchronized(lock) {
                if (closed) return
                staged = Staged(slot, file, purpose)
                handedOver = true
                _state.update { it.copy(cropping = CropRequest(slot, fileUri, purpose, image), preparing = false) }
            }
        } finally {
            discardPick(uri)
            if (!handedOver) file?.delete()
        }
    }

    private fun fail(reason: PrepFailure) {
        synchronized(lock) { if (!closed) _state.update { it.copy(error = reason.key, preparing = false) } }
    }

    /** The crop was chosen ([rect]) or skipped (null, the whole picture): prepare the file and show it in the slot. */
    fun cropApplied(rect: CropRect?) {
        synchronized(lock) {
            val pending = staged ?: return
            staged = null
            _state.update { it.copy(cropping = null, preparing = true) }
            pickJob = scope.launch {
                try {
                    when (val result = prep.photo(Uri.fromFile(pending.file), pending.purpose, rect)) {
                        is Prep.Failed -> fail(result.reason)
                        is Prep.Ok -> setNew(pending.slot, PictureSlot.New(result.value, prep.thumbnail(result.value, THUMB_PX)))
                    }
                } finally {
                    pending.file.delete()
                    synchronized(lock) { if (!closed) _state.update { it.copy(preparing = false) } }
                }
            }
        }
    }

    /** Back from the crop screen: the pick is dropped. */
    fun cropCancelled() {
        synchronized(lock) {
            dropStaged()
            _state.update { it.copy(cropping = null) }
        }
    }

    private fun dropStaged() {
        staged?.file?.delete()
        staged = null
    }

    private fun slotOf(s: CardEditState, slot: String): PictureSlot = if (slot == SLOT_PHOTO) s.draft.photo else s.draft.background

    private fun withSlot(s: CardEditState, slot: String, value: PictureSlot): CardEditState =
        s.copy(draft = if (slot == SLOT_PHOTO) s.draft.copy(photo = value) else s.draft.copy(background = value))

    /** Puts [value] in [slot]; a prepared file it replaces is dropped, and the file is dropped at once if the editor closed. */
    private fun setNew(slot: String, value: PictureSlot) {
        val old = AtomicReference<PictureSlot>(PictureSlot.Keep)
        val accepted = synchronized(lock) {
            if (closed) {
                false
            } else {
                _state.update { s -> old.set(slotOf(s, slot)); withSlot(s, slot, value) }
                true
            }
        }
        if (!accepted && value is PictureSlot.New) prep.discard(value.file)
        discardSlot(old.get())
        write.inputsChanged()
    }

    private fun discardSlot(slot: PictureSlot) {
        if (slot is PictureSlot.New) {
            batch.forget(slot.file)
            prep.discard(slot.file)
        }
    }

    /** Marks [slot]'s stored picture for removal on Save (a prepared file in it is dropped). */
    fun removePicture(slot: String) {
        if (purposeOf(slot) == null) return
        val old = AtomicReference<PictureSlot>(PictureSlot.Keep)
        var changed = false
        _state.update { s ->
            old.set(slotOf(s, slot))
            changed = canChangePictures(s) && !s.preparing
            if (changed) withSlot(s, slot, PictureSlot.Remove) else s
        }
        if (!changed) return
        discardSlot(old.get())
        write.inputsChanged()
    }

    // Save ----------------------------------------------------------------------------------------------------------

    /** Starts a Save. Nothing is sent without a reason from a manager, with a refused link, or with nothing changed. */
    fun save() {
        val s = _state.value
        if (s.card == null || s.preparing || s.cropping != null) return
        write.submit()
    }

    private fun prepareSave(): Snapshot? {
        val s = _state.value
        val card = s.card ?: return null
        val d = s.draft
        val manager = s.viewer == CardViewer.Manager
        val reason = d.reason.trim()
        if (manager && reason.isEmpty()) {
            _state.update { it.copy(reasonMissing = true) }
            return null
        }
        val filled = d.links.filter { it.url.isNotBlank() }
        if (filled.any { !linkLooksValid(it.url) }) {
            _state.update { st -> st.copy(draft = st.draft.copy(links = st.draft.links.map { it.copy(invalid = !linkLooksValid(it.url)) })) }
            return null
        }
        val c = changesOf(s)
        if (!c.any) return null
        val bio = d.bio.trim()
        val photo = c.photo
        val background = c.background
        return Snapshot(
            expectedVersion = card.version,
            bio = if (c.bio && bio.isNotEmpty()) bio else null,
            clearBio = c.bio && bio.isEmpty(),
            phoneVisible = if (c.phone) d.phoneVisible else null,
            links = if (c.links) filled.map { CardBodySocialLink(it.platform, it.url.trim()) } else null,
            sent = filled.map { it.platform },
            photo = (photo as? PictureSlot.New)?.file,
            removePhoto = photo == PictureSlot.Remove,
            background = (background as? PictureSlot.New)?.file,
            removeBackground = background == PictureSlot.Remove,
            reason = reason.takeIf { manager },
        )
    }

    private suspend fun sendSave(snapshot: Snapshot, key: String) {
        lastSent = snapshot.sent
        val ids = batch.ensure(acting.role, listOfNotNull(snapshot.photo, snapshot.background))
        var next = 0
        val photoId = snapshot.photo?.let { ids[next++] }
        val backgroundId = snapshot.background?.let { ids[next++] }
        val body = CardBody(
            bio = snapshot.bio,
            phone_visible = snapshot.phoneVisible,
            social_links = snapshot.links,
            photo_media_id = photoId,
            background_media_id = backgroundId,
            expected_version = snapshot.expectedVersion,
            reason = snapshot.reason,
        )
        val nulls = buildSet {
            if (snapshot.clearBio) add("bio")
            if (snapshot.removePhoto) add("photo_media_id")
            if (snapshot.removeBackground) add("background_media_id")
        }
        answer.set(api.saveCard(acting.branchId, staffId, acting.role, body, nulls, Mutation(key)))
    }

    private fun saved(snapshot: Snapshot) {
        val card = answer.getAndSet(null) ?: return
        listOfNotNull(snapshot.photo, snapshot.background).forEach { batch.forget(it); prep.discard(it) }
        _state.update { it.copy(card = card, done = true) }
        onSaved(card)
        Feedback.show(K.CARD_EDIT_SAVED)
    }

    private fun failed(e: Exception) {
        if (e is ApiProblem && e.code == "LINK_INVALID") {
            val marked = e.fieldErrors.mapNotNull { f ->
                LINK_FIELD.matchEntire(f.field)?.groupValues?.get(1)?.toIntOrNull()?.let { lastSent.getOrNull(it) }
            }.toSet()
            if (marked.isNotEmpty()) {
                _state.update { s -> s.copy(error = null, draft = s.draft.copy(links = s.draft.links.map { if (it.platform in marked) it.copy(invalid = true) else it })) }
                return
            }
        }
        _state.update { it.copy(error = if (e is UploadFailed) K.MEDIA_UPLOAD_FAILED else errorRef(e)) }
    }

    /** After a conflict: the new card replaces the old one; the draft stays. True when the read worked. */
    private suspend fun reread(): Boolean = try {
        val card = api.card(acting.branchId, staffId, acting.role)
        _state.update { s -> rebase(s, card) }
        true
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        false
    }

    // Leaving -------------------------------------------------------------------------------------------------------

    /** The editor is gone: cancels a pick in flight and deletes every temp file this editor made. Safe to call twice. */
    override fun close() {
        val s = synchronized(lock) {
            closed = true
            pickJob?.cancel()
            dropStaged()
            _state.value
        }
        listOf(s.draft.photo, s.draft.background).forEach { discardSlot(it) }
        _state.update { it.copy(cropping = null, preparing = false) }
    }

    private companion object {
        val LINK_FIELD = Regex("""social_links\.(\d+)\.url""")
    }
}
