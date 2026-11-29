package dev.omni.pilot.onboarding

import android.net.Uri
import androidx.compose.runtime.saveable.Saver
import androidx.compose.ui.graphics.ImageBitmap
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.ApiClient
import dev.omni.pilot.api.ApiProblem
import dev.omni.pilot.api.Mutation
import dev.omni.pilot.api.addCertificate
import dev.omni.pilot.api.me
import dev.omni.pilot.api.localities
import dev.omni.pilot.api.member
import dev.omni.pilot.api.model.CardBody
import dev.omni.pilot.api.model.CertificateBody
import dev.omni.pilot.api.model.Gender
import dev.omni.pilot.api.model.Locality
import dev.omni.pilot.api.model.Me
import dev.omni.pilot.api.model.MemberPhotoBody
import dev.omni.pilot.api.model.Missing
import dev.omni.pilot.api.model.MyDetails
import dev.omni.pilot.api.model.MyDetailsBody
import dev.omni.pilot.api.myCard
import dev.omni.pilot.api.newIdempotencyKey
import dev.omni.pilot.api.putMyDetails
import dev.omni.pilot.api.putMyPhoto
import dev.omni.pilot.api.saveCard
import dev.omni.pilot.auth.IdempotentCall
import dev.omni.pilot.branch.edit.CERTIFICATES_MAX
import dev.omni.pilot.branch.edit.CERTIFICATE_TITLE_MAX
import dev.omni.pilot.branch.edit.CropRequest
import dev.omni.pilot.branch.edit.PhotoPicker
import dev.omni.pilot.branch.edit.PickState
import dev.omni.pilot.branch.edit.PictureSlot
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.gate.STAFF_ORDER
import dev.omni.pilot.gate.rolesAt
import dev.omni.pilot.strings.Form
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.strings.formFor
import dev.omni.pilot.ui.AddressDraft
import dev.omni.pilot.ui.Feedback
import dev.omni.pilot.ui.NamePart
import dev.omni.pilot.ui.NameParts
import dev.omni.pilot.ui.NamePartsCheck
import dev.omni.pilot.ui.NamePartsDraft
import dev.omni.pilot.ui.NamesNeed
import dev.omni.pilot.ui.birthDateFromIso
import dev.omni.pilot.ui.birthDateToIso
import dev.omni.pilot.ui.shapeBirthDate
import dev.omni.pilot.ui.PersonDetails
import dev.omni.pilot.ui.addressErrors
import dev.omni.pilot.ui.checkNameParts
import dev.omni.pilot.ui.isHe
import dev.omni.pilot.ui.splitFullName
import dev.omni.pilot.ui.toDraft
import dev.omni.pilot.ui.toValues
import dev.omni.pilot.upload.CropRect
import dev.omni.pilot.upload.MediaPrep
import dev.omni.pilot.upload.PhotoPurpose
import dev.omni.pilot.upload.Prep
import dev.omni.pilot.upload.PrepFailure
import dev.omni.pilot.upload.PreparedCertificate
import dev.omni.pilot.upload.PreparedFile
import dev.omni.pilot.upload.UploadBatch
import java.io.File
import java.time.Instant
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** What the form needs to pick, crop and upload files: media preparation, the batch that remembers finished uploads, and the camera clean-up. */
class DetailsUploads(val prep: MediaPrep, val batch: UploadBatch, val discardPick: (Uri) -> Unit = {})

/**
 * The text typed in the form, kept across process death and handed back as the model's starting draft. The picked photo and
 * the drafted certificates are files and are not kept. [accountId] is whose text it is: the saved draft outlives the process and
 * the session, so a form opened for another account ignores it. [base] ties it to the details it started from ([detailsBase]): a
 * form whose account version or served details differ ignores it.
 */
data class DetailsDraft(
    val accountId: String,
    val base: Int,
    val firstHe: String = "",
    val lastHe: String = "",
    val firstEn: String = "",
    val lastEn: String = "",
    val gender: String? = null,
    val birthDate: String = "",
    val email: String = "",
    val cityCode: Int? = null,
    val cityText: String = "",
    val street: String = "",
    val houseNumber: String = "",
) {
    companion object {
        /** For `rememberSaveable`: a map of the non-null fields. */
        val Saver: Saver<DetailsDraft, Any> = Saver(
            save = { d ->
                buildMap<String, Any> {
                    put("accountId", d.accountId)
                    put("base", d.base)
                    put("firstHe", d.firstHe); put("lastHe", d.lastHe); put("firstEn", d.firstEn); put("lastEn", d.lastEn); put("birthDate", d.birthDate)
                    put("email", d.email); put("cityText", d.cityText); put("street", d.street); put("houseNumber", d.houseNumber)
                    d.gender?.let { put("gender", it) }
                    d.cityCode?.let { put("cityCode", it) }
                }
            },
            restore = { v ->
                @Suppress("UNCHECKED_CAST")
                val m = v as Map<String, Any>
                // A draft saved without a base (an older build) is not restored: it cannot be tied to anything.
                (m["base"] as? Int)?.let { base ->
                    fun str(k: String) = m[k] as? String ?: ""
                    // A draft of the previous build holds the full names (`nameHe`, `nameEn`): each is split at its first space.
                    val old = "firstHe" !in m && "lastHe" !in m && "firstEn" !in m && "lastEn" !in m
                    val he = if (old) splitFullName(str("nameHe")) else NameParts(str("firstHe"), str("lastHe"))
                    val en = if (old) splitFullName(str("nameEn")) else NameParts(str("firstEn"), str("lastEn"))
                    DetailsDraft(
                        str("accountId"), base, he.first.orEmpty(), he.last.orEmpty(), en.first.orEmpty(), en.last.orEmpty(),
                        m["gender"] as? String, str("birthDate"), str("email"), m["cityCode"] as? Int, str("cityText"), str("street"), str("houseNumber"),
                    )
                }
            },
        )

        /**
         * [Saver] for a draft that may not exist yet. The model's draft is saved from the form's first state on, so this holds a draft
         * before anything is typed; that is harmless, because the draft is tied to the details it started from and a form whose
         * details differ ignores it.
         */
        val Optional: Saver<DetailsDraft?, Any> = Saver(
            save = { d -> d?.let { with(Saver) { androidx.compose.runtime.saveable.SaverScope { true }.save(it) } } },
            restore = { Saver.restore(it) },
        )
    }
}

/** The form's starting state for the details the server gave (none: an empty member form). */
private fun initialDetails(d: MyDetails?, lang: Lang = Lang.he) = DetailsState(
    staff = d?.kind?.name == "staff",
    names = heldNames(d).let { (he, en) -> NamePartsDraft(he.first.orEmpty(), he.last.orEmpty(), en.first.orEmpty(), en.last.orEmpty()) },
    gender = d?.gender?.name,
    birthDate = birthDateFromIso(d?.birth_date),
    email = d?.email.orEmpty(),
    address = d?.home_address.toDraft(lang),
    locked = d?.locked?.map { it.value }?.toSet().orEmpty(),
    photoRequired = d?.kind?.name == "staff" && d.missing.any { it == Missing.PHOTO },
)

private fun partsOf(first: String?, last: String?, full: String?): NameParts =
    if (first == null && last == null) splitFullName(full) else NameParts(first, last)

/** The first and last name of each language as the server holds them (Hebrew, English); an answer without parts is split from the full name. */
private fun heldNames(d: MyDetails?): Pair<NameParts, NameParts> =
    partsOf(d?.first_name_he, d?.last_name_he, d?.name_he) to partsOf(d?.first_name_en, d?.last_name_en, d?.name_en)

/**
 * A fingerprint of what the form started from: the account version and the detail values the server gave. Built from strings
 * only (no enum or object identity), so it is the same number in every process. A manager's edit of a staff member's details
 * changes these values without changing the account version.
 */
internal fun detailsBase(me: Me): Int {
    val s = initialDetails(me.details)
    // The city's code, not its name: the name changes with the language and the base must not. The full names, as before the name
    // parts, so a draft of the previous build still belongs to the details it started from.
    val a = s.address
    return listOf(me.account_version.toString(), me.details?.name_he.orEmpty(), me.details?.name_en.orEmpty(), s.gender ?: "", s.birthDate, s.email, a.cityCode?.toString() ?: "", a.street, a.houseNumber).hashCode()
}

/** A certificate waiting for the Save: its title, the prepared file and preview, and a small picture of the preview. */
data class DetailsCertificate(val title: String, val prepared: PreparedCertificate, val thumb: ImageBitmap?)

/** A certificate being added: the prepared pick (null while it is prepared) and the title typed so far. */
data class DetailsCertificateDraft(val title: String, val prepared: PreparedCertificate?, val thumb: ImageBitmap?)

/**
 * What the form holds. [names] are the four typed name parts and [nameErrors] the catalog key of the message under a part. [errors] maps a
 * field (`names` for no language at all, `gender`, `birth_date`, `email`, `city_code`, `street`, `house_number`, `photo`) to the catalog key of its
 * message. [locked] names the fields the account confirmed once (D467), a language as a whole (`name_he`, `name_en`): they show read-only and go back
 * as received. [error] is an errorRef. [form] is the Hebrew form of address the screen reads in (the chosen gender, slash until chosen).
 */
data class DetailsState(
    val staff: Boolean,
    val names: NamePartsDraft = NamePartsDraft(),
    val gender: String? = null,
    val birthDate: String = "",
    val email: String = "",
    /** A staff member's home address (D507); a member's stays empty. */
    val address: AddressDraft = AddressDraft.Empty,
    /** The government's list of localities, loaded once for this form; null while it loads or when loading failed. */
    val localities: List<Locality>? = null,
    val locked: Set<String> = emptySet(),
    /** The server still needs a staff photo before it takes the form (`me.details.missing` lists `photo`): the photo is starred and saved first. */
    val photoRequired: Boolean = false,
    val errors: Map<String, String> = emptyMap(),
    val nameErrors: Map<NamePart, String> = emptyMap(),
    val photo: PictureSlot = PictureSlot.Keep,
    val certificates: List<DetailsCertificate> = emptyList(),
    val certificateDraft: DetailsCertificateDraft? = null,
    val cropping: CropRequest? = null,
    val preparing: Boolean = false,
    val busy: Boolean = false,
    val error: String? = null,
    val photoFailed: Boolean = false,
    val done: Boolean = false,
    /** The details were written and the account was not read again yet: the form is frozen, Save only rereads (6e). */
    val saved: Boolean = false,
) {
    val form: Form get() = formFor(PersonDetails.formForGender(gender))
    fun isLocked(field: String): Boolean = field in locked
}

private const val THUMB_PX = 256
private const val EMAIL_FIELD = "email"
private const val ADDRESS_FIELD = "address"
private val FIELDS = listOf("names", "name_he", "name_en", "gender", "birth_date", "email", "city_code", "street", "house_number", "photo")

/**
 * The first-sign-in details form (D464, D465, D467, S-08). A member gives a name in one language, gender and birth date (email
 * optional); staff give both names, gender, birth date, email and home address. The rules are [PersonDetails]; the server
 * decides again. Save sends `PUT /me/details`, then the optional photo (a member's to `members/me/photo`, staff's to their own
 * card at [pilotBranchId], ruling 7) and staff's certificates; a failure after the details were saved still finishes
 * ([onDone]) with the `details.photoFailed` note. A form that opens again after the account confirmed it once only fills what is
 * empty: every field in `me.details.locked` is read-only and goes back exactly as `me.details` has it.
 *
 * [draft] is the text typed before the process died; a locked field ignores it, and so does a form opened for another account.
 * [clock] is epoch milliseconds, read in Asia/Jerusalem for "the birth date is not in the future". [close] deletes every
 * temp file this form made and cancels a pick being prepared.
 */
class DetailsFormModel(
    private val api: ApiClient,
    me: Me,
    private val pilotBranchId: String,
    private val uploads: DetailsUploads,
    private val onDone: suspend () -> Boolean,
    private val scope: CoroutineScope,
    private val clock: () -> Long = System::currentTimeMillis,
    private val calls: IdempotentCall = IdempotentCall(),
    draft: DetailsDraft? = null,
) : AutoCloseable {
    // The account as last read: its version goes back with the write and its `locked` list says what is read-only.
    private var me: Me = me
    private val details: MyDetails? get() = me.details

    private val lang: Lang = Lang.valueOf(me.language.name)
    private val _state = MutableStateFlow(withDraft(initialDetails(me.details, lang), draft))
    val state: StateFlow<DetailsState> = _state.asStateFlow()

    private val inFlight = AtomicBoolean(false)

    // The shared pick pipeline for the photo. The purpose is the one the upload is reserved under: the server allows `member_photo`
    // only for the acting role member.
    private val picker = PhotoPicker(
        state = _state,
        view = { PickState(it.preparing, it.cropping, it.error) },
        with = { s, p -> s.copy(preparing = p.preparing, cropping = p.cropping, error = p.error) },
        prep = uploads.prep,
        scope = scope,
        discardPick = uploads.discardPick,
        purpose = if (_state.value.staff) PhotoPurpose.StaffPhoto else PhotoPurpose.MemberPhoto,
        slot = SLOT,
        ready = { true },
        canPick = { !it.busy && !it.saved },
        accept = ::acceptPhoto,
    )

    // One lock for the photo pick and the certificate pick, so each sees the other's `preparing` atomically.
    private val lock = picker.lock
    private var closed = false
    private var pickJob: Job? = null

    // The pick already saved to the staff card (while the photo is required); the later file step skips it, so a retry sends no second upload.
    private var photoOnCard: PreparedFile? = null

    private fun withDraft(s: DetailsState, d: DetailsDraft?): DetailsState {
        if (d == null || d.accountId != me.account_id || d.base != detailsBase(me)) return s
        fun keep(field: String) = !s.isLocked(field)
        return s.copy(
            names = NamePartsDraft(
                firstHe = if (keep("name_he")) d.firstHe else s.names.firstHe, lastHe = if (keep("name_he")) d.lastHe else s.names.lastHe,
                firstEn = if (keep("name_en")) d.firstEn else s.names.firstEn, lastEn = if (keep("name_en")) d.lastEn else s.names.lastEn,
            ),
            gender = if (keep("gender")) d.gender else s.gender,
            birthDate = if (keep("birth_date")) d.birthDate else s.birthDate,
            email = d.email,
            address = if (s.staff) AddressDraft(d.cityCode, d.cityText, d.street, d.houseNumber) else s.address,
        )
    }

    /** The typed text as it is now, for the screen to keep. */
    fun draft(): DetailsDraft = _state.value.let { DetailsDraft(me.account_id, detailsBase(me), it.names.firstHe, it.names.lastHe, it.names.firstEn, it.names.lastEn, it.gender, it.birthDate, it.email, it.address.cityCode, it.address.cityText, it.address.street, it.address.houseNumber) }

    /** Changes a field the person may edit; a locked field and a form that is saving ignore it. The field's own error goes away. */
    private fun edit(field: String, change: (DetailsState) -> DetailsState) {
        _state.update { s ->
            if (s.isLocked(field) || s.busy || s.saved) return@update s
            val gone = when {
                field.startsWith("name") -> setOf("names")
                field == ADDRESS_FIELD -> setOf("city_code", "street", "house_number")
                else -> setOf(field)
            }
            change(s).let { it.copy(errors = it.errors - gone) }
        }
    }


    /** Types into one name part (cut to 50); a locked language ignores it. The error under that part goes away, and so does the "no language" line. */
    fun setName(part: NamePart, v: String) = edit(if (part.isHe) "name_he" else "name_en") { it.copy(names = it.names.typed(part, v), nameErrors = it.nameErrors - part) }
    fun setGender(v: String) = edit("gender") { if (v in PersonDetails.GENDERS) it.copy(gender = v) else it }
    fun setBirthDate(v: String) = edit("birth_date") { it.copy(birthDate = shapeBirthDate(v)) }
    fun setEmail(v: String) = edit(EMAIL_FIELD) { it.copy(email = v.take(PersonDetails.EMAIL_MAX + 1)) }
    fun setAddress(d: AddressDraft) = edit(ADDRESS_FIELD) { if (it.staff) it.copy(address = d) else it }

    /**
     * Reads the list of localities once for this form (staff only). A failed read leaves the address fields usable (it can still be
     * cleared) and shows the failed load as the screen's own error.
     */
    suspend fun loadLocalities() {
        if (!_state.value.staff || _state.value.localities != null) return
        try {
            val list = api.localities().localities
            _state.update { it.copy(localities = list) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            _state.update { it.copy(error = errorRef(e)) }
        }
    }

    fun clearError() = _state.update { it.copy(error = null) }

    // Photo ---------------------------------------------------------------------------------------------------------

    /** The phone has no camera app to open. */
    fun noCamera() = picker.noCamera()

    /** A picture was chosen or taken: copied into media-prep at once (a picker grant is short-lived), then the crop screen opens on it. */
    fun photoPicked(uri: Uri) = picker.picked(uri)

    /** The crop was chosen ([rect]) or skipped (null, the whole picture): prepare the file and show it in the round frame. */
    fun cropApplied(rect: CropRect?) = picker.cropApplied(rect)

    /** Back from the crop screen: the pick is dropped. */
    fun cropCancelled() = picker.cropCancelled()

    private fun fail(reason: PrepFailure) {
        synchronized(lock) { if (!closed) _state.update { it.copy(error = reason.key, preparing = false) } }
    }

    /** Puts a prepared photo in the frame (called under the picker's lock); one it replaces is deleted. */
    private fun acceptPhoto(file: PreparedFile, thumb: ImageBitmap?): Boolean {
        val old = _state.value.photo
        _state.update { it.copy(photo = PictureSlot.New(file, thumb), errors = it.errors - "photo") }
        discardSlot(old)
        return true
    }

    fun removePhoto() {
        val old = synchronized(lock) {
            val before = _state.value.photo
            _state.update { it.copy(photo = PictureSlot.Keep) }
            before
        }
        discardSlot(old)
    }

    private fun discardSlot(slot: PictureSlot) {
        if (slot is PictureSlot.New) {
            uploads.batch.forget(slot.file)
            uploads.prep.discard(slot.file)
        }
    }

    // Certificates (staff) ------------------------------------------------------------------------------------------

    /** A certificate source was chosen ([pdf]: a PDF, otherwise a photo): copied, then prepared with no crop (D342). */
    fun certificatePicked(uri: Uri, pdf: Boolean) {
        val started = synchronized(lock) {
            val s = _state.value
            if (closed || !s.staff || s.busy || s.saved || s.preparing || s.cropping != null || s.certificates.size >= CERTIFICATES_MAX) {
                false
            } else {
                _state.update { it.copy(preparing = true, error = null) }
                pickJob = scope.launch { prepareCertificate(uri, pdf) }
                true
            }
        }
        if (!started) uploads.discardPick(uri)
    }

    private suspend fun prepareCertificate(uri: Uri, pdf: Boolean) {
        var staged: File? = null
        var ready: PreparedCertificate? = null
        var accepted = false
        var failure: PrepFailure? = null
        try {
            val copy = uploads.prep.stage(uri)
            uploads.discardPick(uri)
            val file = when (copy) {
                is Prep.Failed -> {
                    failure = if (pdf && copy.reason == PrepFailure.Unreadable) PrepFailure.PdfUnreadable else copy.reason
                    return
                }
                is Prep.Ok -> copy.value.also { staged = it }
            }
            val fileUri = Uri.fromFile(file)
            val made = if (pdf) uploads.prep.certificatePdf(fileUri) else uploads.prep.certificateImage(fileUri)
            val done = when (made) {
                is Prep.Failed -> {
                    failure = made.reason
                    return
                }
                is Prep.Ok -> made.value.also { ready = it }
            }
            val thumb = uploads.prep.thumbnail(done.preview, THUMB_PX)
            accepted = synchronized(lock) {
                if (closed) {
                    false
                } else {
                    _state.value.certificateDraft?.prepared?.let { discardCertificate(it) }
                    _state.update { s -> s.copy(certificateDraft = DetailsCertificateDraft(s.certificateDraft?.title.orEmpty(), done, thumb), preparing = false) }
                    true
                }
            }
        } finally {
            uploads.discardPick(uri)
            staged?.delete()
            if (!accepted) ready?.let { discardCertificate(it) }
            failure?.let { fail(it) }
            synchronized(lock) { if (!closed) _state.update { it.copy(preparing = false) } }
        }
    }

    private fun discardCertificate(cert: PreparedCertificate) {
        uploads.batch.forget(cert.file)
        uploads.batch.forget(cert.preview)
        uploads.prep.discard(cert.file, cert.preview)
    }

    fun certificateTitle(t: String) = _state.update { s ->
        s.certificateDraft?.let { s.copy(certificateDraft = it.copy(title = t.take(CERTIFICATE_TITLE_MAX))) } ?: s
    }

    /** Moves the drafted certificate into the list; it is uploaded on Save. A draft with no file or no title is not added. */
    fun addCertificate() {
        val added = synchronized(lock) {
            val s = _state.value
            val d = s.certificateDraft ?: return
            val ready = d.prepared ?: return
            val title = d.title.trim()
            if (title.isEmpty() || title.length > CERTIFICATE_TITLE_MAX || s.certificates.size >= CERTIFICATES_MAX) return
            _state.update { it.copy(certificates = it.certificates + DetailsCertificate(title, ready, d.thumb), certificateDraft = null) }
            true
        }
        if (added) clearError()
    }

    /** The add was abandoned: the prepared files are deleted. */
    fun certificateCancel() {
        val draft = synchronized(lock) {
            pickJob?.cancel()
            val d = _state.value.certificateDraft
            _state.update { it.copy(certificateDraft = null, preparing = false, error = null) }
            d
        }
        draft?.prepared?.let { discardCertificate(it) }
    }

    fun removeCertificate(index: Int) {
        val gone = synchronized(lock) {
            val list = _state.value.certificates
            val item = list.getOrNull(index) ?: return
            _state.update { it.copy(certificates = list.filterIndexed { i, _ -> i != index }) }
            item
        }
        discardCertificate(gone.prepared)
    }

    // Save ----------------------------------------------------------------------------------------------------------

    private fun today(): String = Instant.ofEpochMilli(clock()).atZone(JerusalemTime.ZONE).toLocalDate().toString()

    /** What each field holds as it goes to the server: a locked field exactly as `me.details` has it, the others trimmed (empty is null). */
    private class Merged(val gender: String?, val birthDate: String?, val email: String?, val address: AddressDraft)

    private fun merged(s: DetailsState, d: MyDetails?): Merged {
        fun blank(v: String): String? = v.trim().ifEmpty { null }
        return Merged(
            gender = if (s.isLocked("gender")) d?.gender?.name else s.gender,
            // The field holds `DD/MM/YYYY`; the model and the body keep ISO. Text that is not a date yet is passed on as it is (it is
            // present, so not "missing"; the check below says it is invalid) and never reaches the body.
            birthDate = if (s.isLocked("birth_date")) d?.birth_date else blank(s.birthDate)?.let { birthDateToIso(it) ?: it },
            email = blank(s.email),
            // A member has no home address. City text that was typed and not picked becomes the one city it names exactly.
            address = if (s.staff) s.address.withExactCity(s.localities) else AddressDraft.Empty,
        )
    }

    /** What the form shows as wrong: [errors] by field and [nameErrors] under the name parts. */
    private class Found(val errors: Map<String, String>, val nameErrors: Map<NamePart, String>) {
        val isEmpty: Boolean get() = errors.isEmpty() && nameErrors.isEmpty()
    }

    /** The names as they are checked and sent: a locked language is exactly as `me.details` holds it (and passes as its own stored value), the others as typed. */
    private fun namesCheck(s: DetailsState, d: MyDetails?): NamePartsCheck {
        val (heldHe, heldEn) = heldNames(d)
        val lockedHe = s.isLocked("name_he")
        val lockedEn = s.isLocked("name_en")
        val draft = NamePartsDraft(
            firstHe = if (lockedHe) heldHe.first.orEmpty() else s.names.firstHe, lastHe = if (lockedHe) heldHe.last.orEmpty() else s.names.lastHe,
            firstEn = if (lockedEn) heldEn.first.orEmpty() else s.names.firstEn, lastEn = if (lockedEn) heldEn.last.orEmpty() else s.names.lastEn,
        )
        // On a first form there is no stored name to compare with, as the server checks it; a held language is its own stored value.
        return checkNameParts(draft, if (lockedHe) heldHe else null, if (lockedEn) heldEn else null, if (s.staff) NamesNeed.Both else NamesNeed.One)
    }

    private fun nameErrorsOf(check: NamePartsCheck): Map<NamePart, String> =
        NamePart.entries.mapNotNull { p -> check.errorKey(p)?.let { k -> p to k } }.toMap()

    /** The problems of [s] (empty: nothing to fix). Locked fields are never checked: they hold what the server has. */
    private fun validate(s: DetailsState): Found {
        val m = merged(s, details)
        val out = linkedMapOf<String, String>()
        // The names are checked by their parts below; this only reads gender, birth date and email.
        val missing = PersonDetails.missingDetails(
            if (s.staff) "staff" else "member",
            PersonDetails.Details("x", "x", m.gender, m.birthDate, m.email),
        )
        for (field in missing) out[field] = missingKey(field)
        val names = namesCheck(s, details)
        if (names.missing) out["names"] = K.NAMES_ONE_REQUIRED
        val birth = m.birthDate
        if (birth != null && !s.isLocked("birth_date") && !PersonDetails.isBirthDate(birth, today())) out["birth_date"] = K.DETAILS_BIRTH_DATE_INVALID
        if (m.email != null && !PersonDetails.isEmail(m.email)) out[EMAIL_FIELD] = K.DETAILS_EMAIL_INVALID
        if (s.staff) out.putAll(addressErrors(m.address, details?.home_address.toValues()))
        if (s.photoRequired && s.photo !is PictureSlot.New) out["photo"] = K.DETAILS_REQUIRED
        return Found(out, nameErrorsOf(names))
    }

    private fun missingKey(field: String) = when (field) {
        "names" -> K.NAMES_ONE_REQUIRED
        else -> K.DETAILS_REQUIRED
    }

    /** Starts a Save in the app scope. */
    fun save() {
        scope.launch { submit() }
    }

    /**
     * The Save itself; a second call while one runs does nothing. Once the details are saved (`done`) a Save writes nothing again:
     * it only asks the gate to read the account again, which is what a failed first read left undone.
     */
    suspend fun submit() {
        if (!inFlight.compareAndSet(false, true)) return
        try {
            val s = _state.value
            if (s.preparing || s.cropping != null) return
            if (s.done) {
                _state.update { it.copy(busy = true, error = null) }
                leave()
                return
            }
            val found = validate(s)
            if (!found.isEmpty) {
                _state.update { it.copy(errors = found.errors, nameErrors = found.nameErrors, error = null) }
                return
            }
            _state.update { it.copy(busy = true, errors = emptyMap(), nameErrors = emptyMap(), error = null) }
            if (s.photoRequired) {
                // The server refuses the form without a staff photo, so the photo goes onto the card first; a failure sends nothing else.
                val file = (s.photo as PictureSlot.New).file
                try {
                    savePhotoToCard(file)
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    _state.update { it.copy(error = errorRef(e)) }
                    return
                }
                photoOnCard = file
                _state.update { it.copy(photoRequired = false) }
            }
            if (!writeDetails()) return
            _state.update { it.copy(saved = true) }
            val failed = !sendFiles()
            if (failed) {
                _state.update { it.copy(photoFailed = true) }
                // The form is left at once, so the note is shown by the app's own feedback host, not by this screen.
                Feedback.show(K.DETAILS_PHOTO_FAILED)
            }
            _state.update { it.copy(done = true) }
            leave()
        } finally {
            _state.update { it.copy(busy = false) }
            inFlight.set(false)
        }
    }

    /** Asks the gate to read the account again so it leaves the form; a failed read is shown as the failed load is (`common.networkError`). */
    private suspend fun leave() {
        if (onDone()) _state.update { it.copy(saved = false) } else _state.update { it.copy(error = K.COMMON_NETWORK_ERROR) }
    }

    private fun bodyFrom(s: DetailsState): MyDetailsBody {
        val m = merged(s, details)
        val names = namesCheck(s, details)
        return MyDetailsBody(
            first_name_he = names.he.first,
            last_name_he = names.he.last,
            first_name_en = names.en.first,
            last_name_en = names.en.last,
            gender = Gender.valueOf(m.gender ?: error("gender checked before sending")),
            birth_date = m.birthDate ?: error("birth date checked before sending"),
            email = m.email,
            home_address = m.address.body(),
            expected_version = me.account_version,
        )
    }

    /**
     * `PUT /me/details`. After a `VERSION_CONFLICT` the account is read again once (its version and its locked list) and the write is sent
     * again. A `FORBIDDEN` (the form was confirmed on another device) reads it too. If the fresh account no longer requires the form it was
     * completed elsewhere: that counts as saved, with no error, and the gate leaves the form. Otherwise the fresh details (locked list
     * included) go into the form and the error shows.
     */
    private suspend fun writeDetails(): Boolean {
        for (attempt in 0..1) {
            val body = bodyFrom(_state.value)
            try {
                calls.run("details:$body") { key -> api.putMyDetails(body, Mutation(key)) }
                return true
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                val reread = e is ApiProblem && (e.code == "FORBIDDEN" || (attempt == 0 && e.code == "VERSION_CONFLICT"))
                if (reread) {
                    val fresh = try {
                        api.me()
                    } catch (ce: CancellationException) {
                        throw ce
                    } catch (_: Exception) {
                        null
                    }
                    if (fresh != null) {
                        take(fresh)
                        if (!fresh.profile_completion_required) return true
                        if (attempt == 0 && e is ApiProblem && e.code == "VERSION_CONFLICT") continue
                    }
                }
                if (e is ApiProblem && e.code == "DETAILS_INCOMPLETE") {
                    _state.update { s -> incompleteFields(s, e).let { f -> s.copy(errors = f.errors, nameErrors = f.nameErrors, error = null) } }
                } else {
                    _state.update { it.copy(error = errorRef(e)) }
                }
                return false
            }
        }
        return false
    }

    /** A newer account: its version goes back with the write, and a field it now locks shows the server's value. */
    private fun take(fresh: Me) {
        me = fresh
        val d = fresh.details ?: return
        val locked = d.locked.map { it.value }.toSet()
        _state.update { s ->
            s.copy(
                locked = locked,
                photoRequired = s.photoRequired && d.missing.any { it == Missing.PHOTO },
                names = heldNames(d).let { (he, en) ->
                    NamePartsDraft(
                        firstHe = if ("name_he" in locked) he.first.orEmpty() else s.names.firstHe, lastHe = if ("name_he" in locked) he.last.orEmpty() else s.names.lastHe,
                        firstEn = if ("name_en" in locked) en.first.orEmpty() else s.names.firstEn, lastEn = if ("name_en" in locked) en.last.orEmpty() else s.names.lastEn,
                    )
                },
                gender = if ("gender" in locked) d.gender?.name else s.gender,
                birthDate = if ("birth_date" in locked) birthDateFromIso(d.birth_date) else s.birthDate,
            )
        }
    }

    /**
     * `DETAILS_INCOMPLETE` names no field, so the fields are the ones this form's own check finds missing (the address is checked
     * again without the stored-address exemption: the server has refused it), then the ones
     * `me.details.missing` lists, then any the answer names.
     */
    private fun incompleteFields(s: DetailsState, e: ApiProblem): Found {
        val m = merged(s, details)
        val names = namesCheck(s, details)
        val localNames = Found(if (names.missing) mapOf("names" to K.NAMES_ONE_REQUIRED) else emptyMap(), nameErrorsOf(names))
        val local = PersonDetails.missingDetails(
            if (s.staff) "staff" else "member",
            PersonDetails.Details("x", "x", m.gender, m.birthDate, m.email),
        ) + (if (s.staff) PersonDetails.missingAddressFields(m.address.values()) else emptyList()) +
            (if (s.photoRequired && s.photo !is PictureSlot.New) listOf("photo") else emptyList())
        val named = e.fieldErrors.map { it.field }.filter { it in FIELDS }
        // The form's own findings first; the server's list only when this form finds nothing (a name the server calls missing is both parts of that language).
        if (local.isNotEmpty() || !localNames.isEmpty) return Found(local.associateWith { missingKey(it) } + localNames.errors, localNames.nameErrors)
        val fields = named.ifEmpty { details?.missing?.map { it.value }.orEmpty() }.ifEmpty { listOf(if (s.staff) "name_he" else "names") }
        val nameErrors = buildMap {
            for (f in fields) {
                if (f == "name_he") { put(NamePart.FirstHe, K.NAMES_FIRST_MISSING); put(NamePart.LastHe, K.NAMES_LAST_MISSING) }
                if (f == "name_en") { put(NamePart.FirstEn, K.NAMES_FIRST_MISSING); put(NamePart.LastEn, K.NAMES_LAST_MISSING) }
            }
        }
        return Found(fields.filter { it != "name_he" && it != "name_en" }.associateWith { missingKey(it) }, nameErrors)
    }

    /**
     * Puts [photo] on a staff card: the card is read, the file uploaded, then the card saved. The server asks for the photo when the
     * account acts as staff at any branch, so the branch is the app's own when the person is staff there, else the first other one
     * (not signed out) where they are; the upload is reserved at that same branch. Throws on any failure.
     */
    private suspend fun savePhotoToCard(photo: PreparedFile) {
        val at = staffBranches().firstOrNull() ?: throw IllegalStateException("no staff role")
        val card = api.myCard(at.branchId, at.role)
        val id = uploads.batch.ensure(at.role, listOf(photo), at.branchId).single()
        api.saveCard(at.branchId, at.staffId, at.role, CardBody(photo_media_id = id, expected_version = card.version), emptySet(), Mutation(newIdempotencyKey()))
    }

    private class StaffAt(val branchId: String, val staffId: String, val role: ActingRole)

    /** The branches where the person is staff with a role the app knows, not signed out of: the app's branch first, then the rest in the order `me` gives. */
    private fun staffBranches(): List<StaffAt> =
        me.branches.sortedByDescending { it.branch_id == pilotBranchId }.mapNotNull { b ->
            val role = STAFF_ORDER.firstOrNull { it in rolesAt(me, b.branch_id) }
            val staffId = b.staff_id
            if (role == null || staffId == null || b.signed_out == true) null else StaffAt(b.branch_id, staffId, role)
        }

    /** The photo, then the certificates. False when any of it failed (the details are already saved). */
    private suspend fun sendFiles(): Boolean {
        val s = _state.value
        val photo = (s.photo as? PictureSlot.New)?.file?.takeIf { it != photoOnCard }
        if (photo == null && s.certificates.isEmpty()) return true
        val branch = me.branches.firstOrNull { it.branch_id == pilotBranchId } ?: return false
        var ok = true
        suspend fun step(block: suspend () -> Unit) {
            try {
                block()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                ok = false
            }
        }
        if (!s.staff) {
            if (photo == null) return true
            step {
                val memberId = branch.member_id ?: error("no member record")
                val member = api.member(pilotBranchId, ActingRole.member, memberId)
                val id = uploads.batch.ensure(ActingRole.member, listOf(photo)).single()
                api.putMyPhoto(pilotBranchId, MemberPhotoBody(id, member.version), Mutation(newIdempotencyKey()))
            }
            return ok
        }
        val roles = rolesAt(me, pilotBranchId)
        val role = STAFF_ORDER.firstOrNull { it in roles }
        val staffId = branch.staff_id
        if (role == null || staffId == null) return false
        if (photo != null) step { savePhotoToCard(photo) }
        for (c in s.certificates) {
            step {
                // The preview first, then the file; the batch remembers what went up.
                val ids = uploads.batch.ensure(role, listOf(c.prepared.preview, c.prepared.file))
                api.addCertificate(pilotBranchId, staffId, role, CertificateBody(title = c.title, file_media_id = ids[1], preview_media_id = ids[0]), Mutation(newIdempotencyKey()))
            }
        }
        return ok
    }

    // Leaving -------------------------------------------------------------------------------------------------------

    /** The form is gone: cancels a pick in flight and deletes every temp file this form made. Safe to call twice. */
    override fun close() {
        val s = synchronized(lock) {
            closed = true
            pickJob?.cancel()
            _state.value
        }
        picker.close()
        discardSlot(_state.value.photo)
        s.certificates.forEach { discardCertificate(it.prepared) }
        s.certificateDraft?.prepared?.let { discardCertificate(it) }
        _state.update { it.copy(cropping = null, preparing = false) }
    }

    companion object {
        const val SLOT = "details-photo"
    }
}
