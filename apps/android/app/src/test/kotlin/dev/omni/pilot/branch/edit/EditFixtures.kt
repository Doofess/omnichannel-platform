package dev.omni.pilot.branch.edit

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import androidx.test.core.app.ApplicationProvider
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.StaffCard
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.branch.BranchFixtures
import dev.omni.pilot.requests.RequestFixtures
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.upload.MediaPrep
import dev.omni.pilot.upload.MediaUploader
import dev.omni.pilot.upload.UploadBatch
import dev.omni.pilot.upload.discardCapture
import dev.omni.pilot.upload.storageClient
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import mockwebserver3.MockResponse
import mockwebserver3.QueueDispatcher
import mockwebserver3.RecordedRequest
import mockwebserver3.MockWebServer

/** A card's wire JSON with the owner-and-manager fields the shared fixture leaves out. */
object EditFixtures {
    fun cardPath(id: String = "s1") = BranchFixtures.cardPath(id)

    fun cardJson(
        id: String = "s1",
        bio: String? = "Hello",
        photo: Boolean = true,
        background: Boolean = true,
        links: List<Pair<String, String>> = emptyList(),
        version: Int = 3,
        phoneVisible: Boolean = false,
        mediaComplete: Boolean = true,
        certificates: List<String> = emptyList(),
    ): String {
        val base = BranchFixtures.cardJson(id = id, bio = bio, photo = photo, background = background, links = links, version = version, certificates = certificates)
        return base.dropLast(1) + ""","phone_visible":$phoneVisible,"media_complete":$mediaComplete}"""
    }

    fun cardAnswer(json: String) = BranchFixtures.cardAnswer(json)

    fun body(request: dev.omni.pilot.testing.Recorded): JsonObject = Json.parseToJsonElement(request.body).jsonObject

    /** A flat-colour JPEG, the way a camera or gallery would give one. */
    fun jpeg(w: Int = 40, h: Int = 30, color: Int = Color.rgb(200, 80, 40)): ByteArray {
        val bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        bitmap.eraseColor(color)
        val out = ByteArrayOutputStream()
        bitmap.compress(Bitmap.CompressFormat.JPEG, 90, out)
        bitmap.recycle()
        return out.toByteArray()
    }

    fun waitFor(timeoutMs: Long = 15_000, what: String = "condition", condition: () -> Boolean) {
        val end = System.currentTimeMillis() + timeoutMs
        while (!condition()) {
            if (System.currentTimeMillis() > end) throw AssertionError("timed out waiting for $what")
            Thread.sleep(5)
        }
    }
}

/**
 * Everything a card-editor test needs: the fake API, a storage server, a real [MediaPrep] over the app cache's
 * `media-prep` folder (picks come from [gallery] and [capture]), and a model over them. Needs a Robolectric runner.
 */
class EditHarness : AutoCloseable {
    val context: Context = ApplicationProvider.getApplicationContext()
    val fake = FakeApi()
    /** Small-version PUTs always succeed; every other request takes the next queued answer, so a test queues one per main file. */
    val server = MockWebServer().also {
        it.dispatcher = object : QueueDispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse =
                if (request.target.contains("-small?")) MockResponse.Builder().code(200).build() else super.dispatch(request)
        }
        it.start()
    }
    val prepDir = File(context.cacheDir, "media-prep")
    val capturesDir = File(context.cacheDir, "captures")
    val reserved = AtomicInteger()
    val saved = CopyOnWriteArrayList<StaffCard>()
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    /** While set, reading a pick waits for it (to catch a close in the middle of a copy). */
    @Volatile var gate: CountDownLatch? = null

    /** Counted down when a read reaches [gate] and starts waiting for it, so a test can close exactly then. */
    @Volatile var reading: CountDownLatch? = null

    private val sources = HashMap<Uri, ByteArray>()
    private var counter = 0

    init {
        prepDir.deleteRecursively()
        capturesDir.deleteRecursively()
        capturesDir.mkdirs()
        fake.on("POST", "/branches/b1/media-uploads") { request ->
            val n = reserved.incrementAndGet()
            val url = server.url("/storage/v1/object/upload/sign/media/f$n?token=t")
            // A picture asks for a small version too (D429); its link is served by the same fake storage.
            val small = if (request.body.contains("\"small\"")) {
                val smallUrl = server.url("/storage/v1/object/upload/sign/media/f$n-small?token=t")
                ""","small":{"media_id":"s$n","upload_url":"$smallUrl","expires_at":"2026-11-04T10:15:00.000Z"}"""
            } else ""
            Answer.ok("""{"media_id":"m$n","upload_url":"$url","expires_at":"2026-11-04T10:15:00.000Z"$small}""")
        }
    }

    val prep = MediaPrep(
        open = { uri ->
            gate?.let { waiting ->
                reading?.countDown()
                waiting.await(30, TimeUnit.SECONDS)
            }
            when {
                uri.scheme == "file" -> File(uri.path!!).inputStream()
                uri.authority?.endsWith(".captures") == true -> File(capturesDir, uri.lastPathSegment!!).inputStream()
                else -> sources[uri]?.inputStream()
            }
        },
        dir = prepDir,
        renderFirstPage = { file, width -> renderPage(file, width) },
    )

    /** What drawing page 1 of a PDF gives (null: the PDF is unreadable). Make a fresh bitmap on each call: the caller recycles it. */
    @Volatile var renderPage: (File, Int) -> Bitmap? = { _, _ -> null }

    /** A picture from the gallery picker. */
    fun gallery(bytes: ByteArray = EditFixtures.jpeg()): Uri = Uri.parse("content://media/picker/${counter++}").also { sources[it] = bytes }

    /** A camera capture: a file in `cache/captures/` and the Uri the FileProvider would give. */
    fun capture(bytes: ByteArray = EditFixtures.jpeg()): Uri {
        val name = "cap${counter++}.jpg"
        File(capturesDir, name).writeBytes(bytes)
        return Uri.parse("content://${context.packageName}.captures/$name")
    }

    fun acting(role: ActingRole, staffId: String? = "s1", vararg permissions: String) =
        ActingContext(fake.api, "b1", role, RequestFixtures.me(role, staffId, *permissions))

    fun okPut() = server.enqueue(MockResponse.Builder().code(200).build())
    fun failedPut() = server.enqueue(MockResponse.Builder().code(500).build())

    fun model(acting: ActingContext, cardStaff: String = "s1", modelScope: CoroutineScope = scope): CardEditModel = CardEditModel(
        fake.api, acting, cardStaff, prep,
        UploadBatch(MediaUploader(fake.api, storageClient(), "b1")),
        { saved += it }, modelScope,
        { discardCapture(context, it) },
    )

    fun leftovers(): List<String> =
        listOf(prepDir, capturesDir).flatMap { dir -> dir.listFiles().orEmpty().map { "${dir.name}/${it.name}" } }

    override fun close() {
        scope.cancel()
        server.close()
        prepDir.deleteRecursively()
        capturesDir.deleteRecursively()
    }
}

/** Picks [uri] for [slot] and applies no crop; returns when the prepared file is in the slot (or the pick failed). */
fun CardEditModel.pickAndKeep(slot: String, uri: Uri) {
    picked(slot, uri)
    EditFixtures.waitFor(what = "the crop screen") { state.value.cropping != null || (!state.value.preparing && state.value.error != null) }
    if (state.value.cropping != null) {
        cropApplied(null)
        EditFixtures.waitFor(what = "the prepared picture") { !state.value.preparing }
    }
}

/** Presses Save and waits for the write to finish. */
fun CardEditModel.saveAndWait() {
    save()
    EditFixtures.waitFor(what = "the save") { !state.value.busy }
}
