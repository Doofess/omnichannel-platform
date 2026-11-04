package dev.omni.pilot.branch.edit

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.StaffCard
import dev.omni.pilot.branch.BranchFixtures
import dev.omni.pilot.branch.edit.EditFixtures.cardAnswer
import dev.omni.pilot.branch.edit.EditFixtures.cardPath
import dev.omni.pilot.branch.edit.EditFixtures.waitFor
import dev.omni.pilot.testing.Answer
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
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
class VisibilityModelTest {
    private lateinit var h: EditHarness
    private val saved = CopyOnWriteArrayList<StaffCard>()
    private val path get() = cardPath() + "/visibility"

    @Before fun start() { h = EditHarness() }
    @After fun stop() { h.close() }

    private fun cert(id: String, position: Int, version: Int, hidden: Boolean? = null) =
        BranchFixtures.certificate(id, "Title $id", position = position, version = version, hidden = hidden)

    /** A manager's view of a card: the flag fields are present. */
    private fun card(
        version: Int = 5,
        photo: Boolean = true,
        background: Boolean = false,
        certificates: List<String> = emptyList(),
        hidden: Boolean = false,
    ): String {
        val base = BranchFixtures.cardJson(version = version, photo = photo, background = background, certificates = certificates)
        return base.dropLast(1) + ""","hidden":$hidden,"photo_hidden":false,"background_hidden":false}"""
    }

    private fun model(json: String = card(certificates = listOf(cert("c1", 1, 1), cert("c2", 2, 1)))): VisibilityModel {
        h.fake.on("GET", cardPath(), cardAnswer(json))
        val m = VisibilityModel(h.fake.api, h.acting(ActingRole.vice_manager, "s9", "cards.manage"), "s1", { saved += it }, h.scope)
        runBlocking { m.load() }
        return m
    }

    private fun VisibilityModel.idle() = waitFor(what = "the apply") { !state.value.busy }

    private fun VisibilityModel.press() {
        apply()
        idle()
    }

    @Test fun `a card with a photo, no background and two certificates gives rows card, photo, certificate 1 and 2 and no background`() {
        val m = model()
        val rows = m.state.value.rows
        assertEquals(listOf("card", "photo", "certificate", "certificate"), rows.map { it.target })
        assertEquals(listOf(null, null, "c1", "c2"), rows.map { it.certificateId })
        assertEquals(listOf("Title c1", "Title c2"), rows.drop(2).map { it.label })
        assertTrue(rows.none { it.target == "background" })
    }

    @Test fun `certificates are listed by position and a background shows once the card has one`() {
        val m = model(card(background = true, certificates = listOf(cert("c9", 2, 1), cert("c8", 1, 1))))
        assertEquals(listOf("card", "photo", "background", "certificate", "certificate"), m.state.value.rows.map { it.target })
        assertEquals(listOf("c8", "c9"), m.state.value.rows.mapNotNull { it.certificateId })
    }

    @Test fun `rows start at what the card says, and a toggle changes only the wanted side`() {
        val m = model(card(hidden = true, certificates = listOf(cert("c1", 1, 1), cert("c2", 2, 1))))
        assertEquals(listOf(true, false, false, false), m.state.value.rows.map { it.hidden })
        assertEquals(listOf(true, false, false, false), m.state.value.rows.map { it.wanted })
        m.toggle(2)
        assertEquals(listOf(true, false, true, false), m.state.value.rows.map { it.wanted })
        assertEquals(listOf(true, false, false, false), m.state.value.rows.map { it.hidden })
        m.toggle(2)
        assertTrue(m.state.value.rows.all { it.wanted == it.hidden })
    }

    @Test fun `with nothing changed Apply says so and sends nothing, and the next switch clears the line`() {
        val m = model()
        m.reason("r")
        m.press()
        assertTrue(m.state.value.unchanged)
        assertTrue(h.fake.requestsTo("POST", path).isEmpty())
        m.toggle(0)
        assertFalse(m.state.value.unchanged)
    }

    @Test fun `without a reason Apply sends nothing and asks for one, which clears when it is typed`() {
        val m = model()
        m.toggle(0)
        m.reason("   ")
        m.press()
        assertTrue(m.state.value.reasonMissing)
        assertTrue(h.fake.requestsTo("POST", path).isEmpty())
        m.reason("because")
        assertFalse(m.state.value.reasonMissing)
    }

    @Test fun `each call takes its version from the card the previous answer returned`() {
        // Card v5; the card hide is answered with a card at v6 whose certificate 2 is at v4 (not the 1 the first read had).
        val m = model()
        val first = card(version = 6, hidden = true, certificates = listOf(cert("c1", 1, 1), cert("c2", 2, 4)))
        val second = card(version = 7, hidden = true, certificates = listOf(cert("c1", 1, 1), cert("c2", 2, 5, hidden = true)))
        h.fake.on("POST", path, Answer.ok("""{"card":$first}"""), Answer.ok("""{"card":$second}"""))
        m.toggle(0)
        m.toggle(3)
        m.reason("r")
        m.press()
        val sent = h.fake.requestsTo("POST", path)
        assertEquals(2, sent.size)
        assertEquals("""{"target":"card","hidden":true,"reason":"r","expected_version":5}""", sent[0].body)
        assertEquals("""{"target":"certificate","certificate_id":"c2","hidden":true,"reason":"r","expected_version":4}""", sent[1].body)
        assertNotEquals(sent[0].headers["idempotency-key"], sent[1].headers["idempotency-key"])
        assertEquals(listOf(6, 7), saved.map { it.version })
        assertTrue(m.state.value.done)
        assertNull(m.state.value.error)
    }

    @Test fun `rows go out in the order card, photo, background, then certificates by position`() {
        val m = model(card(background = true, certificates = listOf(cert("c2", 2, 1), cert("c1", 1, 1))))
        h.fake.on("POST", path, Answer.ok("""{"card":${card(version = 6, background = true)}}"""))
        // Flip them in the opposite order.
        for (i in m.state.value.rows.indices.reversed()) m.toggle(i)
        m.reason("r")
        m.press()
        val sent = h.fake.requestsTo("POST", path).map { it.body }
        assertEquals(5, sent.size)
        assertEquals(listOf("card", "photo", "background", "certificate", "certificate"), sent.map { Regex("\"target\":\"(\\w+)\"").find(it)!!.groupValues[1] })
        assertEquals(listOf("c1", "c2"), sent.drop(3).map { Regex("\"certificate_id\":\"(\\w+)\"").find(it)!!.groupValues[1] })
    }

    @Test fun `a failure on the first of two rows reads the card again and sends nothing more`() {
        val m = model()
        h.fake.on("POST", path, Answer.problem(409, "VERSION_CONFLICT", "\"current_version\":6"))
        h.fake.on("GET", cardPath(), cardAnswer(card(version = 6, certificates = listOf(cert("c1", 1, 1), cert("c2", 2, 1)))))
        m.toggle(0)
        m.toggle(2)
        m.reason("r")
        m.press()
        assertEquals(1, h.fake.requestsTo("POST", path).size)
        assertEquals(2, h.fake.requestsTo("GET", cardPath()).size)
        assertEquals("VERSION_CONFLICT", m.state.value.error)
        assertFalse(m.state.value.done)
        // The new version is in, and the switches the manager flipped are still flipped (ruling 12).
        assertEquals(6, m.state.value.card!!.version)
        assertEquals(listOf(true, false, true, false), m.state.value.rows.map { it.wanted })
    }

    @Test fun `after a failure part way, the next Apply sends only the rows that still differ`() {
        val m = model()
        val afterCard = card(version = 6, hidden = true, certificates = listOf(cert("c1", 1, 1), cert("c2", 2, 1)))
        h.fake.on("POST", path, Answer.ok("""{"card":$afterCard}"""), Answer.problem(500, "INTERNAL"))
        m.toggle(0)
        m.toggle(2)
        m.reason("r")
        h.fake.on("GET", cardPath(), cardAnswer(afterCard))
        m.press()
        assertEquals(2, h.fake.requestsTo("POST", path).size)
        assertFalse(m.state.value.done)
        assertTrue(m.state.value.rows[0].hidden)
        // The retry: the card row is applied, only the certificate remains.
        val last = card(version = 7, hidden = true, certificates = listOf(cert("c1", 1, 2, hidden = true), cert("c2", 2, 1)))
        h.fake.on("POST", path, Answer.ok("""{"card":$last}"""))
        m.press()
        val sent = h.fake.requestsTo("POST", path)
        assertEquals(3, sent.size)
        assertEquals("""{"target":"certificate","certificate_id":"c1","hidden":true,"reason":"r","expected_version":1}""", sent[2].body)
        assertTrue(m.state.value.done)
    }

    @Test fun `a lost answer is retried under the same key, a decided one under a new key`() {
        val m = model(card(certificates = emptyList()))
        h.fake.on("POST", path, Answer.NetworkFailure, Answer.ok("""{"card":${card(version = 6, hidden = true)}}"""))
        m.toggle(0)
        m.reason("r")
        m.press()
        assertFalse(m.state.value.done)
        m.press()
        val sent = h.fake.requestsTo("POST", path)
        assertEquals(2, sent.size)
        assertEquals(sent[0].body, sent[1].body)
        assertEquals(sent[0].headers["idempotency-key"], sent[1].headers["idempotency-key"])
        assertTrue(m.state.value.done)
    }

    @Test fun `a second press while a send is out does nothing`() {
        val m = model(card(certificates = emptyList()))
        val hold = h.fake.hold("POST", path)
        h.fake.on("POST", path, Answer.ok("""{"card":${card(version = 6, hidden = true)}}"""))
        m.toggle(0)
        m.reason("r")
        m.apply()
        waitFor(what = "the request") { hold.isReached }
        m.apply()
        hold.release()
        m.idle()
        assertEquals(1, h.fake.requestsTo("POST", path).size)
    }

    @Test fun `a first read that fails shows the error and a second load fills the rows`() {
        h.fake.on("GET", cardPath(), Answer.problem(500, "INTERNAL"))
        val m = VisibilityModel(h.fake.api, h.acting(ActingRole.vice_manager, "s9", "cards.manage"), "s1", { saved += it }, h.scope)
        runBlocking { m.load() }
        assertEquals("INTERNAL", m.state.value.error)
        assertTrue(m.state.value.rows.isEmpty())
        h.fake.on("GET", cardPath(), cardAnswer(card()))
        runBlocking { m.load() }
        assertNull(m.state.value.error)
        assertEquals(2, m.state.value.rows.size)
    }
}
