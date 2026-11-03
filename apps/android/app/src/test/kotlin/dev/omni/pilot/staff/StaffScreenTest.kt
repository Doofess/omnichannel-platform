package dev.omni.pilot.staff

import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.staff.StaffFixtures.STAFF
import dev.omni.pilot.strings.Form
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.strings.StringContext
import dev.omni.pilot.strings.Strings
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import dev.omni.pilot.ui.Feedback
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class StaffScreenTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()

    @Before fun clean() = Feedback.clear()

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()
    private fun shown(text: String) = rule.onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isNotEmpty()
    private fun inRow(id: String, tag: String) = rule.onNode(hasTestTag(tag) and hasAnyAncestor(hasTestTag("staff-row-$id")))
    private fun type(tag: String, text: String) = rule.onNodeWithTag(tag).performScrollTo().performTextInput(text)
    private fun tap(tag: String) = rule.onNodeWithTag(tag).performScrollTo().performClick()
    /** Whether [text] is shown inside the node tagged [tag] (a container's texts are not merged). */
    private fun within(tag: String, text: String) =
        rule.onAllNodes(hasText(text, substring = true) and hasAnyAncestor(hasTestTag(tag))).fetchSemanticsNodes().isNotEmpty()
    private fun role(r: String) = hebrew("account.role.$r")

    private val list = StaffFixtures.list(
        StaffFixtures.row("s1", 3, "Dana Own", listOf("vice_manager")),
        StaffFixtures.row("s2", 12, "Avi Cohen", listOf("trainer", "receptionist"), state = "invited"),
        StaffFixtures.row("s9", 15, "Boss Man", listOf("manager", "trainer")),
    )

    private fun show(role: ActingRole, allowed: Boolean = true, onBack: () -> Unit = {}): StaffListModel {
        val model = StaffListModel(fake.api, StaffFixtures.acting(fake, role))
        rule.setOmni { StaffScreen(model, appScope(), allowed, onBack, {}) }
        return model
    }

    @Test fun `rows show number, name, you, labels in staff order, invited and the actions the rank allows`() {
        fake.on("GET", STAFF, list)
        show(ActingRole.vice_manager)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        assertTrue(within("staff-row-s2", "#12"))
        assertTrue(within("staff-row-s2", "Avi Cohen"))
        assertTrue(within("staff-row-s2", role("receptionist") + " · " + role("trainer")))
        assertTrue(within("staff-row-s2", hebrew(K.STAFF_INVITED)))
        assertTrue(within("staff-row-s1", hebrew(K.STAFF_YOU)))
        assertFalse(shown("Avi Cohen " + hebrew(K.STAFF_YOU)))
        // Review Focus 3: a vice manager has no Change roles or Remove on a row holding manager; the own row has no Remove.
        assertTrue(exists("staff-row-s9"))
        assertFalse(rule.onAllNodes(hasTestTag("staff-roles") and hasAnyAncestor(hasTestTag("staff-row-s9"))).fetchSemanticsNodes().isNotEmpty())
        assertFalse(rule.onAllNodes(hasTestTag("staff-remove") and hasAnyAncestor(hasTestTag("staff-row-s9"))).fetchSemanticsNodes().isNotEmpty())
        inRow("s1", "staff-roles").assertExists()
        assertFalse(rule.onAllNodes(hasTestTag("staff-remove") and hasAnyAncestor(hasTestTag("staff-row-s1"))).fetchSemanticsNodes().isNotEmpty())
        inRow("s2", "staff-remove").assertExists()
    }

    @Test fun `a branch manager sees Change roles but no Remove on a row holding manager`() {
        fake.on("GET", STAFF, list)
        show(ActingRole.manager)
        rule.waitUntil(5_000) { exists("staff-row-s9") }
        inRow("s9", "staff-roles").assertExists()
        assertFalse(rule.onAllNodes(hasTestTag("staff-remove") and hasAnyAncestor(hasTestTag("staff-row-s9"))).fetchSemanticsNodes().isNotEmpty())
        inRow("s2", "staff-remove").assertExists()
    }

    @Test fun `role labels about another person are neutral even for a feminine viewer`() {
        fake.on("GET", STAFF, StaffFixtures.list(StaffFixtures.row("s2", 12, "Avi Cohen", listOf("trainer"))))
        val model = StaffListModel(fake.api, StaffFixtures.acting(fake, ActingRole.manager))
        rule.setOmni(form = Form.feminine) { StaffScreen(model, appScope(), true, {}, {}) }
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        assertTrue(within("staff-row-s2", role("trainer")))
        assertTrue(role("trainer").contains("/"))
        tap("staff-add")
        rule.waitUntil(5_000) { exists("staff-dialog") }
        val feminine = Strings.t("account.role.trainer", StringContext(Lang.he, Form.feminine), emptyMap())
        assertTrue(feminine != role("trainer"))
        assertFalse("no chip or row in the viewer's form", rule.onAllNodesWithText(feminine, substring = true).fetchSemanticsNodes().isNotEmpty())
    }

    @Test fun `the screen pops itself when the acting role loses staff admin`() {
        fake.on("GET", STAFF, list)
        val model = StaffListModel(fake.api, StaffFixtures.acting(fake, ActingRole.manager))
        val allowed = mutableStateOf(true)
        var backed = 0
        var lost = 0
        rule.setOmni { StaffScreen(model, appScope(), allowed.value, { backed++ }, { lost++ }) }
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        assertEquals(0, lost)
        rule.runOnIdle { allowed.value = false }
        rule.waitUntil(5_000) { !exists("staff") }
        assertEquals("recomposed but no pop", 1, lost)
        rule.waitForIdle()
        assertEquals(1, lost)
        assertEquals("the lost-access pop is not the Back button", 0, backed)
        assertFalse(exists("staff"))
    }

    @Test fun `add offers the grantable chips, refuses no role and a bad phone, and sends nothing`() {
        fake.on("GET", STAFF, list)
        show(ActingRole.manager)
        rule.waitUntil(5_000) { exists("staff-add") }
        tap("staff-add")
        rule.waitUntil(5_000) { exists("staff-dialog") }
        // The offered chips are exactly what a branch manager may grant.
        assertFalse(exists("staff-chip-manager"))
        assertTrue(exists("staff-chip-vice_manager") && exists("staff-chip-trainer"))
        tap("staff-next")
        rule.waitUntil(5_000) { shown(hebrew(K.STAFF_ROLES_REQUIRED)) }
        assertFalse(exists("staff-summary"))
        type("staff-name", "Noa Levi")
        type("staff-phone", "12345")
        tap("staff-chip-trainer")
        tap("staff-next")
        rule.waitUntil(5_000) { shown(phoneInvalid) }
        assertFalse(exists("staff-summary"))
        assertEquals(0, fake.requestsTo("POST", STAFF).size)
    }

    private val phoneInvalid = Strings.errorMessage("PHONE_INVALID", StringContext(Lang.he, Form.slash))!!

    @Test fun `a good phone and role reach the confirmation, and Confirm sends the number as E164`() {
        fake.on("GET", STAFF, list)
        fake.on("POST", STAFF, Answer.ok(StaffFixtures.row("s5", 20, "Noa Levi", listOf("trainer"))))
        show(ActingRole.manager)
        rule.waitUntil(5_000) { exists("staff-add") }
        tap("staff-add")
        rule.waitUntil(5_000) { exists("staff-dialog") }
        type("staff-name", "Noa Levi")
        type("staff-phone", "050-123 4567")
        tap("staff-chip-trainer")
        tap("staff-next")
        rule.waitUntil(5_000) { exists("staff-summary") }
        assertTrue(within("staff-summary", role("trainer")))
        assertTrue(within("staff-summary", "+972501234567"))
        assertEquals(0, fake.requestsTo("POST", STAFF).size)
        tap("staff-confirm")
        rule.waitUntil(5_000) { !exists("staff-dialog") }
        assertTrue(fake.requestsTo("POST", STAFF).single().body.contains("\"phone_e164\":\"+972501234567\""))
        assertEquals(K.FEEDBACK_STAFF_ADDED, Feedback.message.value)
    }

    @Test fun `change roles keeps Continue off until something changed, then confirms the diff`() {
        fake.on("GET", STAFF, list)
        fake.on("POST", "$STAFF/s2/roles", Answer.ok(StaffFixtures.row("s2", 12, "Avi Cohen", listOf("trainer", "consultant"), version = 2)))
        show(ActingRole.manager)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        inRow("s2", "staff-roles").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("staff-dialog") }
        rule.onNodeWithTag("staff-next").assertIsNotEnabled()
        tap("staff-chip-consultant")
        tap("staff-chip-receptionist")
        rule.onNodeWithTag("staff-next").assertIsEnabled()
        type("staff-reason", "Moved")
        tap("staff-next")
        rule.waitUntil(5_000) { exists("staff-summary") }
        assertTrue(within("staff-summary", hebrew(K.STAFF_ADDED, "roles" to role("consultant"))))
        assertTrue(within("staff-summary", hebrew(K.STAFF_REMOVED, "roles" to role("receptionist"))))
        tap("staff-confirm")
        rule.waitUntil(5_000) { !exists("staff-dialog") }
        assertEquals(K.FEEDBACK_STAFF_ROLES_CHANGED, Feedback.message.value)
    }

    @Test fun `remove needs a reason and LAST_OWN_MANAGER_ROLE turns Confirm off`() {
        fake.on("GET", STAFF, list)
        fake.on("POST", "$STAFF/s2/deactivate", Answer.problem(409, "LAST_OWN_MANAGER_ROLE"))
        show(ActingRole.manager)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        inRow("s2", "staff-remove").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("staff-dialog") }
        tap("staff-next")
        rule.waitUntil(5_000) { shown(hebrew(K.COMMON_REASON_REQUIRED)) }
        assertFalse(exists("staff-summary"))
        type("staff-reason", "Left")
        tap("staff-next")
        rule.waitUntil(5_000) { exists("staff-summary") }
        tap("staff-confirm")
        rule.waitUntil(5_000) { exists("staff-error") }
        rule.waitUntil(5_000) { runCatching { rule.onNodeWithTag("staff-confirm").assertIsNotEnabled() }.isSuccess }
        assertEquals(1, fake.requestsTo("POST", "$STAFF/s2/deactivate").size)
    }
}
