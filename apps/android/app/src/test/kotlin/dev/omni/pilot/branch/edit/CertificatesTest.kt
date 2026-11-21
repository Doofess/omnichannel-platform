package dev.omni.pilot.branch.edit

import android.graphics.Bitmap
import android.graphics.Color
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.branch.BranchFixtures
import dev.omni.pilot.branch.edit.EditFixtures.body
import dev.omni.pilot.branch.edit.EditFixtures.cardAnswer
import dev.omni.pilot.branch.edit.EditFixtures.cardJson
import dev.omni.pilot.branch.edit.EditFixtures.cardPath
import dev.omni.pilot.branch.edit.EditFixtures.waitFor
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35])
class CertificatesTest {
    private lateinit var h: EditHarness

    @Before fun start() { h = EditHarness() }
    @After fun stop() { h.close() }

    private fun cert(id: String, position: Int, version: Int) = BranchFixtures.certificate(id, "Title $id", position = position, version = version)

    /** Three certificates; the card is at version 3 and each certificate has its own version. */
    private fun three() = cardJson(certificates = listOf(cert("c1", 1, 5), cert("c2", 2, 7), cert("c3", 3, 9)))

    private fun certPath(id: String, suffix: String = "") = cardPath() + "/certificates/$id" + suffix
    private val certsPath get() = cardPath() + "/certificates"

    private fun owner(json: String = three()): CardEditModel {
        h.fake.on("GET", cardPath(), cardAnswer(json))
        return h.model(h.acting(ActingRole.trainer, "s1")).also { runBlocking { it.load() } }
    }

    private fun manager(json: String = three()): CardEditModel {
        h.fake.on("GET", cardPath(), cardAnswer(json))
        return h.model(h.acting(ActingRole.vice_manager, "s9", "cards.manage")).also { runBlocking { it.load() } }
    }

    private fun CardEditModel.idle() = waitFor(what = "the certificate write") { !state.value.certBusy && !state.value.preparing }

    private fun page(): Bitmap = Bitmap.createBitmap(60, 80, Bitmap.Config.ARGB_8888).also { it.eraseColor(Color.WHITE) }

    /** The answer of a certificate write: the card with [json] as certificate list. */
    private fun answerWith(vararg certs: String, version: Int = 4) = cardAnswer(cardJson(version = version, certificates = certs.toList()))

    // Move ------------------------------------------------------------------------------------------------------------

    @Test fun `moving the middle certificate up sends position 1 and that certificate's own version`() {
        val m = owner()
        h.fake.on("PATCH", certPath("c2"), answerWith(cert("c2", 1, 8), cert("c1", 2, 6), cert("c3", 3, 9)))
        m.moveCertificate("c2", up = true)
        m.idle()
        val sent = body(h.fake.requestsTo("PATCH", certPath("c2")).single())
        assertEquals(setOf("position", "expected_version"), sent.keys)
        assertEquals(JsonPrimitive(1), sent["position"])
        assertEquals("the certificate's version, not the card's 3", JsonPrimitive(7), sent["expected_version"])
        assertEquals(1, h.saved.size)
        assertEquals(4, h.saved.single().version)
        assertEquals("c2", m.state.value.card!!.certificates.minBy { it.position }.id)
    }

    @Test fun `moving down sends position plus one`() {
        val m = owner()
        h.fake.on("PATCH", certPath("c2"), answerWith(cert("c1", 1, 5), cert("c3", 2, 10), cert("c2", 3, 8)))
        m.moveCertificate("c2", up = false)
        m.idle()
        assertEquals(JsonPrimitive(3), body(h.fake.requestsTo("PATCH", certPath("c2")).single())["position"])
    }

    @Test fun `up on the first and down on the last send nothing`() {
        val m = owner()
        m.moveCertificate("c1", up = true)
        m.moveCertificate("c3", up = false)
        m.moveCertificate("nope", up = true)
        m.idle()
        assertTrue(h.fake.requests.none { it.method == "PATCH" })
    }

    // Rename ----------------------------------------------------------------------------------------------------------

    @Test fun `an empty or a 121 character title is refused locally`() {
        val m = owner()
        m.renameCertificate("c2", "   ")
        m.renameCertificate("c2", "x".repeat(121))
        m.idle()
        assertTrue(h.fake.requests.none { it.method == "PATCH" })
    }

    @Test fun `a trimmed title of 120 characters is sent with the certificate's version`() {
        val m = owner()
        h.fake.on("PATCH", certPath("c2"), answerWith(cert("c1", 1, 5), cert("c2", 2, 8), cert("c3", 3, 9)))
        m.renameCertificate("c2", "  " + "x".repeat(120) + " ")
        m.idle()
        val sent = body(h.fake.requestsTo("PATCH", certPath("c2")).single())
        assertEquals(JsonPrimitive("x".repeat(120)), sent["title"])
        assertEquals(JsonPrimitive(7), sent["expected_version"])
        assertFalse(sent.containsKey("position"))
    }

    // Remove ----------------------------------------------------------------------------------------------------------

    @Test fun `remove posts the certificate's version to the remove path`() {
        val m = owner()
        h.fake.on("POST", certPath("c2", "/remove"), answerWith(cert("c1", 1, 5), cert("c3", 2, 10)))
        m.removeCertificate("c2")
        m.idle()
        val sent = body(h.fake.requestsTo("POST", certPath("c2", "/remove")).single())
        assertEquals(setOf("expected_version"), sent.keys)
        assertEquals(JsonPrimitive(7), sent["expected_version"])
        assertEquals(2, m.state.value.card!!.certificates.size)
    }

    // A manager -------------------------------------------------------------------------------------------------------

    @Test fun `a manager without a reason sends nothing and the reason is marked missing`() {
        val m = manager()
        m.moveCertificate("c2", up = true)
        assertTrue(m.state.value.reasonMissing)
        m.setReason("")
        m.renameCertificate("c2", "New")
        assertTrue(m.state.value.reasonMissing)
        m.removeCertificate("c2")
        m.idle()
        assertTrue(h.fake.requests.none { it.method == "PATCH" || (it.method == "POST" && it.path.contains("certificates")) })
    }

    @Test fun `a manager's reason goes with every certificate action`() {
        val m = manager()
        m.setReason("  Wrong name  ")
        h.fake.on("PATCH", certPath("c2"), answerWith(cert("c1", 1, 5), cert("c2", 2, 8), cert("c3", 3, 9)))
        h.fake.on("POST", certPath("c3", "/remove"), answerWith(cert("c1", 1, 5), cert("c2", 2, 8)))
        m.moveCertificate("c2", up = true)
        m.idle()
        m.renameCertificate("c2", "Other")
        m.idle()
        m.removeCertificate("c3")
        m.idle()
        val bodies = h.fake.requestsTo("PATCH", certPath("c2")).map { body(it) } + h.fake.requestsTo("POST", certPath("c3", "/remove")).map { body(it) }
        assertEquals(3, bodies.size)
        bodies.forEach { assertEquals(JsonPrimitive("Wrong name"), it["reason"]) }
        assertFalse(m.state.value.reasonMissing)
    }

    @Test fun `an owner sends no reason`() {
        val m = owner()
        h.fake.on("PATCH", certPath("c2"), answerWith(cert("c1", 1, 5), cert("c2", 2, 8), cert("c3", 3, 9)))
        m.renameCertificate("c2", "Other")
        m.idle()
        assertFalse(body(h.fake.requestsTo("PATCH", certPath("c2")).single()).containsKey("reason"))
    }

    // A conflict ------------------------------------------------------------------------------------------------------

    @Test fun `a version conflict re-reads the card, keeps the draft and shows the conflict text`() {
        val m = owner()
        m.setBio("My new words")
        h.fake.on("PATCH", certPath("c2"), Answer.problem(409, "VERSION_CONFLICT"))
        h.fake.on("GET", cardPath(), cardAnswer(cardJson(version = 6, bio = "Hello", certificates = listOf(cert("c1", 1, 5), cert("c2", 2, 12), cert("c3", 3, 9)))))
        m.moveCertificate("c2", up = true)
        waitFor(what = "the re-read") { h.fake.requestsTo("GET", cardPath()).size >= 2 && !m.state.value.certBusy }
        assertEquals("VERSION_CONFLICT", m.state.value.error)
        assertEquals("the new card", 6, m.state.value.card!!.version)
        assertEquals(12, m.state.value.card!!.certificates.first { it.id == "c2" }.version)
        assertEquals("what the user typed stays", "My new words", m.state.value.draft.bio)
    }

    @Test fun `a certificate answer carrying another manager's card save does not let the user's save overwrite it`() {
        val m = manager()
        m.setReason("fix")
        m.setBio("My bio")
        // Another manager saved the card (version 3 -> 4) before this rename; the rename's answer carries version 4.
        h.fake.on("PATCH", certPath("c2"), answerWith(cert("c1", 1, 5), cert("c2", 2, 8), cert("c3", 3, 9), version = 4))
        m.renameCertificate("c2", "New title")
        m.idle()
        h.fake.on("PATCH", cardPath(), Answer.problem(409, "VERSION_CONFLICT"))
        h.fake.on("GET", cardPath(), cardAnswer(cardJson(version = 4, bio = "Their bio", certificates = listOf(cert("c1", 1, 5), cert("c2", 2, 8), cert("c3", 3, 9)))))
        m.saveAndWait()
        assertEquals("the save still names the version the bio edit started from", JsonPrimitive(3), body(h.fake.requestsTo("PATCH", cardPath()).first())["expected_version"])
    }

    @Test fun `with no change of the user's, a certificate answer's newer card is taken whole`() {
        val m = owner()
        h.fake.on("PATCH", certPath("c2"), answerWith(cert("c1", 1, 5), cert("c2", 2, 8), cert("c3", 3, 9), version = 4))
        m.renameCertificate("c2", "New title")
        m.idle()
        assertEquals(4, m.state.value.card!!.version)
    }

    @Test fun `a certificate action keeps the text and the picture the user is still editing`() {
        val m = owner()
        m.setBio("My new words")
        m.pickAndKeep(SLOT_PHOTO, h.gallery())
        assertTrue(m.state.value.draft.photo is PictureSlot.New)
        h.fake.on("PATCH", certPath("c2"), answerWith(cert("c2", 1, 8), cert("c1", 2, 6), cert("c3", 3, 9), version = 4))
        m.moveCertificate("c2", up = true)
        m.idle()
        val s = m.state.value
        assertEquals("a certificate write does not move the card's version; a newer one is someone else's save", 3, s.card!!.version)
        assertEquals("My new words", s.draft.bio)
        assertTrue(s.draft.photo is PictureSlot.New)
        assertTrue("the prepared picture is still there", h.leftovers().isNotEmpty())
        m.close()
        assertTrue(h.leftovers().isEmpty())
    }

    @Test fun `a lost answer is retried with the same key`() {
        val m = owner()
        h.fake.on(
            "PATCH", certPath("c2"), Answer.NetworkFailure,
            answerWith(cert("c2", 1, 8), cert("c1", 2, 6), cert("c3", 3, 9)),
        )
        m.moveCertificate("c2", up = true)
        m.idle()
        assertEquals(0, h.saved.size)
        m.moveCertificate("c2", up = true)
        m.idle()
        val keys = h.fake.requestsTo("PATCH", certPath("c2")).map { it.headers["idempotency-key"] }
        assertEquals(2, keys.size)
        assertNotNull(keys[0])
        assertEquals(keys[0], keys[1])
        assertEquals(1, h.saved.size)
    }

    // Add -------------------------------------------------------------------------------------------------------------

    private fun reservations() = h.fake.requestsTo("POST", "/branches/b1/media-uploads").map { body(it) }

    @Test fun `a PDF uploads the preview, then the file, then posts the title and both ids`() {
        h.renderPage = { _, _ -> page() }
        val m = owner(cardJson())
        h.okPut(); h.okPut()
        h.fake.on("POST", certsPath, Answer.Reply(201, """{"data":{"certificate":${cert("n1", 1, 1)},"card":${cardJson(version = 4, certificates = listOf(cert("n1", 1, 1)))}},"request_id":"r"}"""))
        m.certificatePicked(h.gallery("%PDF-1.4 synthetic".toByteArray()), pdf = true)
        waitFor(what = "the prepared PDF") { m.state.value.certificateDraft?.prepared != null }
        assertNotNull(m.state.value.certificateDraft!!.thumb)
        m.certificateTitle("  First aid  ")
        m.addCertificate()
        m.idle()

        val r = reservations()
        assertEquals(listOf("certificate_preview", "certificate_file"), r.map { (it["purpose"] as JsonPrimitive).content })
        assertEquals(listOf("image/jpeg", "application/pdf"), r.map { (it["content_type"] as JsonPrimitive).content })
        val sent = body(h.fake.requestsTo("POST", certsPath).single())
        assertEquals(setOf("title", "file_media_id", "preview_media_id"), sent.keys)
        assertEquals(JsonPrimitive("First aid"), sent["title"])
        assertEquals(JsonPrimitive("m2"), sent["file_media_id"])
        assertEquals(JsonPrimitive("m1"), sent["preview_media_id"])
        assertNull("the draft is gone", m.state.value.certificateDraft)
        assertEquals(1, m.state.value.card!!.certificates.size)
        assertEquals(1, h.saved.size)
        assertTrue("the prepared files are deleted", h.leftovers().isEmpty())
    }

    @Test fun `a picture certificate uses image jpeg for both files and is not cropped`() {
        val m = owner(cardJson())
        h.okPut(); h.okPut()
        h.fake.on("POST", certsPath, Answer.Reply(201, """{"data":{"certificate":${cert("n1", 1, 1)},"card":${cardJson(version = 4, certificates = listOf(cert("n1", 1, 1)))}},"request_id":"r"}"""))
        m.certificatePicked(h.capture(), pdf = false)
        waitFor(what = "the prepared picture") { m.state.value.certificateDraft?.prepared != null }
        assertNull("no crop screen for certificates (D342)", m.state.value.cropping)
        assertTrue("the capture was dropped once copied", h.capturesDir.listFiles().orEmpty().isEmpty())
        m.certificateTitle("Diploma")
        m.addCertificate()
        m.idle()
        val r = reservations()
        assertEquals(listOf("image/jpeg", "image/jpeg"), r.map { (it["content_type"] as JsonPrimitive).content })
        assertEquals(listOf("certificate_preview", "certificate_file"), r.map { (it["purpose"] as JsonPrimitive).content })
        assertEquals(1, h.fake.requestsTo("POST", certsPath).size)
        assertTrue(h.leftovers().isEmpty())
    }

    @Test fun `an unreadable PDF says so and reserves nothing`() {
        val m = owner(cardJson())
        h.renderPage = { _, _ -> null }
        m.certificatePicked(h.gallery("not a pdf".toByteArray()), pdf = true)
        waitFor(what = "the failure") { m.state.value.error != null }
        assertEquals(K.CERTIFICATE_PDF_UNREADABLE, m.state.value.error)
        assertNull(m.state.value.certificateDraft)
        assertFalse(m.state.value.preparing)
        assertEquals(0, h.reserved.get())
        assertTrue(h.leftovers().isEmpty())
    }

    @Test fun `a title is required before Add sends anything`() {
        h.renderPage = { _, _ -> page() }
        val m = owner(cardJson())
        m.certificatePicked(h.gallery("%PDF".toByteArray()), pdf = true)
        waitFor(what = "the prepared PDF") { m.state.value.certificateDraft?.prepared != null }
        m.addCertificate()
        m.certificateTitle("x".repeat(130))
        assertEquals(120, m.state.value.certificateDraft!!.title.length)
        m.certificateTitle("   ")
        m.addCertificate()
        m.idle()
        assertEquals(0, h.reserved.get())
        assertTrue(h.fake.requestsTo("POST", certsPath).isEmpty())
    }

    @Test fun `a manager adds with a reason, and without one nothing is reserved`() {
        h.renderPage = { _, _ -> page() }
        val m = manager(cardJson())
        h.okPut(); h.okPut()
        h.fake.on("POST", certsPath, Answer.Reply(201, """{"data":{"certificate":${cert("n1", 1, 1)},"card":${cardJson(version = 4, certificates = listOf(cert("n1", 1, 1)))}},"request_id":"r"}"""))
        m.certificatePicked(h.gallery("%PDF".toByteArray()), pdf = true)
        waitFor(what = "the prepared PDF") { m.state.value.certificateDraft?.prepared != null }
        m.certificateTitle("Course")
        m.addCertificate()
        assertTrue(m.state.value.reasonMissing)
        assertEquals(0, h.reserved.get())
        m.setReason("Added for the owner")
        m.addCertificate()
        m.idle()
        assertEquals(JsonPrimitive("Added for the owner"), body(h.fake.requestsTo("POST", certsPath).single())["reason"])
    }

    @Test fun `a failed file upload is retried and only the file is reserved again`() {
        h.renderPage = { _, _ -> page() }
        val m = owner(cardJson())
        h.okPut(); h.failedPut()
        m.certificatePicked(h.gallery("%PDF".toByteArray()), pdf = true)
        waitFor(what = "the prepared PDF") { m.state.value.certificateDraft?.prepared != null }
        m.certificateTitle("Course")
        m.addCertificate()
        m.idle()
        assertEquals(K.MEDIA_UPLOAD_FAILED, m.state.value.error)
        assertEquals(2, h.reserved.get())
        assertNotNull("the choice stays for the retry", m.state.value.certificateDraft?.prepared)
        assertTrue(h.fake.requestsTo("POST", certsPath).isEmpty())

        h.okPut()
        h.fake.on("POST", certsPath, Answer.Reply(201, """{"data":{"certificate":${cert("n1", 1, 1)},"card":${cardJson(version = 4, certificates = listOf(cert("n1", 1, 1)))}},"request_id":"r"}"""))
        m.addCertificate()
        m.idle()
        assertEquals("only the file was reserved again", 3, h.reserved.get())
        val sent = body(h.fake.requestsTo("POST", certsPath).single())
        assertEquals(JsonPrimitive("m1"), sent["preview_media_id"])
        assertEquals(JsonPrimitive("m3"), sent["file_media_id"])
    }

    @Test fun `a lost answer to the add is retried with the same key and the same ids`() {
        h.renderPage = { _, _ -> page() }
        val m = owner(cardJson())
        h.okPut(); h.okPut()
        h.fake.on(
            "POST", certsPath, Answer.NetworkFailure,
            Answer.Reply(201, """{"data":{"certificate":${cert("n1", 1, 1)},"card":${cardJson(version = 4, certificates = listOf(cert("n1", 1, 1)))}},"request_id":"r"}"""),
        )
        m.certificatePicked(h.gallery("%PDF".toByteArray()), pdf = true)
        waitFor(what = "the prepared PDF") { m.state.value.certificateDraft?.prepared != null }
        m.certificateTitle("Course")
        m.addCertificate()
        m.idle()
        m.addCertificate()
        m.idle()
        val posts = h.fake.requestsTo("POST", certsPath)
        assertEquals(2, posts.size)
        assertEquals(posts[0].headers["idempotency-key"], posts[1].headers["idempotency-key"])
        assertEquals(posts[0].body, posts[1].body)
        assertEquals("no new reservation", 2, h.reserved.get())
    }

    @Test fun `cancelling the add deletes the prepared files`() {
        h.renderPage = { _, _ -> page() }
        val m = owner(cardJson())
        m.certificatePicked(h.gallery("%PDF".toByteArray()), pdf = true)
        waitFor(what = "the prepared PDF") { m.state.value.certificateDraft?.prepared != null }
        assertTrue(h.leftovers().isNotEmpty())
        m.certificateCancel()
        assertNull(m.state.value.certificateDraft)
        assertTrue(h.leftovers().isEmpty())
    }

    @Test fun `cancelling the add while the file is still being prepared leaves nothing behind`() {
        val inRender = CountDownLatch(1)
        val release = CountDownLatch(1)
        val rendered = CountDownLatch(1)
        h.renderPage = { _, _ ->
            inRender.countDown()
            release.await(30, TimeUnit.SECONDS)
            page().also { rendered.countDown() }
        }
        val m = owner(cardJson())
        m.certificatePicked(h.gallery("%PDF".toByteArray()), pdf = true)
        assertTrue("the preparation reached the PDF page", inRender.await(15, TimeUnit.SECONDS))
        m.certificateCancel()
        release.countDown()
        assertTrue(rendered.await(15, TimeUnit.SECONDS))
        Thread.sleep(500)
        waitFor(what = "the cancelled preparation to clean up") { h.leftovers().isEmpty() }
        assertNull(m.state.value.certificateDraft)
    }

    @Test fun `closing the editor deletes a prepared certificate`() {
        h.renderPage = { _, _ -> page() }
        val m = owner(cardJson())
        m.certificatePicked(h.gallery("%PDF".toByteArray()), pdf = true)
        waitFor(what = "the prepared PDF") { m.state.value.certificateDraft?.prepared != null }
        m.close()
        assertTrue(h.leftovers().isEmpty())
    }

    @Test fun `choosing another file replaces the prepared one`() {
        h.renderPage = { _, _ -> page() }
        val m = owner(cardJson())
        m.certificatePicked(h.gallery(), pdf = false)
        waitFor(what = "the first") { m.state.value.certificateDraft?.prepared != null }
        m.certificateTitle("Kept title")
        val first = m.state.value.certificateDraft!!.prepared
        m.certificatePicked(h.gallery("%PDF".toByteArray()), pdf = true)
        waitFor(what = "the second") { m.state.value.certificateDraft?.prepared.let { it != null && it != first } }
        assertEquals("Kept title", m.state.value.certificateDraft!!.title)
        assertFalse("the first one's files are gone", first!!.file.file.exists() || first.preview.file.exists())
    }

    // A pick that comes back before the card is loaded (task 8b) ----------------------------------------------------

    private fun unloaded(json: String = cardJson(), role: ActingRole = ActingRole.trainer, actor: String = "s1"): CardEditModel {
        h.fake.on("GET", cardPath(), cardAnswer(json))
        return h.model(h.acting(role, actor))
    }

    @Test fun `a certificate chosen before the card loads is prepared once it does`() {
        h.renderPage = { _, _ -> page() }
        val m = unloaded()
        m.certificatePicked(h.gallery("%PDF".toByteArray()), pdf = true)
        assertFalse(m.state.value.preparing)
        assertNull(m.state.value.certificateDraft)
        runBlocking { m.load() }
        waitFor(what = "the prepared PDF") { m.state.value.certificateDraft?.prepared != null }
        assertEquals("application/pdf", m.state.value.certificateDraft!!.prepared!!.file.contentType)
    }

    @Test fun `of two picks before the load only the second is prepared and the first capture is discarded`() {
        h.renderPage = { _, _ -> page() }
        val m = unloaded()
        m.certificatePicked(h.capture(), pdf = false)
        assertEquals(1, h.capturesDir.listFiles().orEmpty().size)
        m.certificatePicked(h.gallery("%PDF".toByteArray()), pdf = true)
        assertTrue("the replaced pick's capture is gone", h.capturesDir.listFiles().orEmpty().isEmpty())
        runBlocking { m.load() }
        waitFor(what = "the prepared PDF") { m.state.value.certificateDraft?.prepared != null }
        assertEquals("application/pdf", m.state.value.certificateDraft!!.prepared!!.file.contentType)
    }

    @Test fun `closing before the card loads discards the held capture`() {
        val m = unloaded()
        m.certificatePicked(h.capture(), pdf = false)
        assertEquals(1, h.capturesDir.listFiles().orEmpty().size)
        m.close()
        assertTrue(h.leftovers().isEmpty())
        runBlocking { m.load() }
        assertNull(m.state.value.certificateDraft)
        assertTrue(h.leftovers().isEmpty())
    }

    @Test fun `Back from the add page drops the held pick, so the next load does not replay it`() {
        h.renderPage = { _, _ -> page() }
        val m = unloaded()
        m.certificatePicked(h.capture(), pdf = false)
        assertEquals(1, h.capturesDir.listFiles().orEmpty().size)
        m.certificateCancel()
        assertTrue("the held capture is discarded", h.leftovers().isEmpty())
        runBlocking { m.load() }
        assertFalse(m.state.value.preparing)
        assertNull(m.state.value.certificateDraft)
        assertTrue(h.leftovers().isEmpty())
    }

    @Test fun `a held pick is refused when the loaded card locks pictures, and its capture is discarded`() {
        val m = unloaded(cardJson(mediaComplete = false))
        m.certificatePicked(h.capture(), pdf = false)
        runBlocking { m.load() }
        assertFalse(m.state.value.preparing)
        assertNull(m.state.value.certificateDraft)
        assertTrue(h.leftovers().isEmpty())
    }

    @Test fun `a held pick of someone who may not upload is refused at replay`() {
        val m = unloaded(role = ActingRole.receptionist, actor = "s9")
        m.certificatePicked(h.capture(), pdf = false)
        runBlocking { m.load() }
        assertNull(m.state.value.certificateDraft)
        assertTrue(h.leftovers().isEmpty())
    }

    @Test fun `a failed first load keeps the held pick and the next load prepares it`() {
        h.renderPage = { _, _ -> page() }
        h.fake.on("GET", cardPath(), Answer.problem(500, "SERVER_ERROR"), cardAnswer(cardJson()))
        val m = h.model(h.acting(ActingRole.trainer, "s1"))
        m.certificatePicked(h.gallery("%PDF".toByteArray()), pdf = true)
        runBlocking { m.load() }
        assertNull(m.state.value.card)
        assertNotNull(m.state.value.error)
        assertFalse(m.state.value.preparing)
        runBlocking { m.load() }
        waitFor(what = "the prepared PDF") { m.state.value.certificateDraft?.prepared != null }
    }

    @Test fun `a receptionist who is not the owner cannot add, and twelve certificates is the limit`() {
        h.fake.on("GET", cardPath(), cardAnswer(three()))
        val r = h.model(h.acting(ActingRole.receptionist, "s9")).also { runBlocking { it.load() } }
        r.certificatePicked(h.gallery(), pdf = false)
        assertNull(r.state.value.certificateDraft)
        assertFalse(r.state.value.preparing)

        val full = owner(cardJson(certificates = (1..12).map { cert("k$it", it, 1) }))
        full.certificatePicked(h.gallery(), pdf = false)
        assertFalse(full.state.value.preparing)
        assertNull(full.state.value.certificateDraft)
        assertEquals(0, h.reserved.get())
        assertTrue(h.leftovers().isEmpty())
    }

    @Test fun `a receptionist owner can add a certificate to their own card`() {
        h.fake.on("GET", cardPath(), cardAnswer(three()))
        val r = h.model(h.acting(ActingRole.receptionist, "s1")).also { runBlocking { it.load() } }
        r.certificatePicked(h.gallery(), pdf = false)
        waitFor(what = "the prepared certificate") { r.state.value.certificateDraft?.prepared != null }
    }

    @Test fun `a receptionist who is not the owner cannot rename, move or remove a certificate`() {
        h.fake.on("GET", cardPath(), cardAnswer(three()))
        val r = h.model(h.acting(ActingRole.receptionist, "s9")).also { runBlocking { it.load() } }
        h.fake.on("PATCH", certPath("c2"), answerWith(cert("c1", 1, 5), cert("c2", 2, 8), cert("c3", 3, 9)))
        h.fake.on("POST", certPath("c2", "/remove"), answerWith(cert("c1", 1, 5), cert("c3", 2, 10)))
        r.renameCertificate("c2", "New")
        r.idle()
        r.moveCertificate("c2", up = true)
        r.idle()
        r.removeCertificate("c2")
        r.idle()
        assertEquals(0, h.fake.requestsTo("PATCH", certPath("c2")).size)
        assertEquals(0, h.fake.requestsTo("POST", certPath("c2", "/remove")).size)
        assertFalse(r.state.value.certBusy)
    }
}
