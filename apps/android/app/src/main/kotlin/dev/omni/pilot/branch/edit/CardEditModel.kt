package dev.omni.pilot.branch.edit

import android.net.Uri
import androidx.compose.ui.graphics.ImageBitmap
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.card
import dev.omni.pilot.api.model.CardBody
import dev.omni.pilot.api.model.CardBodySocialLink
import dev.omni.pilot.api.model.CertificateBody
import dev.omni.pilot.api.model.CertificateDeleteBody
import dev.omni.pilot.api.model.CertificatePatchBody
import dev.omni.pilot.api.model.SocialPlatformInput
import dev.omni.pilot.api.model.StaffCard
import dev.omni.pilot.api.addCertificate
import dev.omni.pilot.api.patchCertificate
import dev.omni.pilot.api.removeCertificate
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
import dev.omni.pilot.upload.PreparedCertificate
import dev.omni.pilot.upload.PreparedFile
import dev.omni.pilot.upload.UploadBatch
import dev.omni.pilot.upload.UploadFailed
import java.io.File
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.isActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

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
data class CropRequest(val slot: String, val uri: Uri, val purpose: PhotoPurpose, val image: ImageBitmap, val recrop: Boolean = false)

/** A certificate being added: the prepared file and preview (null until the pick is ready), the title typed, and a small picture of the preview. */
data class CertificateDraft(val title: String, val prepared: PreparedCertificate?, val thumb: ImageBitmap?)

data class CardEditState(
    /** The card as last read; null until [CardEditModel.load] has an answer. */
    val card: StaffCard? = null,
    val draft: CardDraft = CardDraft("", false, SOCIAL_PLATFORMS.map { LinkDraft(it, "") }),
    val viewer: CardViewer = CardViewer.Other,
    val mayUpload: Boolean = false,
    /** The background control: the trainer, the consultant and `cards.manage`, never a receptionist or fitness manager on their own card. */
    val mayBackground: Boolean = false,
    /** The server says pictures cannot be changed right now (`media_complete: false`); text still saves. */
    val mediaLocked: Boolean = false,
    /** A Save is out. */
    val busy: Boolean = false,
    /** A picked picture is being copied or prepared. */
    val preparing: Boolean = false,
    /** An errorRef (an API error code or a catalog key). */
    val error: String? = null,
    val reasonMissing: Boolean = false,
    /**
     * Grows each time a Save, a move (up/down) or an add-certificate press found the reason missing, or a Save found a bad link,
     * so a second press brings the field into view again. A rename or remove press does not grow it: its window shows its own reason field.
     */
    val focusTick: Int = 0,
    /** Grows on each no-camera press, so a second press shows its banner again. */
    val noCameraTick: Int = 0,
    val cropping: CropRequest? = null,
    val done: Boolean = false,
    /** The certificate being added; null when none is chosen. */
    val certificateDraft: CertificateDraft? = null,
    /** A certificate write (add, move, rename or remove) is out. */
    val certBusy: Boolean = false,
    /** How many certificate writes have succeeded; a window that started a write closes when it rises. */
    val certificateWrites: Int = 0,
) {
    /** Some write is out: the editor cannot be left and its controls are off. */
    val working: Boolean get() = busy || certBusy
}

/** The most certificates a card holds, and the longest title (`profiles.ts`). */
const val CERTIFICATES_MAX = 12
const val CERTIFICATE_TITLE_MAX = 120

/** One certificate write; the press fixes it, so a resend after a dropped connection sends the same thing. */
private sealed interface CertOp {
    data class Patch(val id: String, val title: String?, val position: Int?, val version: Int, val reason: String?) : CertOp
    data class Remove(val id: String, val version: Int, val reason: String?) : CertOp
    data class Add(val title: String, val cert: PreparedCertificate, val reason: String?) : CertOp
}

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
        background = d.background.takeIf { pictures && s.mayBackground } ?: PictureSlot.Keep,
    )
}

/** Whether Save has anything to send (the button is off while it has not). */
fun CardEditState.hasChanges(): Boolean = changesOf(this).any

/** The crop source copy of a pick, until it is prepared or dropped. */
private class Staged(val slot: String, val file: File, val purpose: PhotoPurpose)

/** A pick that came back before the card was loaded: which call it was and its arguments. */
private sealed interface HeldPick {
    val uri: Uri
    data class Picture(val slot: String, override val uri: Uri) : HeldPick
    data class Certificate(override val uri: Uri, val pdf: Boolean) : HeldPick
}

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
            mayUpload = mayUploadCardFiles(acting.role, acting.staff, owner = cardViewer(acting, staffId) == CardViewer.Owner),
            mayBackground = mayUploadCardBackground(acting.role, acting.staff),
        ),
    )
    val state: StateFlow<CardEditState> = _state.asStateFlow()

    private val answer = AtomicReference<StaffCard?>(null)
    private val certAnswer = AtomicReference<StaffCard?>(null)
    @Volatile private var pendingOp: CertOp? = null
    @Volatile private var lastOp: CertOp? = null

    @Volatile private var lastSent: List<SocialPlatformInput> = emptyList()
    private val lock = Any()
    private var closed = false
    private var pickJob: Job? = null
    private var staged: Staged? = null

    /** The one pick that arrived while the card was missing; [load] and [reread] replay it once a card is in. Guarded by [lock]. */
    private var held: HeldPick? = null

    private val write = ConfirmedWrite(
        scope,
        prepare = ::prepareSave,
        send = ::sendSave,
        onSuccess = { snapshot -> saved(snapshot) },
        onError = ::failed,
        reload = ::reread,
        onBusy = { busy -> _state.update { if (busy) it.copy(busy = true, error = null, reasonMissing = false) else it.copy(busy = false) } },
    )

    /** Certificate writes: move, rename, remove and add. Each action compares the certificate's own version (ruling 11). */
    private val certWrite = ConfirmedWrite<CertOp>(
        scope,
        prepare = { pendingOp },
        send = ::sendCert,
        onSuccess = ::certSaved,
        onError = ::certFailed,
        reload = ::reread,
        onBusy = { busy -> _state.update { if (busy) it.copy(certBusy = true, error = null, reasonMissing = false) else it.copy(certBusy = false) } },
    )

    private fun edit(change: (CardEditState) -> CardEditState) {
        _state.update(change)
        write.inputsChanged()
    }

    /** Reads the card and starts the draft from it. A second call keeps what the user changed and takes the rest from the newer card. */
    suspend fun load() {
        try {
            val card = api.card(acting.branchId, staffId, acting.role)
            _state.update { s -> if (s.card == null) fresh(s, card) else rebase(s, card, reload = true) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (_state.value.card == null) _state.update { it.copy(error = errorRef(e)) }
            return
        }
        replayHeld()
    }

    /**
     * Keeps [pick] while the card is missing (a result delivered in the first composition after process death comes before the
     * network load). A pick already held is replaced and its capture dropped. False when the model is closed or has a card.
     * Call under [lock].
     */
    private fun holdLocked(pick: HeldPick, replaced: MutableList<Uri>): Boolean {
        if (closed || _state.value.card != null) return false
        held?.let { replaced += it.uri }
        held = pick
        return true
    }

    /** Runs the held pick again through its public entry point, outside [lock], now that a card is in. */
    private fun replayHeld() {
        val pick = synchronized(lock) { held.also { held = null } } ?: return
        when (pick) {
            is HeldPick.Picture -> picked(pick.slot, pick.uri)
            is HeldPick.Certificate -> certificatePicked(pick.uri, pick.pdf)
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
    private fun rebase(s: CardEditState, newer: StaffCard, reload: Boolean = false): CardEditState {
        val old = s.card ?: return fresh(s, newer)
        val d = s.draft
        val c = changesOf(s)
        // A reload (not the answer to a conflict or to a write) under the user's changes keeps the version they started from,
        // so the next Save meets VERSION_CONFLICT if someone saved meanwhile instead of overwriting it silently (ruling 12).
        // A prepared picture counts even while the media lock hides it from Save: it is sent once a complete read lifts the lock.
        val changed = c.any || d.photo != PictureSlot.Keep || d.background != PictureSlot.Keep
        val card = if (reload && changed) newer.copy(version = old.version) else newer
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

    private fun canChangePictures(s: CardEditState, slot: String) =
        s.mayUpload && (slot != SLOT_BACKGROUND || s.mayBackground) && !s.mediaLocked && !s.working && s.card != null

    /** The phone has no camera app to open. */
    fun noCamera() = _state.update { it.copy(error = K.MEDIA_NO_CAMERA, noCameraTick = it.noCameraTick + 1) }

    /**
     * A picture was chosen or taken for [slot]. Its source is copied into media-prep at once (a picker grant is short-lived),
     * the capture file is dropped, and the crop screen opens on the copy ([CardEditState.cropping]). A pick that cannot be
     * used now (closed, locked, busy, or another pick still open) is dropped.
     */
    fun picked(slot: String, uri: Uri) {
        val purpose = purposeOf(slot)
        val replaced = mutableListOf<Uri>()
        var keep = false
        val started = synchronized(lock) {
            val s = _state.value
            if (purpose != null && holdLocked(HeldPick.Picture(slot, uri), replaced)) {
                keep = true
                false
            } else if (closed || purpose == null || !canChangePictures(s, slot) || s.preparing || s.cropping != null) {
                false
            } else {
                _state.update { it.copy(preparing = true, error = null) }
                // ATOMIC: a close before the job's first line must still reach its cleanup.
                pickJob = scope.launch(start = CoroutineStart.ATOMIC) { stageAndCrop(slot, uri, purpose) }
                true
            }
        }
        replaced.forEach(discardPick)
        if (!started && !keep) discardPick(uri)
    }

    private suspend fun stageAndCrop(slot: String, uri: Uri, purpose: PhotoPurpose) {
        var file: File? = null
        var handedOver = false
        try {
            // Each step runs to its end even when the job is cancelled meanwhile (a cancelled withContext drops a finished
            // result on return), so the copy is always in `file` for the finally below to delete.
            val copy = withContext(NonCancellable) { prep.stage(uri) }
            discardPick(uri)
            when (copy) {
                is Prep.Failed -> return fail(copy.reason)
                is Prep.Ok -> file = copy.value
            }
            currentCoroutineContext().ensureActive()
            val fileUri = Uri.fromFile(file)
            val image = withContext(NonCancellable) { prep.cropPreview(fileUri) } ?: return fail(PrepFailure.Unreadable)
            currentCoroutineContext().ensureActive()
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
            pickJob = scope.launch(start = CoroutineStart.ATOMIC) {
                try {
                    // NonCancellable: a close mid-step must not drop the finished file before `setNew` can discard it.
                    when (val result = withContext(NonCancellable) { prep.photo(Uri.fromFile(pending.file), pending.purpose, rect) }) {
                        is Prep.Failed -> fail(result.reason)
                        is Prep.Ok -> {
                            val thumb = withContext(NonCancellable) { prep.thumbnail(result.value, THUMB_PX) }
                            setNew(pending.slot, PictureSlot.New(result.value, thumb))
                        }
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

    /**
     * Marks the background's stored picture for removal on Save (a prepared file in it is dropped). A staff photo is never removed
     * (D505): for it, a prepared pick is dropped and the stored photo stays.
     */
    fun removePicture(slot: String) {
        if (purposeOf(slot) == null) return
        val old = AtomicReference<PictureSlot>(PictureSlot.Keep)
        var changed = false
        _state.update { s ->
            old.set(slotOf(s, slot))
            changed = canChangePictures(s, slot) && !s.preparing
            if (changed) withSlot(s, slot, if (slot == SLOT_PHOTO) PictureSlot.Keep else PictureSlot.Remove) else s
        }
        if (!changed) return
        discardSlot(old.get())
        write.inputsChanged()
    }

    // Save ----------------------------------------------------------------------------------------------------------

    /** Starts a Save. Nothing is sent without a reason from a manager, with a refused link, or with nothing changed. */
    fun save() {
        val s = _state.value
        if (s.card == null || s.preparing || s.cropping != null || s.certBusy) return
        write.submit()
    }

    private fun prepareSave(): Snapshot? {
        val s = _state.value
        val card = s.card ?: return null
        val d = s.draft
        val manager = s.viewer == CardViewer.Manager
        val reason = d.reason.trim()
        if (manager && reason.isEmpty()) {
            _state.update { it.copy(reasonMissing = true, focusTick = it.focusTick + 1) }
            return null
        }
        val filled = d.links.filter { it.url.isNotBlank() }
        if (filled.any { !linkLooksValid(it.url) }) {
            _state.update { st -> st.copy(draft = st.draft.copy(links = st.draft.links.map { it.copy(invalid = !linkLooksValid(it.url)) }), focusTick = st.focusTick + 1) }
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
        replayHeld()
        true
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        false
    }

    // Certificates --------------------------------------------------------------------------------------------------

    /** Hides the error line (a window that opens starts without the last one). */
    fun clearError() = _state.update { it.copy(error = null, reasonMissing = false) }

    /**
     * Starts one certificate write built by [build] from the card as it is now and the manager's reason (null for an owner).
     * A manager without a reason sends nothing (`reasonMissing`). The same intent pressed again after a dropped connection
     * goes out under the same idempotency key; a different one is a new intent. [reveal] says the press is from the card or add
     * page (move, add), whose reason field is brought into view; the rename and remove windows show their own.
     */
    private fun startCert(reveal: Boolean, build: (StaffCard, String?) -> CertOp?) {
        val s = _state.value
        val card = s.card ?: return
        // Ruling 2: a role that may not upload (a receptionist owner) has the note instead of every certificate control.
        if (s.working || s.preparing || s.cropping != null || s.viewer == CardViewer.Other || !s.mayUpload) return
        val manager = s.viewer == CardViewer.Manager
        val reason = s.draft.reason.trim()
        if (manager && reason.isEmpty()) {
            _state.update { it.copy(reasonMissing = true, focusTick = if (reveal) it.focusTick + 1 else it.focusTick) }
            return
        }
        val op = build(card, reason.takeIf { manager }) ?: return
        // The flag is taken here, on the pressing thread, so a second press before the write starts finds it taken.
        val claimed = synchronized(lock) {
            val now = _state.value
            if (closed || now.working) {
                false
            } else {
                _state.update { it.copy(certBusy = true, error = null, reasonMissing = false) }
                true
            }
        }
        if (!claimed) return
        pendingOp = op
        if (op != lastOp) certWrite.inputsChanged()
        lastOp = op
        scope.launch {
            try {
                certWrite.confirm()
            } finally {
                _state.update { it.copy(certBusy = false) }
            }
        }
    }

    /** Moves certificate [id] one place earlier ([up]) or later. The first cannot go up and the last cannot go down. */
    fun moveCertificate(id: String, up: Boolean) {
        val sorted = _state.value.card?.certificates?.sortedBy { it.position } ?: return
        val i = sorted.indexOfFirst { it.id == id }
        if (i < 0 || (up && i == 0) || (!up && i == sorted.lastIndex)) return
        startCert(reveal = true) { card, reason ->
            card.certificates.firstOrNull { it.id == id }?.let { CertOp.Patch(id, null, it.position + if (up) -1 else 1, it.version, reason) }
        }
    }

    /** Renames certificate [id]; a title that is empty or longer than 120 characters (trimmed) is refused here. */
    fun renameCertificate(id: String, title: String) {
        val t = title.trim()
        if (t.isEmpty() || t.length > CERTIFICATE_TITLE_MAX) return
        startCert(reveal = false) { card, reason -> card.certificates.firstOrNull { it.id == id }?.let { CertOp.Patch(id, t, null, it.version, reason) } }
    }

    /** Removes certificate [id]; the screen asks for confirmation first. */
    fun removeCertificate(id: String) =
        startCert(reveal = false) { card, reason -> card.certificates.firstOrNull { it.id == id }?.let { CertOp.Remove(id, it.version, reason) } }

    /**
     * A certificate source was chosen ([pdf]: a PDF file, otherwise a photo from the picker or the camera). Like a picture
     * pick it is copied into media-prep at once and the capture dropped; then the file and its preview are prepared with no
     * crop (D342). The result is [CertificateDraft.prepared]; a failure is [CardEditState.error]. A pick that cannot be used
     * now (closed, no right to upload, a write out, twelve certificates already) is dropped.
     */
    fun certificatePicked(uri: Uri, pdf: Boolean) {
        val replaced = mutableListOf<Uri>()
        var keep = false
        val started = synchronized(lock) {
            val s = _state.value
            val full = (s.card?.certificates?.size ?: 0) >= CERTIFICATES_MAX
            if (holdLocked(HeldPick.Certificate(uri, pdf), replaced)) {
                keep = true
                false
            } else if (closed || s.card == null || !s.mayUpload || s.mediaLocked || s.working || s.preparing || s.cropping != null || full) {
                false
            } else {
                _state.update { it.copy(preparing = true, error = null) }
                pickJob = scope.launch(start = CoroutineStart.ATOMIC) { prepareCertificate(uri, pdf) }
                true
            }
        }
        replaced.forEach(discardPick)
        if (!started && !keep) discardPick(uri)
    }

    private suspend fun prepareCertificate(uri: Uri, pdf: Boolean) {
        var staged: File? = null
        var ready: PreparedCertificate? = null
        var accepted = false
        // A failure is shown only after the finally below has deleted the copies, so whoever sees it finds nothing left.
        var failure: PrepFailure? = null
        try {
            // Each step runs to its end even when the job is cancelled meanwhile (a cancelled withContext drops a finished
            // result on return), so what it made is always in a variable the finally below can delete.
            val copy = withContext(NonCancellable) { prep.stage(uri) }
            discardPick(uri)
            if (copy is Prep.Ok) staged = copy.value
            currentCoroutineContext().ensureActive()
            val file = when (copy) {
                is Prep.Failed -> {
                    // A PDF that cannot even be copied is "the PDF", not "the picture".
                    failure = if (pdf && copy.reason == PrepFailure.Unreadable) PrepFailure.PdfUnreadable else copy.reason
                    return
                }
                is Prep.Ok -> copy.value
            }
            val fileUri = Uri.fromFile(file)
            val made = withContext(NonCancellable) { if (pdf) prep.certificatePdf(fileUri) else prep.certificateImage(fileUri) }
            if (made is Prep.Ok) ready = made.value
            currentCoroutineContext().ensureActive()
            val done = when (made) {
                is Prep.Failed -> {
                    failure = made.reason
                    return
                }
                is Prep.Ok -> made.value
            }
            val thumb = withContext(NonCancellable) { prep.thumbnail(done.preview, THUMB_PX) }
            val live = currentCoroutineContext().isActive
            accepted = synchronized(lock) {
                if (closed || !live) {
                    false
                } else {
                    // The replaced pick's files go before the new draft is shown, so whoever sees it never finds them. Nothing
                    // can be sending them: a certificate write is refused while `preparing` is set.
                    _state.value.certificateDraft?.prepared?.let { discardCertificate(it) }
                    _state.update { s ->
                        s.copy(certificateDraft = CertificateDraft(s.certificateDraft?.title.orEmpty(), done, thumb), preparing = false)
                    }
                    true
                }
            }
            certWrite.inputsChanged()
        } finally {
            discardPick(uri)
            staged?.delete()
            if (!accepted) ready?.let { discardCertificate(it) }
            failure?.let { fail(it) }
        }
    }

    private fun discardCertificate(cert: PreparedCertificate) {
        batch.forget(cert.file)
        batch.forget(cert.preview)
        prep.discard(cert.file, cert.preview)
    }

    /** The title typed for the certificate being added (at most 120 characters). */
    fun certificateTitle(t: String) {
        _state.update { s -> s.certificateDraft?.let { s.copy(certificateDraft = it.copy(title = t.take(CERTIFICATE_TITLE_MAX))) } ?: s }
        certWrite.inputsChanged()
    }

    /** Uploads the preview, then the file, and adds the certificate. Nothing is sent without a file, a title or (for a manager) a reason. */
    fun addCertificate() {
        val d = _state.value.certificateDraft ?: return
        val ready = d.prepared ?: return
        val title = d.title.trim()
        if (title.isEmpty() || title.length > CERTIFICATE_TITLE_MAX) return
        startCert(reveal = true) { _, reason -> CertOp.Add(title, ready, reason) }
    }

    /** The add was abandoned: a pick still being prepared or held for the missing card is dropped and the prepared files are deleted. */
    fun certificateCancel() {
        var heldCertificate: HeldPick? = null
        val draft = synchronized(lock) {
            pickJob?.cancel()
            if (held is HeldPick.Certificate) heldCertificate = held.also { held = null }
            val d = _state.value.certificateDraft
            _state.update { it.copy(certificateDraft = null, preparing = false, error = null, reasonMissing = false) }
            d
        }
        draft?.prepared?.let { discardCertificate(it) }
        heldCertificate?.let { discardPick(it.uri) }
        certWrite.inputsChanged()
    }

    private suspend fun sendCert(op: CertOp, key: String) {
        val m = Mutation(key)
        val card = when (op) {
            is CertOp.Patch -> api.patchCertificate(
                acting.branchId, staffId, op.id, acting.role,
                CertificatePatchBody(title = op.title, position = op.position, expected_version = op.version, reason = op.reason), m,
            )
            is CertOp.Remove -> api.removeCertificate(
                acting.branchId, staffId, op.id, acting.role, CertificateDeleteBody(expected_version = op.version, reason = op.reason), m,
            )
            is CertOp.Add -> {
                // The preview first, then the file; a retry reserves only what failed (the batch remembers the rest).
                val ids = batch.ensure(acting.role, listOf(op.cert.preview, op.cert.file))
                api.addCertificate(
                    acting.branchId, staffId, acting.role,
                    CertificateBody(title = op.title, file_media_id = ids[1], preview_media_id = ids[0], reason = op.reason), m,
                )
            }
        }
        certAnswer.set(card)
    }

    private fun certSaved(op: CertOp) {
        val card = certAnswer.getAndSet(null) ?: return
        if (op is CertOp.Add) discardCertificate(op.cert)
        // The certificate actions replace the card; what the user is still typing or has picked stays (ruling 12). A certificate
        // write leaves the card's own version alone, so a newer version in the answer is someone else's card save: under the
        // user's changes the version they started from stays, as on a reload, and their Save meets VERSION_CONFLICT.
        _state.update { s ->
            rebase(s, card, reload = true).copy(
                error = null,
                certificateWrites = s.certificateWrites + 1,
                certificateDraft = if (op is CertOp.Add) null else s.certificateDraft,
            )
        }
        onSaved(card)
    }

    private fun certFailed(e: Exception) {
        _state.update { it.copy(error = if (e is UploadFailed) K.MEDIA_UPLOAD_FAILED else errorRef(e)) }
    }

    // Leaving -------------------------------------------------------------------------------------------------------

    /** The editor is gone: cancels a pick in flight and deletes every temp file this editor made. Safe to call twice. */
    override fun close() {
        val heldPick: HeldPick?
        val s = synchronized(lock) {
            closed = true
            pickJob?.cancel()
            dropStaged()
            heldPick = held
            held = null
            _state.value
        }
        heldPick?.let { discardPick(it.uri) }
        listOf(s.draft.photo, s.draft.background).forEach { discardSlot(it) }
        s.certificateDraft?.prepared?.let { discardCertificate(it) }
        _state.update { it.copy(cropping = null, preparing = false) }
    }

    private companion object {
        val LINK_FIELD = Regex("""social_links\.(\d+)\.url""")
    }
}
