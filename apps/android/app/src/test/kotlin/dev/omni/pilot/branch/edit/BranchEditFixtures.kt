package dev.omni.pilot.branch.edit

import android.net.Uri
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.OmniJson
import dev.omni.pilot.api.model.BranchInfo
import dev.omni.pilot.api.model.BranchInfoGallery
import dev.omni.pilot.api.model.BranchInfoGalleryContentType
import dev.omni.pilot.api.model.BranchInfoLocation
import dev.omni.pilot.api.model.BranchInfoPhones
import dev.omni.pilot.api.model.BranchInfoPhonesCustomerService
import dev.omni.pilot.api.model.BranchInfoPhonesWhatsapp
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.branch.BranchFixtures
import dev.omni.pilot.staff.rolePermissions
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.upload.MediaUploader
import dev.omni.pilot.upload.UploadBatch
import dev.omni.pilot.upload.discardCapture
import dev.omni.pilot.upload.storageClient
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.serialization.json.Json

/** Synthetic branch data for the branch and gallery editors: a full wire answer with phones, a background, a gallery, a version and the media flag. */
object BranchEditFixtures {
    const val READ = BranchFixtures.PATH
    const val INFO = "/branches/b1/branch-info"
    const val GALLERY = "/branches/b1/branch-info/gallery"
    const val LOCATION = "/branches/b1/branch-info/location"

    private val wire = Json(OmniJson.json) {
        explicitNulls = true
        encodeDefaults = true
    }

    fun info(
        version: Int = 1,
        mediaComplete: Boolean = true,
        background: Boolean = true,
        gallery: List<String> = listOf("e1", "e2"),
        service: String? = "+97238888888",
        whatsapp: String? = "+972501234567",
        addressHe: String = "רחוב הבדיקה 1",
        addressEn: String = "1 Test St",
        location: BranchInfoLocation? = null,
    ): BranchInfo = BranchFixtures.info(background = background, gallery = 0, mediaComplete = mediaComplete).copy(
        version = version,
        address_he = addressHe,
        address_en = addressEn,
        location = location,
        phones = BranchInfoPhones(
            customer_service = service?.let { BranchInfoPhonesCustomerService(it, "tel:$it", "https://wa.me/${it.removePrefix("+")}") },
            whatsapp = whatsapp?.let { BranchInfoPhonesWhatsapp(it, "tel:$it", "https://wa.me/${it.removePrefix("+")}") },
        ),
        gallery = gallery.map { BranchInfoGallery(it, "https://x.test/$it", "2026-11-04T10:00:00Z", BranchInfoGalleryContentType.IMAGE_JPEG, 10) },
    )

    fun answer(info: BranchInfo) = Answer.ok("""{"branch":${wire.encodeToString(BranchInfo.serializer(), info)}}""")
}

/** The branch and gallery editors over an [EditHarness], with the branches they reported saved. */
class BranchKit(val h: EditHarness) {
    val saved = CopyOnWriteArrayList<BranchInfo>()

    /** The clock the gallery model's expiry throttle reads (milliseconds). */
    @Volatile var now = 1_000_000L

    /** A manager: `branch.hours_and_info` as the real permission matrix grants it. */
    fun manager(role: ActingRole = ActingRole.manager): ActingContext = h.acting(role, "s9", *rolePermissions(role).toTypedArray())

    private fun batch() = UploadBatch(MediaUploader(h.fake.api, storageClient(), "b1"))

    /** What the saved background's download answers (null: it failed); a test may replace it. The calls are kept in [savedLoads] as `mediaId url`. */
    @Volatile var savedPhoto: suspend (mediaId: String, url: String) -> ByteArray? = { _, _ -> EditFixtures.jpeg(200, 80) }
    val savedLoads = CopyOnWriteArrayList<String>()

    fun infoModel(acting: ActingContext = manager()) = BranchInfoEditModel(
        h.fake.api, acting, h.prep, batch(), { saved += it }, h.scope,
        loadSaved = { id, url -> savedLoads += "$id $url"; savedPhoto(id, url) },
        discardPick = { discardCapture(h.context, it) },
    )

    fun locationModel(acting: ActingContext = manager()) = LocationEditModel(h.fake.api, acting, { saved += it }, h.scope)

    fun galleryModel(acting: ActingContext = manager()) =
        GalleryEditModel(h.fake.api, acting, h.prep, batch(), { saved += it }, h.scope, { now }) { discardCapture(h.context, it) }

    /** A model that has read [info]. */
    fun loadedInfo(info: BranchInfo = BranchEditFixtures.info()): BranchInfoEditModel {
        h.fake.on("GET", BranchEditFixtures.READ, BranchEditFixtures.answer(info))
        return infoModel().also { kotlinx.coroutines.runBlocking { it.load() } }
    }

    fun loadedLocation(info: BranchInfo = BranchEditFixtures.info()): LocationEditModel {
        h.fake.on("GET", BranchEditFixtures.READ, BranchEditFixtures.answer(info))
        return locationModel().also { kotlinx.coroutines.runBlocking { it.load() } }
    }

    fun loadedGallery(info: BranchInfo = BranchEditFixtures.info()): GalleryEditModel {
        h.fake.on("GET", BranchEditFixtures.READ, BranchEditFixtures.answer(info))
        return galleryModel().also { kotlinx.coroutines.runBlocking { it.load() } }
    }
}

/** Picks [uri] for the background, applies no crop and returns when the prepared file is in the slot (or the pick failed). */
fun BranchInfoEditModel.pickAndKeep(uri: Uri) {
    picked(SLOT_BACKGROUND, uri)
    EditFixtures.waitFor(what = "the crop screen") { state.value.pick.cropping != null || (!state.value.pick.preparing && state.value.pick.error != null) }
    if (state.value.pick.cropping != null) {
        cropApplied(null)
        EditFixtures.waitFor(what = "the prepared picture") { !state.value.pick.preparing }
    }
}

fun BranchInfoEditModel.saveAndWait() {
    save()
    EditFixtures.waitFor(what = "the save") { !state.value.busy }
}

/** Adds [uri] to the gallery, applies no crop and returns when the new item is in the list (or the pick failed). */
fun GalleryEditModel.pickAndKeep(uri: Uri) {
    picked(SLOT_GALLERY, uri)
    EditFixtures.waitFor(what = "the crop screen") { state.value.pick.cropping != null || (!state.value.pick.preparing && state.value.pick.error != null) }
    if (state.value.pick.cropping != null) {
        cropApplied(null)
        EditFixtures.waitFor(what = "the prepared picture") { !state.value.pick.preparing }
    }
}

fun GalleryEditModel.saveAndWait() {
    save()
    EditFixtures.waitFor(what = "the save") { !state.value.busy }
}

fun LocationEditModel.saveAndWait() {
    save()
    EditFixtures.waitFor(what = "the save") { !state.value.busy }
}

fun LocationEditModel.removeAndWait() {
    removePin()
    EditFixtures.waitFor(what = "the remove") { !state.value.busy }
}
