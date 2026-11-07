package dev.omni.pilot.desk

import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import dev.omni.pilot.ui.isolate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class DeskApprovalsScreenTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()
    private fun shown(text: String) = rule.onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isNotEmpty()

    private fun show(vararg items: String) {
        fake.on("GET", DeskFixtures.BASE, DeskFixtures.list(*items))
        val model = DeskApprovalsModel(fake.api, DeskFixtures.acting(fake))
        rule.setOmni { DeskApprovalsScreen(model, onBack = {}) }
        rule.waitUntil(5_000) { exists("desk-row-d1") || exists("desk-empty") }
    }

    @Test fun `a sign-in row hides its reference and an attach row shows it`() {
        show(
            DeskFixtures.json(id = "d1", kind = "sign_in", reference = "AB12CD"),
            DeskFixtures.json(id = "d2", kind = "attach", client = null, reference = "EF34AB"),
        )
        rule.waitUntil(5_000) { exists("desk-row-d2") }
        assertTrue(!exists("desk-reference-d1"))
        assertTrue(!shown("AB12CD"))
        assertTrue(exists("desk-reference-d2"))
        assertTrue(shown("EF34AB"))
    }

    @Test fun `the client tag shows for a sign-in row only`() {
        show(
            DeskFixtures.json(id = "d1", kind = "sign_in", client = "android"),
            DeskFixtures.json(id = "d2", kind = "sign_in", client = "windows"),
            DeskFixtures.json(id = "d3", kind = "attach", client = null),
        )
        rule.waitUntil(5_000) { exists("desk-row-d3") }
        assertTrue(exists("desk-client-d1"))
        assertTrue(shown(hebrew(K.DESK_CLIENT_ANDROID)))
        assertTrue(exists("desk-client-d2"))
        assertTrue(shown(hebrew(K.DESK_CLIENT_WINDOWS)))
        assertTrue(!exists("desk-client-d3"))
    }

    @Test fun `the staff badge shows for a staff request`() {
        show(
            DeskFixtures.json(id = "d1", member = null, staff = "s1" to "Noa"),
            DeskFixtures.json(id = "d2", member = "m1" to "Dana", staff = null),
        )
        rule.waitUntil(5_000) { exists("desk-row-d2") }
        assertTrue(exists("desk-staff-badge-d1"))
        assertTrue(shown(hebrew(K.DESK_STAFF_BADGE)))
        assertTrue(!exists("desk-staff-badge-d2"))
    }

    @Test fun `approve is disabled with neither a member nor a staff member`() {
        show(DeskFixtures.json(id = "d1", member = null, staff = null))
        rule.onNodeWithTag("desk-approve-d1").performScrollTo().assertIsNotEnabled()
        rule.onNodeWithTag("desk-decline-d1").assertIsEnabled()
        assertTrue(shown(hebrew(K.DESK_NO_MATCH)))
    }

    @Test fun `an empty list says nobody is waiting`() {
        show()
        assertTrue(shown(hebrew(K.DESK_EMPTY)))
    }

    @Test fun `the phone and time show for every row`() {
        show(DeskFixtures.json(id = "d1", phone = "+972509700001"))
        assertTrue(shown(isolate("+972509700001")))
        assertTrue(shown(isolate("10:00")))
    }

    @Test fun `the approve dialog of a sign-in request asks for the reference and confirms at six characters`() {
        show(DeskFixtures.json(id = "d1", kind = "sign_in"))
        rule.onNodeWithTag("desk-approve-d1").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("desk-dialog") }
        assertTrue(exists("desk-reference-input"))
        assertTrue(shown(hebrew(K.DESK_REFERENCE_FIELD)))
        rule.onNodeWithTag("desk-confirm").assertIsNotEnabled()
        rule.onNodeWithTag("desk-reference-input").performTextInput("ab12c")
        rule.onNodeWithTag("desk-confirm").assertIsNotEnabled()
        rule.onNodeWithTag("desk-reference-input").performTextInput("d")
        rule.waitUntil(5_000) { runCatching { rule.onNodeWithTag("desk-confirm").assertIsEnabled() }.isSuccess }
    }

    @Test fun `typing the reference and confirming sends it, then closes and reads the list again`() {
        fake.on("POST", "${DeskFixtures.BASE}/d1/approve", Answer.ok("""{"state":"approved","member_id":"m1"}"""))
        show(DeskFixtures.json(id = "d1", kind = "sign_in"))
        rule.onNodeWithTag("desk-approve-d1").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("desk-dialog") }
        rule.onNodeWithTag("desk-reference-input").performTextInput("ab12cd")
        rule.waitUntil(5_000) { runCatching { rule.onNodeWithTag("desk-confirm").assertIsEnabled() }.isSuccess }
        rule.onNodeWithTag("desk-confirm").performClick()
        rule.waitUntil(5_000) { !exists("desk-dialog") }
        assertTrue(fake.requestsTo("POST", "${DeskFixtures.BASE}/d1/approve").single().body.contains("\"reference\":\"AB12CD\""))
        rule.waitUntil(5_000) { fake.requestsTo("GET", DeskFixtures.BASE).size >= 2 }
    }

    // Live check 2026-11-08: the reload ran in the dialog's scope, which closing the dialog cancelled mid-read, so the
    // decided row stayed listed. The read is held until the dialog is gone, then its answer must still land.
    @Test fun `an approved row leaves the list even when the reload answers after the dialog closed`() {
        fake.on("POST", "${DeskFixtures.BASE}/d1/approve", Answer.ok("""{"state":"approved","member_id":"m1"}"""))
        fake.on("GET", DeskFixtures.BASE, DeskFixtures.list(DeskFixtures.json(id = "d1", kind = "sign_in")), DeskFixtures.list())
        val model = DeskApprovalsModel(fake.api, DeskFixtures.acting(fake))
        rule.setOmni { DeskApprovalsScreen(model, onBack = {}) }
        rule.waitUntil(5_000) { exists("desk-row-d1") }
        val reload = fake.hold("GET", DeskFixtures.BASE)
        rule.onNodeWithTag("desk-approve-d1").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("desk-dialog") }
        rule.onNodeWithTag("desk-reference-input").performTextInput("ab12cd")
        rule.waitUntil(5_000) { runCatching { rule.onNodeWithTag("desk-confirm").assertIsEnabled() }.isSuccess }
        rule.onNodeWithTag("desk-confirm").performClick()
        rule.waitUntil(5_000) { reload.isReached }
        rule.waitUntil(5_000) { !exists("desk-dialog") }
        reload.release()
        rule.waitUntil(5_000) { exists("desk-empty") }
    }

    @Test fun `a declined row leaves the list even when the reload answers after the dialog closed`() {
        fake.on("POST", "${DeskFixtures.BASE}/d1/decline", Answer.ok("""{"state":"declined"}"""))
        fake.on("GET", DeskFixtures.BASE, DeskFixtures.list(DeskFixtures.json(id = "d1", kind = "sign_in")), DeskFixtures.list())
        val model = DeskApprovalsModel(fake.api, DeskFixtures.acting(fake))
        rule.setOmni { DeskApprovalsScreen(model, onBack = {}) }
        rule.waitUntil(5_000) { exists("desk-row-d1") }
        val reload = fake.hold("GET", DeskFixtures.BASE)
        rule.onNodeWithTag("desk-decline-d1").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("desk-dialog") }
        rule.onNodeWithTag("desk-confirm").performClick()
        rule.waitUntil(5_000) { reload.isReached }
        rule.waitUntil(5_000) { !exists("desk-dialog") }
        reload.release()
        rule.waitUntil(5_000) { exists("desk-empty") }
    }

    @Test fun `a wrong reference keeps the dialog open with its message`() {
        fake.on("POST", "${DeskFixtures.BASE}/d1/approve", Answer.problem(422, "DESK_REFERENCE_MISMATCH"))
        show(DeskFixtures.json(id = "d1", kind = "sign_in"))
        rule.onNodeWithTag("desk-approve-d1").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("desk-dialog") }
        rule.onNodeWithTag("desk-reference-input").performTextInput("ab12cd")
        rule.waitUntil(5_000) { runCatching { rule.onNodeWithTag("desk-confirm").assertIsEnabled() }.isSuccess }
        rule.onNodeWithTag("desk-confirm").performClick()
        rule.waitUntil(5_000) { exists("desk-dialog-error") }
        assertTrue(exists("desk-dialog"))
        assertEquals(1, fake.requestsTo("GET", DeskFixtures.BASE).size)
    }

    @Test fun `the approve dialog of an attach request shows the reference to check and no field`() {
        show(DeskFixtures.json(id = "d1", kind = "attach", client = null, reference = "EF34AB"))
        rule.onNodeWithTag("desk-approve-d1").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("desk-dialog") }
        assertTrue(!exists("desk-reference-input"))
        rule.onNodeWithTag("desk-confirm").assertIsEnabled()
    }

    @Test fun `declining asks for no reference`() {
        fake.on("POST", "${DeskFixtures.BASE}/d1/decline", Answer.ok("""{"state":"declined"}"""))
        show(DeskFixtures.json(id = "d1", kind = "sign_in"))
        rule.onNodeWithTag("desk-decline-d1").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("desk-dialog") }
        assertTrue(!exists("desk-reference-input"))
        assertTrue(shown(hebrew(K.DESK_CONFIRM_DECLINE)))
        rule.onNodeWithTag("desk-confirm").performClick()
        rule.waitUntil(5_000) { !exists("desk-dialog") }
        assertEquals(1, fake.requestsTo("POST", "${DeskFixtures.BASE}/d1/decline").size)
    }
}
