package dev.omni.pilot.branch

import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import dev.omni.pilot.ui.assertWhatsAppLogo
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.detail.ExternalLinks
import dev.omni.pilot.branch.BranchFixtures.cardPath
import dev.omni.pilot.media.PdfFile
import dev.omni.pilot.media.RemoteImages
import dev.omni.pilot.staff.StaffFixtures
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import dev.omni.pilot.ui.isolate
import java.awt.image.BufferedImage
import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.file.Files
import java.util.concurrent.CopyOnWriteArrayList
import javax.imageio.ImageIO
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class StaffCardScreenTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private val dialled = mutableListOf<String>()
    private val opened = mutableListOf<String>()
    private val copied = mutableListOf<String>()
    private val links = object : ExternalLinks {
        override fun open(url: String): Boolean { opened += url; return linkResult }
        override fun dial(telUrl: String): Boolean { dialled += telUrl; return linkResult }
    }
    private var linkResult = true
    private val pdfRequests = CopyOnWriteArrayList<String>()
    private lateinit var dir: File
    private var now = 1_000_000L

    private fun png(): ByteArray = ByteArrayOutputStream().also {
        ImageIO.write(BufferedImage(8, 8, BufferedImage.TYPE_INT_RGB), "png", it)
    }.toByteArray()

    private fun client(answer: (okhttp3.Request) -> Response) = OkHttpClient.Builder().addInterceptor(Interceptor { answer(it.request()) }).build()
    private fun okhttp3.Request.reply(code: Int, bytes: ByteArray, type: String) =
        Response.Builder().request(this).protocol(Protocol.HTTP_1_1).code(code).message("m").body(bytes.toResponseBody(type.toMediaType())).build()

    private val images = RemoteImages(client { it.reply(200, png(), "image/png") })

    /** Answers 403 for the u1 file and a stub PDF body for any other file; every requested URL is recorded. */
    private val pdf by lazy {
        PdfFile(
            client { r ->
                pdfRequests += r.url.toString()
                if (r.url.toString().endsWith("/u1")) r.reply(403, ByteArray(0), "application/pdf") else r.reply(200, "%PDF-1.4 stub".toByteArray(), "application/pdf")
            },
            dir,
        )
    }

    @Before fun makeDir() { dir = Files.createTempDirectory("card-pdf").toFile() }
    @After fun removeDir() { dir.deleteRecursively() }

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()
    private fun count(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().size
    private fun shown(text: String) = rule.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()

    private fun model() = CardModel(fake.api, StaffFixtures.acting(fake, ActingRole.member), "s1", { now })

    private fun show(answer: Answer, lang: Lang = Lang.he) {
        fake.on("GET", cardPath("s1"), answer)
        val model = model()
        rule.setOmni(lang) { StaffCardScreen(model, lang, images, pdf, links, { copied += it }, { null }) }
    }

    private fun showCard(json: String, lang: Lang = Lang.he) {
        show(BranchFixtures.cardAnswer(json), lang)
        rule.waitUntil(5_000) { exists("card-name") }
    }

    private fun pencilShown() = rule.onAllNodes(hasTestTag("card-edit")).fetchSemanticsNodes().isNotEmpty()

    private fun tap(tag: String) { rule.onNodeWithTag(tag).performScrollTo().performClick() }

    @Test fun `a photo_hidden card with one hidden certificate shows exactly two hidden badges`() {
        val certs = listOf(
            BranchFixtures.certificate("c1", "A", hidden = true),
            BranchFixtures.certificate("c2", "B", hidden = false),
            BranchFixtures.certificate("c3", "C"),
        )
        showCard(BranchFixtures.cardJson(certificates = certs, photoHidden = true))
        assertEquals(2, count("card-hidden"))
        assertTrue(shown(hebrew("card.hidden")))
    }

    @Test fun `a card without flag fields shows no hidden badge`() {
        showCard(BranchFixtures.cardJson(certificates = listOf(BranchFixtures.certificate("c1", "A"))))
        assertEquals(0, count("card-hidden"))
    }

    @Test fun `hidden false flags show no badge`() {
        showCard(BranchFixtures.cardJson(certificates = listOf(BranchFixtures.certificate("c1", "A", hidden = false)), photoHidden = false))
        assertEquals(0, count("card-hidden"))
    }

    @Test fun `a hidden background shows its badge even when the background media is missing`() {
        showCard(BranchFixtures.cardJson(background = false, backgroundHidden = true))
        assertEquals(1, count("card-hidden"))
    }

    @Test fun `a hidden background with media shows one badge`() {
        showCard(BranchFixtures.cardJson(background = true, backgroundHidden = true))
        assertEquals(1, count("card-hidden"))
    }

    @Test fun `no phone row without a phone`() {
        showCard(BranchFixtures.cardJson(phone = false))
        assertFalse(exists("card-phone"))
    }

    @Test fun `with a phone Call dials the tel link and WhatsApp opens the https link`() {
        showCard(BranchFixtures.cardJson(phone = true))
        assertTrue(shown(isolate("050-123-4567")))
        rule.assertWhatsAppLogo("card-whatsapp")
        tap("card-call")
        tap("card-whatsapp")
        assertEquals(listOf("tel:+972501234567"), dialled)
        assertEquals(listOf("https://wa.me/972501234567"), opened)
    }

    @Test fun `Call, WhatsApp and a social link show the note when nothing can open them`() {
        dev.omni.pilot.ui.Feedback.clear()
        linkResult = false
        showCard(BranchFixtures.cardJson(phone = true, links = listOf("instagram" to "https://instagram.com/x")))
        for (tag in listOf("card-call", "card-whatsapp", "social-instagram")) {
            tap(tag)
            assertEquals(tag, dev.omni.pilot.strings.K.COMMON_LINK_UNAVAILABLE, dev.omni.pilot.ui.Feedback.message.value)
            dev.omni.pilot.ui.Feedback.clear()
        }
        linkResult = true
        tap("card-call")
        assertNull(dev.omni.pilot.ui.Feedback.message.value)
    }

    @Test fun `social links show platform labels in server order, website shows its address and copies without opening`() {
        showCard(
            BranchFixtures.cardJson(
                links = listOf(
                    "instagram" to "https://instagram.com/noa",
                    "website" to "https://noa.example/fit",
                    "mastodon" to "https://masto.example/@noa",
                ),
            ),
        )
        assertTrue(shown(hebrew("card.platform.instagram")))
        assertTrue(shown(hebrew("card.platform.website")))
        assertTrue(shown("mastodon"))
        assertTrue(shown(isolate("https://noa.example/fit")))
        val order = rule.onAllNodes(hasTestTag("social-instagram").or(hasTestTag("social-website")).or(hasTestTag("social-mastodon")))
            .fetchSemanticsNodes().map { it.config[SemanticsProperties.TestTag] }
        assertEquals(listOf("social-instagram", "social-website", "social-mastodon"), order)
        tap("card-copy-website")
        assertEquals(listOf("https://noa.example/fit"), copied)
        assertEquals(emptyList<String>(), opened)
        assertTrue(shown(hebrew("common.copied")))
        tap("social-instagram")
        assertEquals(listOf("https://instagram.com/noa"), opened)
    }

    @Test fun `a PDF certificate tile opens the PDF viewer and an image tile the image viewer`() {
        val certs = listOf(
            BranchFixtures.certificate("c1", "Pdf one", pdf = true, fileUrl = "https://files.test/u2"),
            BranchFixtures.certificate("c2", "Pic two"),
        )
        showCard(BranchFixtures.cardJson(certificates = certs))
        tap("certificate-c2")
        rule.waitUntil(5_000) { exists("image-viewer") }
        rule.onNodeWithTag("viewer-close").performClick()
        rule.waitUntil(5_000) { !exists("image-viewer") }
        tap("certificate-c1")
        rule.waitUntil(5_000) { exists("pdf-viewer") }
        rule.waitUntil(5_000) { pdfRequests.contains("https://files.test/u2") }
    }

    @Test fun `an open viewer hides the card behind it from accessibility services`() {
        val certs = listOf(
            BranchFixtures.certificate("c1", "Pdf one", pdf = true, fileUrl = "https://files.test/u2"),
            BranchFixtures.certificate("c2", "Pic two"),
        )
        showCard(BranchFixtures.cardJson(certificates = certs, phone = true))
        assertTrue(exists("card-call"))
        tap("certificate-c2")
        rule.waitUntil(5_000) { exists("image-viewer") }
        rule.onNodeWithTag("card-call").assertDoesNotExist()
        rule.onNodeWithTag("viewer-close").performClick()
        rule.waitUntil(5_000) { !exists("image-viewer") }
        assertTrue(exists("card-call"))
        tap("certificate-c1")
        rule.waitUntil(5_000) { exists("pdf-viewer") }
        rule.onNodeWithTag("card-call").assertDoesNotExist()
        rule.onNodeWithTag("viewer-close").performClick()
        rule.waitUntil(5_000) { !exists("pdf-viewer") }
        assertTrue(exists("card-call"))
    }

    @Test fun `NotFound shows the card is not available`() {
        show(Answer.problem(404, "NOT_FOUND"))
        rule.waitUntil(5_000) { shown(hebrew("card.notFound")) }
        assertFalse(exists("card-name"))
    }

    @Test fun `an empty card with version 0 shows the name and no sections`() {
        showCard(BranchFixtures.cardJson(name = "Noa", bio = null, photo = false, background = false, version = 0))
        assertTrue(shown("Noa"))
        assertFalse(shown(hebrew("card.certificates")))
        assertFalse(shown(hebrew("card.links")))
        assertFalse(exists("card-phone"))
    }

    @Test fun `a 403 on an open PDF reads the card again and the viewer fetches the new url for the same certificate`() {
        fun card(url: String) = BranchFixtures.cardAnswer(
            BranchFixtures.cardJson(certificates = listOf(BranchFixtures.certificate("c1", "Pdf one", pdf = true, fileUrl = url))),
        )
        fake.on("GET", cardPath("s1"), card("https://files.test/u1"), card("https://files.test/u2"))
        val model = model()
        rule.setOmni(Lang.he) { StaffCardScreen(model, Lang.he, images, pdf, links, {}, { null }) }
        rule.waitUntil(5_000) { exists("certificate-c1") }
        tap("certificate-c1")
        rule.waitUntil(10_000) { pdfRequests.contains("https://files.test/u2") }
        assertEquals("https://files.test/u1", pdfRequests.first())
        assertEquals(2, fake.requestsTo("GET", cardPath("s1")).size)
        assertTrue(exists("pdf-viewer"))
    }

    private var edits = 0
    private var manages = 0

    /** The route gives the buttons by viewer (plan 37b ruling 18): the owner edit only, a manager both, others neither. */
    private fun showWithButtons(edit: Boolean, manage: Boolean) {
        fake.on("GET", cardPath("s1"), BranchFixtures.cardAnswer(BranchFixtures.cardJson()))
        val model = model()
        rule.setOmni(Lang.he) {
            StaffCardScreen(
                model, Lang.he, images, pdf, links, { copied += it }, { null },
                onEdit = if (edit) ({ edits++ }) else null,
                onManage = if (manage) ({ manages++ }) else null,
            )
        }
        rule.waitUntil(5_000) { exists("card-name") }
    }

    @Test fun `the owner sees card edit only`() {
        showWithButtons(edit = true, manage = false)
        assertTrue(pencilShown())
        rule.onNodeWithTag("card-edit").assertContentDescriptionEquals(hebrew("card.edit"))
        assertFalse(rule.onNodeWithTag("card-edit").fetchSemanticsNode().config.contains(SemanticsProperties.Text))
        assertFalse(shown(hebrew("card.manage")))
        tap("card-edit")
        assertEquals(1, edits)
    }

    @Test fun `a manager sees both buttons and each calls back`() {
        showWithButtons(edit = true, manage = true)
        assertTrue(pencilShown())
        assertTrue(shown(hebrew("card.manage")))
        tap("card-manage")
        assertEquals(1, manages)
        assertEquals(0, edits)
    }

    @Test fun `others and members see neither button`() {
        showWithButtons(edit = false, manage = false)
        assertFalse(pencilShown())
        assertFalse(shown(hebrew("card.manage")))
        assertFalse(exists("card-edit"))
        assertFalse(exists("card-manage"))
    }

    @Test fun `there is no Back button, Android back is left to the host`() {
        showCard(BranchFixtures.cardJson())
        rule.onNodeWithTag("card-back").assertDoesNotExist()
    }
}
