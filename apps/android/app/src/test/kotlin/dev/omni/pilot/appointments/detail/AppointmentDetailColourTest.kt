package dev.omni.pilot.appointments.detail

import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.Key
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.detail.DetailFixtures.PATH
import dev.omni.pilot.appointments.detail.DetailFixtures.appt
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import dev.omni.pilot.ui.Feedback
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class AppointmentDetailColourTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private val put = "/appointments/a1/my-colour"

    @Before fun clean() = Feedback.clear()

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    private fun vm(role: ActingRole = ActingRole.member) = AppointmentDetailViewModel(
        fake.api, ActingContext(fake.api, "b1", role, MemberFixtures.me), "a1",
        external = { true }, scope = CoroutineScope(Dispatchers.Unconfined),
    )

    private fun read(vm: AppointmentDetailViewModel, body: String): AppointmentDetailViewModel {
        fake.on("GET", PATH, Answer.ok(body))
        runBlocking { vm.load() }
        return vm
    }

    private fun waitFor(what: () -> Boolean) = rule.waitUntil(5_000, what)

    @Test fun `an appointment-level colour reads the type colour for the default`() {
        fake.on(
            "GET", "/me/colours",
            Answer.ok("""{"types":[{"appointment_type_id":"t1","kind":"trainer_session","name_he":"x","name_en":"Session","colour":{"key":"teal","source":"type"}}]}"""),
        )
        val v = read(vm(), appt(colour = """{"key":"orange","source":"appointment"}"""))
        v.openColour()
        waitFor { v.extras.value.colour?.inherited == Key.TEAL }
        assertEquals(1, fake.requestsTo("GET", "/me/colours").size)
    }

    @Test fun `a type or default colour is what the default inherits without a read`() {
        val v = read(vm(), appt(colour = """{"key":"violet","source":"type"}"""))
        v.openColour()
        assertEquals(Key.VIOLET, v.extras.value.colour?.inherited)
        assertTrue(fake.requestsTo("GET", "/me/colours").isEmpty())
    }

    @Test fun `a failed colours read leaves the plain default`() {
        fake.on("GET", "/me/colours", Answer.problem(500, "INTERNAL"))
        val v = read(vm(), appt(colour = """{"key":"orange","source":"appointment"}"""))
        v.openColour()
        waitFor { fake.requestsTo("GET", "/me/colours").isNotEmpty() }
        assertNotNull(v.extras.value.colour)
        assertNull(v.extras.value.colour?.inherited)
    }

    @Test fun `picking a colour sends the key and closes`() {
        fake.on("PUT", put, Answer.Reply(204, ""))
        val v = read(vm(), appt(colour = """{"key":"berry","source":"default"}"""))
        v.openColour()
        v.pickColour(Key.ORANGE)
        assertNull(v.extras.value.colour)
        waitFor { fake.requestsTo("PUT", put).isNotEmpty() }
        val sent = fake.requestsTo("PUT", put).single()
        assertEquals("""{"colour_key":"orange"}""", sent.body)
        assertNull(sent.headers["x-acting-role"])
    }

    @Test fun `default sends null`() {
        fake.on("PUT", put, Answer.Reply(204, ""))
        val v = read(vm(), appt(colour = """{"key":"orange","source":"appointment"}"""))
        v.pickColour(null)
        waitFor { fake.requestsTo("PUT", put).isNotEmpty() }
        assertEquals("""{"colour_key":null}""", fake.requestsTo("PUT", put).single().body)
    }

    @Test fun `a pick bumps the appointment version and shows no feedback`() {
        fake.on("PUT", put, Answer.Reply(204, ""))
        fake.on("GET", PATH, Answer.ok(appt(version = 3)), Answer.ok(appt(version = 4, colour = """{"key":"orange","source":"appointment"}""")))
        val v = vm()
        rule.setOmni { AppointmentDetailScreen(v, onMove = {}, onBack = {}, onHandoff = {}) }
        waitFor { exists("colour-open") }
        rule.onNodeWithTag("colour-open").performClick()
        rule.onNodeWithTag("colour-orange").performClick()
        waitFor { (v.state.value as? DetailState.Loaded)?.appt?.version == 4 }
        assertEquals(Key.ORANGE, (v.state.value as DetailState.Loaded).appt.colour.key)
        assertNull(Feedback.message.value)
        assertNull(Feedback.note.value)
        assertFalse(exists("appt-error"))
    }

    @Test fun `a failed pick shows the error and keeps the colour`() {
        fake.on("PUT", put, Answer.problem(500, "INTERNAL"))
        val v = vm()
        read(v, appt(colour = """{"key":"berry","source":"default"}"""))
        rule.setOmni { AppointmentDetailScreen(v, onMove = {}, onBack = {}, onHandoff = {}) }
        waitFor { exists("colour-open") }
        rule.onNodeWithTag("colour-open").performClick()
        rule.onNodeWithTag("colour-orange").performClick()
        waitFor { exists("appt-error") }
        assertEquals(Key.BERRY, (v.state.value as DetailState.Loaded).appt.colour.key)
        assertNull(Feedback.message.value)
    }

    @Test fun `a second pick while one is out waits and is sent after it`() {
        fake.on("PUT", put, Answer.Reply(204, ""))
        val hold = fake.hold("PUT", put)
        val v = read(vm(), appt())
        val first = v.pickColour(Key.ORANGE)
        val second = v.pickColour(Key.TEAL)
        assertNotNull(second)
        waitFor { hold.isReached }
        assertEquals(1, fake.requestsTo("PUT", put).size)
        hold.release()
        runBlocking { first?.join(); second?.join() }
        assertEquals(listOf("""{"colour_key":"orange"}""", """{"colour_key":"teal"}"""), fake.requestsTo("PUT", put).map { it.body })
    }

    @Test fun `no colour row on a cancelled appointment`() {
        fake.on("GET", PATH, Answer.ok(appt(status = "cancelled", actions = "[]")))
        rule.setOmni { AppointmentDetailScreen(vm(), onMove = {}, onBack = {}, onHandoff = {}) }
        waitFor { exists("appt-title") }
        assertFalse(exists("colour-open"))
    }

    @Test fun `the member sees the colour row`() {
        fake.on("GET", PATH, Answer.ok(appt(actions = "[]", colour = """{"key":"berry","source":"default"}""")))
        rule.setOmni { AppointmentDetailScreen(vm(ActingRole.member), onMove = {}, onBack = {}, onHandoff = {}) }
        waitFor { exists("colour-open") }
        val expected = hebrew(K.COLOUR_ROW) + ": " + hebrew(K.COLOUR_NAME_BERRY)
        rule.onNodeWithTag("colour-open").assert(
            SemanticsMatcher("describes the colour") { it.config.getOrNull(SemanticsProperties.ContentDescription)?.contains(expected) == true },
        )
    }
}
