package dev.omni.pilot.account

import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import dev.omni.pilot.appointments.AppointmentChanges
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import dev.omni.pilot.ui.Feedback
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import org.junit.Assert.assertEquals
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
class AppointmentColoursSectionTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()

    @Before fun clean() = Feedback.clear()

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    private fun body(kind: String, key: String, source: String) = Answer.ok(
        """{"types":[{"appointment_type_id":"t1","kind":"$kind","name_he":"HEBNAME","name_en":"Session","colour":{"key":"$key","source":"$source"}}]}""",
    )

    private fun show(vararg reads: Answer) {
        fake.on("GET", "/me/colours", *reads)
        val vm = AppointmentColoursViewModel(fake.api, CoroutineScope(Dispatchers.Unconfined))
        rule.setOmni { AppointmentColoursSection(vm) }
    }

    @Test fun `lists each type with its colour`() {
        show(body("trainer_session", "teal", "type"))
        rule.waitUntil(5_000) { exists("type-colour-t1") }
        rule.onNodeWithTag("appointment-colours").assertExists()
        rule.onNodeWithTag("type-colour-dot-t1", useUnmergedTree = true).assertExists()
        rule.onNodeWithTag("type-colour-t1").assertTextContains("HEBNAME", substring = true)
        rule.onNodeWithTag("type-colour-t1").assertTextContains(hebrew(K.COLOUR_NAME_TEAL), substring = true)
    }

    @Test fun `the default names the kind colour`() {
        show(body("consultant_meeting", "berry", "default"))
        rule.waitUntil(5_000) { exists("type-colour-t1") }
        rule.onNodeWithTag("type-colour-t1").performClick()
        rule.onNodeWithTag("colour-default").assertIsSelected()
        rule.onNodeWithTag("colour-default").assertTextContains(
            hebrew(K.COLOUR_DEFAULT_NAMED, "name" to hebrew(K.COLOUR_NAME_BERRY)), substring = true,
        )
    }

    @Test fun `a type pick sends the key and reloads`() {
        fake.on("PUT", "/me/colours/types/t1", Answer.ok("{}"))
        show(body("trainer_session", "blue", "default"), body("trainer_session", "orange", "type"))
        rule.waitUntil(5_000) { exists("type-colour-t1") }
        rule.onNodeWithTag("type-colour-t1").performClick()
        rule.onNodeWithTag("colour-orange").performClick()
        rule.waitUntil(5_000) { fake.requestsTo("GET", "/me/colours").size == 2 }
        assertEquals("""{"colour_key":"orange"}""", fake.requestsTo("PUT", "/me/colours/types/t1").single().body)
        rule.waitUntil(5_000) { !exists("colour-dialog") }
        rule.onNodeWithTag("type-colour-t1").assertTextContains(hebrew(K.COLOUR_NAME_ORANGE), substring = true)
    }

    @Test fun `default sends null`() {
        fake.on("PUT", "/me/colours/types/t1", Answer.ok("{}"))
        show(body("trainer_session", "orange", "type"), body("trainer_session", "blue", "default"))
        rule.waitUntil(5_000) { exists("type-colour-t1") }
        rule.onNodeWithTag("type-colour-t1").performClick()
        rule.onNodeWithTag("colour-orange").assertIsSelected()
        rule.onNodeWithTag("colour-default").performClick()
        rule.waitUntil(5_000) { fake.requestsTo("PUT", "/me/colours/types/t1").isNotEmpty() }
        assertEquals("""{"colour_key":null}""", fake.requestsTo("PUT", "/me/colours/types/t1").single().body)
    }

    @Test fun `a type pick refreshes an open detail`() {
        fake.on("PUT", "/me/colours/types/t1", Answer.ok("{}"))
        show(body("trainer_session", "blue", "default"), body("trainer_session", "teal", "type"))
        rule.waitUntil(5_000) { exists("type-colour-t1") }
        val before = AppointmentChanges.version.value
        rule.onNodeWithTag("type-colour-t1").performClick()
        rule.onNodeWithTag("colour-teal").performClick()
        rule.waitUntil(5_000) { AppointmentChanges.version.value > before }
    }

    @Test fun `a type pick shows no feedback`() {
        fake.on("PUT", "/me/colours/types/t1", Answer.ok("{}"))
        show(body("trainer_session", "blue", "default"), body("trainer_session", "teal", "type"))
        rule.waitUntil(5_000) { exists("type-colour-t1") }
        val before = AppointmentChanges.version.value
        rule.onNodeWithTag("type-colour-t1").performClick()
        rule.onNodeWithTag("colour-teal").performClick()
        rule.waitUntil(5_000) { AppointmentChanges.version.value > before }
        assertNull(Feedback.message.value)
        assertNull(Feedback.note.value)
    }

    @Test fun `a failed read shows retry`() {
        show(Answer.problem(500, "INTERNAL"), body("trainer_session", "blue", "default"))
        rule.waitUntil(5_000) { exists("colours-retry") }
        assertTrue(exists("colours-error"))
        rule.onNodeWithTag("colours-retry").performClick()
        rule.waitUntil(5_000) { exists("type-colour-t1") }
        assertTrue(!exists("colours-retry"))
    }

    @Test fun `a failed reload after a good pick shows a banner with retry and the list stays`() {
        fake.on("PUT", "/me/colours/types/t1", Answer.ok("{}"))
        show(body("trainer_session", "blue", "default"), Answer.problem(500, "INTERNAL"), body("trainer_session", "orange", "type"))
        rule.waitUntil(5_000) { exists("type-colour-t1") }
        rule.onNodeWithTag("type-colour-t1").performClick()
        rule.onNodeWithTag("colour-orange").performClick()
        rule.waitUntil(5_000) { exists("colours-retry") }
        assertTrue(exists("colours-error"))
        assertTrue(exists("type-colour-t1"))
        rule.onNodeWithTag("colours-retry").performClick()
        rule.waitUntil(5_000) { !exists("colours-retry") }
        assertTrue(!exists("colours-error"))
        rule.onNodeWithTag("type-colour-t1").assertTextContains(hebrew(K.COLOUR_NAME_ORANGE), substring = true)
    }

    @Test fun `the first read shows a loading line until the list arrives`() {
        val hold = fake.hold("GET", "/me/colours")
        show(body("trainer_session", "teal", "type"))
        rule.waitUntil(5_000) { hold.isReached }
        rule.waitForIdle()
        assertTrue(exists("colours-loading"))
        assertTrue(!exists("colours-error"))
        hold.release()
        rule.waitUntil(5_000) { exists("type-colour-t1") }
        assertTrue(!exists("colours-loading"))
    }

    @Test fun `there is no Back button, Android back is left to the host`() {
        show(body("trainer_session", "teal", "type"))
        rule.waitUntil(5_000) { exists("type-colour-t1") }
        rule.onNodeWithTag("colours-back").assertDoesNotExist()
    }
}
