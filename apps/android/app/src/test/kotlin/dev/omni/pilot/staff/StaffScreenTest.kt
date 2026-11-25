package dev.omni.pilot.staff

import dev.omni.pilot.testing.assertNotStarred
import dev.omni.pilot.testing.assertStarred
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.requests.RequestFixtures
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
import dev.omni.pilot.ui.tenure
import okhttp3.ResponseBody.Companion.toResponseBody
import kotlinx.coroutines.launch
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

    private fun photoNodes(id: String) =
        rule.onAllNodes(hasTestTag("staff-panel-photo") and hasAnyAncestor(hasTestTag("staff-row-$id")), useUnmergedTree = true).fetchSemanticsNodes()
    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()
    private fun shown(text: String) = rule.onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isNotEmpty()
    private fun has(id: String, tag: String) =
        rule.onAllNodes(hasTestTag(tag) and hasAnyAncestor(hasTestTag("staff-row-$id"))).fetchSemanticsNodes().isNotEmpty()
    /** Opens the row (a tap on its head) unless it is open. */
    private fun openRow(id: String) {
        // An open card is tall, so another row may be past the window and not composed yet.
        if (!exists("staff-row-$id")) rule.onNodeWithTag("staff-list").performScrollToNode(hasTestTag("staff-row-$id"))
        if (!has(id, "staff-row-open") && has(id, "staff-row-head")) rule.onNode(hasTestTag("staff-row-head") and hasAnyAncestor(hasTestTag("staff-row-$id"))).performScrollTo().performClick()
        rule.waitForIdle()
    }
    /** A control of the row: the row is opened first (its controls show only in the open section). */
    private fun inRow(id: String, tag: String): androidx.compose.ui.test.SemanticsNodeInteraction {
        openRow(id)
        return rule.onNode(hasTestTag(tag) and hasAnyAncestor(hasTestTag("staff-row-$id")))
    }
    private fun type(tag: String, text: String) = rule.onNodeWithTag(tag).performScrollTo().performTextInput(text)
    private fun replacePhone(tag: String, text: String) = rule.onNodeWithTag(tag).performScrollTo().performTextReplacement(text)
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

    private fun show(role: ActingRole, allowed: Boolean = true): StaffListModel {
        val model = StaffListModel(fake.api, StaffFixtures.acting(fake, role))
        rule.setOmni { StaffScreen(model, appScope(), allowed, {}) }
        return model
    }

    @Test fun `rows show number, name, you, labels in staff order, invited and the actions the rank allows`() {
        fake.on("GET", STAFF, list)
        show(ActingRole.vice_manager)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        assertTrue(within("staff-row-s2", "#12"))
        assertTrue(within("staff-row-s2", "Avi Cohen"))
        // The labels are words, each drawn with its icon, in staff order (the line is merged; its separator is a text of its own).
        assertTrue(within("staff-row-s2", role("receptionist")))
        assertTrue(within("staff-row-s2", role("trainer")))
        assertTrue(rule.onAllNodes(hasTestTag("role-icon-receptionist") and hasAnyAncestor(hasTestTag("staff-row-s2")), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty())
        assertTrue(rule.onAllNodes(hasTestTag("role-icon-trainer") and hasAnyAncestor(hasTestTag("staff-row-s2")), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty())
        val receptionist = rule.onNode(hasTestTag("role-word-receptionist") and hasAnyAncestor(hasTestTag("staff-row-s2")), useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
        val trainer = rule.onNode(hasTestTag("role-word-trainer") and hasAnyAncestor(hasTestTag("staff-row-s2")), useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
        assertTrue("receptionist before trainer in reading order (right to left)", receptionist.left > trainer.left || receptionist.top < trainer.top)
        assertTrue(within("staff-row-s2", hebrew(K.STAFF_INVITED)))
        assertTrue(within("staff-row-s1", hebrew(K.STAFF_YOU)))
        assertFalse(shown("Avi Cohen " + hebrew(K.STAFF_YOU)))
        // Review Focus 3: a vice manager has no Change roles on a row holding manager; and, holding no staff.access, no access switch anywhere (D499).
        assertTrue(exists("staff-row-s9"))
        assertFalse(rule.onAllNodes(hasTestTag("staff-roles") and hasAnyAncestor(hasTestTag("staff-row-s9"))).fetchSemanticsNodes().isNotEmpty())
        openRow("s2")
        assertFalse(exists("staff-access-switch"))
        inRow("s1", "staff-roles").assertExists().assertTextContains(hebrew(K.STAFF_CHANGE_ROLES))
    }

    @Test fun `a long list composes only the rows near the window until scrolled to`() {
        fake.on("GET", STAFF, StaffFixtures.list(*Array(40) { StaffFixtures.row("x${it + 1}", it + 1, "Person ${it + 1}", listOf("trainer")) }))
        show(ActingRole.manager)
        rule.waitUntil(5_000) { exists("staff-row-x1") }
        rule.onNodeWithTag("staff-row-x40").assertDoesNotExist()
        rule.onNodeWithTag("staff-list").performScrollToNode(hasTestTag("staff-row-x40"))
        rule.onNodeWithTag("staff-row-x40").assertExists()
        rule.onNodeWithTag("staff-row-x1").assertDoesNotExist()
    }

    @Test fun `a branch manager sees Change roles but no access switch on a row holding manager or on the own row`() {
        fake.on("GET", STAFF, list)
        show(ActingRole.manager)
        rule.waitUntil(5_000) { exists("staff-row-s9") }
        inRow("s9", "staff-roles").assertExists()
        assertFalse(has("s9", "staff-access-switch"))
        openRow("s1")
        assertFalse(has("s1", "staff-access-switch"))
        inRow("s2", "staff-access-switch").assertExists()
        assertTrue(within("staff-row-s2", hebrew(K.STAFF_ACCESS_LABEL)))
        assertFalse("no Remove from branch any more", exists("staff-remove"))
    }

    @Test fun `role labels about another person are neutral even for a feminine viewer`() {
        fake.on("GET", STAFF, StaffFixtures.list(StaffFixtures.row("s2", 12, "Avi Cohen", listOf("trainer"))))
        val model = StaffListModel(fake.api, StaffFixtures.acting(fake, ActingRole.manager))
        rule.setOmni(form = Form.feminine) { StaffScreen(model, appScope(), true, {}) }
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
        var lost = 0
        rule.setOmni { StaffScreen(model, appScope(), allowed.value, { lost++ }) }
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        assertEquals(0, lost)
        rule.runOnIdle { allowed.value = false }
        rule.waitUntil(5_000) { !exists("staff") }
        assertEquals("recomposed but no pop", 1, lost)
        rule.waitForIdle()
        assertEquals(1, lost)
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
        // Each role chip draws its icon before the word.
        for (r in listOf("vice_manager", "trainer")) {
            assertTrue(r, rule.onAllNodes(hasTestTag("staff-chip-$r-leading-icon"), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty())
        }
        tap("staff-next")
        rule.waitUntil(5_000) { shown(hebrew(K.STAFF_ROLES_REQUIRED)) }
        assertFalse(exists("staff-summary"))
        type("staff-name-en", "Noa Levi")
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
        type("staff-name-en", "Noa Levi")
        type("staff-phone", "050-123 4567")
        type("staff-started-on", "15012020")
        tap("staff-chip-trainer")
        tap("staff-next")
        rule.waitUntil(5_000) { exists("staff-summary") }
        assertTrue(within("staff-summary", role("trainer")))
        assertTrue(within("staff-summary", "050-123-4567"))
        assertEquals(0, fake.requestsTo("POST", STAFF).size)
        tap("staff-confirm")
        rule.waitUntil(5_000) { !exists("staff-dialog") }
        assertTrue(fake.requestsTo("POST", STAFF).single().body.contains("\"phone_e164\":\"+972501234567\""))
        assertEquals(K.FEEDBACK_STAFF_ADDED, Feedback.message.value)
    }

    @Test fun `the add confirmation of a person with no name says no name yet, not none in brackets`() {
        fake.on("GET", STAFF, list)
        show(ActingRole.manager)
        rule.waitUntil(5_000) { exists("staff-add") }
        tap("staff-add")
        rule.waitUntil(5_000) { exists("staff-dialog") }
        type("staff-phone", "050-123 4567")
        type("staff-started-on", "15012020")
        tap("staff-chip-trainer")
        tap("staff-next")
        rule.waitUntil(5_000) { exists("staff-summary") }
        val sentence = hebrew(K.STAFF_CONFIRM_ADD, "name" to hebrew(K.PERSON_NO_NAME), "phone" to "050-123-4567", "roles" to role("trainer"))
        assertTrue(sentence, within("staff-summary", sentence))
        // The names line under it keeps the "none" word.
        assertTrue(within("staff-summary", hebrew(K.NAMES_CONFIRM, "he" to hebrew(K.NAMES_NONE), "en" to hebrew(K.NAMES_NONE))))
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

    private val accessUrl = "$STAFF/s2/access"
    private val futureUrl = "$STAFF/s2/future-appointments"

    @Test fun `turning access off loads the count, asks, and sends OFF with the row version on the danger button`() {
        fake.on("GET", STAFF, list)
        fake.on("GET", futureUrl, Answer.ok("""{"count":3}"""))
        fake.on("PUT", accessUrl, Answer.ok(StaffFixtures.row("s2", 12, "Avi Cohen", listOf("trainer"), version = 2, access = "off")))
        show(ActingRole.manager)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        inRow("s2", "staff-access-switch").assertIsOn().performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("staff-access-dialog") }
        assertTrue(within("staff-access-dialog", hebrew(K.STAFF_ACCESS_CONFIRM_TITLE, "name" to "Avi Cohen")))
        assertTrue(within("staff-access-dialog", hebrew(K.STAFF_ACCESS_CONFIRM_BODY)))
        assertTrue(within("staff-access-dialog", hebrew(K.STAFF_ACCESS_CONFIRM_FUTURE, "count" to "3")))
        assertEquals("nothing sent before the button", 0, fake.requestsTo("PUT", accessUrl).size)
        tap("staff-access-turn-off")
        rule.waitUntil(5_000) { !exists("staff-access-dialog") }
        val sent = fake.requestsTo("PUT", accessUrl).single().body
        assertTrue(sent, sent.contains("\"access\":\"off\"") && sent.contains("\"expected_version\":1"))
    }

    @Test fun `a count that fails to load still opens the dialog, without the count line`() {
        fake.on("GET", STAFF, list)
        fake.on("GET", futureUrl, Answer.problem(500, "INTERNAL"))
        show(ActingRole.manager)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        inRow("s2", "staff-access-switch").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("staff-access-dialog") }
        assertTrue(within("staff-access-dialog", hebrew(K.STAFF_ACCESS_CONFIRM_BODY)))
        assertFalse(exists("staff-access-future"))
        tap("staff-access-cancel")
        rule.waitUntil(5_000) { !exists("staff-access-dialog") }
        assertEquals(0, fake.requestsTo("PUT", accessUrl).size)
    }

    @Test fun `an off row is tagged and its switch is off, and turning it on sends ON at once with no dialog`() {
        fake.on("GET", STAFF, StaffFixtures.list(StaffFixtures.row("s2", 12, "Avi Cohen", listOf("trainer"), version = 4, access = "off")))
        fake.on("PUT", accessUrl, Answer.ok(StaffFixtures.row("s2", 12, "Avi Cohen", listOf("trainer"), version = 5)))
        show(ActingRole.manager)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        assertTrue(within("staff-row-s2", hebrew(K.STAFF_ACCESS_OFF_TAG)))
        inRow("s2", "staff-access-switch").assertIsOff().performScrollTo().performClick()
        rule.waitUntil(5_000) { fake.requestsTo("PUT", accessUrl).isNotEmpty() }
        assertFalse(exists("staff-access-dialog"))
        assertEquals(0, fake.requestsTo("GET", futureUrl).size)
        assertTrue(fake.requestsTo("PUT", accessUrl).single().body.contains("\"access\":\"on\""))
    }

    @Test fun `an on row has no tag`() {
        fake.on("GET", STAFF, list)
        show(ActingRole.manager)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        assertFalse(exists("staff-access-tag"))
    }

    @Test fun `a refused write shows the server's message above the list`() {
        fake.on("GET", STAFF, list)
        fake.on("GET", futureUrl, Answer.ok("""{"count":0}"""))
        fake.on("PUT", accessUrl, Answer.problem(409, "VERSION_CONFLICT"))
        show(ActingRole.manager)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        inRow("s2", "staff-access-switch").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("staff-access-dialog") }
        tap("staff-access-turn-off")
        rule.waitUntil(5_000) { fake.requestsTo("PUT", accessUrl).isNotEmpty() }
        rule.waitForIdle()
        // The banner is above the list; the open card is tall, so it is past the window until scrolled to.
        rule.onNodeWithTag("staff-list").performScrollToNode(hasTestTag("staff-access-error"))
        rule.waitUntil(5_000) { exists("staff-access-error") }
        assertTrue(rule.onAllNodes(hasTestTag("staff-access-error") and hasText(Strings.errorMessage("VERSION_CONFLICT", StringContext(Lang.he, Form.slash))!!)).fetchSemanticsNodes().isNotEmpty())
    }

    // ---- sign out of all devices and the number change (plan P2, Task 6) ----

    private val accountPerms = arrayOf("staff.admin", "staff.sessions_revoke", "accounts.recover")

    private fun showWith(role: ActingRole, vararg permissions: String): StaffListModel {
        val model = StaffListModel(fake.api, ActingContext(fake.api, "b1", role, RequestFixtures.me(role, "s1", *permissions)))
        rule.setOmni { StaffScreen(model, appScope(), true, {}) }
        return model
    }

    private fun inRowExists(id: String, tag: String): Boolean {
        openRow(id)
        return has(id, tag)
    }

    @Test fun `the account buttons show on a row the actor outranks and hide on the own row and on a higher row`() {
        fake.on("GET", STAFF, list)
        showWith(ActingRole.vice_manager, *accountPerms)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        assertTrue(inRowExists("s2", "staff-revoke-sessions"))
        assertTrue(inRowExists("s2", "staff-recover"))
        assertFalse("own row", inRowExists("s1", "staff-revoke-sessions") || inRowExists("s1", "staff-recover"))
        assertFalse("a manager outranks a vice manager", inRowExists("s9", "staff-revoke-sessions") || inRowExists("s9", "staff-recover"))
    }

    @Test fun `each account button needs its own permission`() {
        fake.on("GET", STAFF, list)
        showWith(ActingRole.manager, "staff.admin", "accounts.recover")
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        assertTrue(inRowExists("s2", "staff-recover"))
        assertFalse(inRowExists("s2", "staff-revoke-sessions"))
    }

    @Test fun `no account button without the permissions`() {
        fake.on("GET", STAFF, list)
        showWith(ActingRole.manager, "staff.admin")
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        assertFalse(inRowExists("s2", "staff-revoke-sessions") || inRowExists("s2", "staff-recover"))
    }

    @Test fun `signing a staff member out of all devices sends the reason to the staff path`() {
        fake.on("GET", STAFF, list)
        fake.on("POST", "$STAFF/s2/sessions/revoke", Answer.ok("""{"revoked_sessions":1,"revoked_devices":1}"""))
        showWith(ActingRole.manager, *accountPerms)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        inRow("s2", "staff-revoke-sessions").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("revoke-dialog") }
        assertTrue(shown(hebrew(K.SESSIONS_REVOKE_CONFIRM, "name" to "Avi Cohen")))
        type("revoke-reason", "Left the company")
        tap("revoke-confirm")
        rule.waitUntil(5_000) { !exists("revoke-dialog") }
        assertEquals(1, fake.requestsTo("POST", "$STAFF/s2/sessions/revoke").size)
        assertEquals(K.SESSIONS_REVOKED, Feedback.message.value)
    }

    @Test fun `a number change reloads the list so the new phone shows`() {
        fake.on("GET", STAFF, list, StaffFixtures.list(StaffFixtures.row("s2", 12, "Avi Cohen", listOf("trainer"), phone = "+972509700002")))
        fake.on("POST", "/branches/b1/recoveries", Answer.ok("""{"recovery_id":"r1","state":"completed","revoked_sessions":0,"revoked_devices":0}"""))
        showWith(ActingRole.manager, *accountPerms)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        inRow("s2", "staff-recover").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("recovery-dialog") }
        replacePhone("recovery-phone", "0509700002")
        tap("recovery-id-checked")
        type("recovery-reason", "New SIM")
        tap("recovery-confirm")
        rule.waitUntil(5_000) { !exists("recovery-dialog") }
        rule.waitUntil(5_000) { fake.requestsTo("GET", STAFF).size >= 2 }
        rule.waitUntil(5_000) { within("staff-row-s2", "050-970-0002") }
        assertEquals(1, fake.requestsTo("POST", "/branches/b1/recoveries").size)
        assertEquals(K.RECOVERY_DONE, Feedback.message.value)
    }

    // Live check 2026-11-08: the reload after a decision ran in the window's scope, which closing the window cancelled
    // mid-read. The list read is held until the window is gone, then its answer must still land.
    @Test fun `the new phone shows even when the list read answers after the window closed`() {
        fake.on("GET", STAFF, list, StaffFixtures.list(StaffFixtures.row("s2", 12, "Avi Cohen", listOf("trainer"), phone = "+972509700002")))
        fake.on("POST", "/branches/b1/recoveries", Answer.ok("""{"recovery_id":"r1","state":"completed","revoked_sessions":0,"revoked_devices":0}"""))
        showWith(ActingRole.manager, *accountPerms)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        val reload = fake.hold("GET", STAFF)
        inRow("s2", "staff-recover").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("recovery-dialog") }
        replacePhone("recovery-phone", "0509700002")
        tap("recovery-id-checked")
        type("recovery-reason", "New SIM")
        tap("recovery-confirm")
        rule.waitUntil(5_000) { reload.isReached }
        rule.waitUntil(5_000) { !exists("recovery-dialog") }
        reload.release()
        rule.waitUntil(5_000) { within("staff-row-s2", "050-970-0002") }
    }

    @Test fun `there is no Back button, Android back is left to the host`() {
        fake.on("GET", STAFF, list)
        show(ActingRole.vice_manager)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        rule.onNodeWithTag("staff-back-screen").assertDoesNotExist()
    }

    @Test fun `the names button follows the rank rule and its window sends expected_version`() {
        val rows = StaffFixtures.list(
            StaffFixtures.row("s2", 12, "Avi Cohen", listOf("trainer"), version = 5, nameHe = "אבי"),
            StaffFixtures.row("s9", 15, "Boss Man", listOf("manager")),
        )
        fake.on("GET", STAFF, rows)
        fake.on("PATCH", "$STAFF/s2/names", Answer.ok(StaffFixtures.row("s2", 12, "Avi Cohen", listOf("trainer"), version = 6)))
        show(ActingRole.vice_manager)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        assertTrue(inRow("s2", "staff-names").fetchSemanticsNode() != null)
        inRow("s2", "staff-names").assertTextContains(hebrew(K.DETAILS_EDIT))
        assertFalse(has("s9", "staff-names"))
        inRow("s2", "staff-names").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("edit-names-dialog") }
        type("edit-names-en", "Avi")
        tap("edit-names-confirm")
        rule.waitUntil(5_000) { fake.requestsTo("PATCH", "$STAFF/s2/names").isNotEmpty() }
        assertTrue(fake.requestsTo("PATCH", "$STAFF/s2/names")[0].body.contains("\"expected_version\":5"))
    }

    @Test fun `the staff edit form has no email or home address field`() {
        fake.on("GET", STAFF, StaffFixtures.list(StaffFixtures.row("s2", 12, "Avi Cohen", listOf("trainer"), version = 5, nameHe = "אבי")))
        show(ActingRole.vice_manager)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        inRow("s2", "staff-names").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("edit-names-dialog") }
        assertTrue(exists("edit-details-gender-male") && exists("edit-details-birth-date"))
        assertFalse(exists("edit-details-email"))
        assertFalse(exists("edit-details-address"))
    }

    @Test fun `staff edit sends gender and birth date to the details endpoint`() {
        fake.on("GET", STAFF, StaffFixtures.list(StaffFixtures.row("s2", 12, "Avi Cohen", listOf("trainer"), version = 5, nameHe = "אבי")))
        fake.on("PATCH", "$STAFF/s2/details", Answer.ok(StaffFixtures.row("s2", 12, "Avi Cohen", listOf("trainer"), version = 6, gender = "male", birthDate = "1990-01-31")))
        show(ActingRole.vice_manager)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        inRow("s2", "staff-names").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("edit-names-dialog") }
        tap("edit-details-gender-male")
        type("edit-details-birth-date", "31011990")
        tap("edit-names-confirm")
        rule.waitUntil(5_000) { fake.requestsTo("PATCH", "$STAFF/s2/details").isNotEmpty() }
        val body = fake.requestsTo("PATCH", "$STAFF/s2/details")[0].body
        assertTrue(body, body.contains("\"gender\":\"male\"") && body.contains("\"birth_date\":\"1990-01-31\"") && body.contains("\"expected_version\":5"))
        assertTrue("no names call when the names did not change", fake.requestsTo("PATCH", "$STAFF/s2/names").isEmpty())
    }

    // ---- D500: moving a client's number to staff ----

    private val clientMove = Answer.problem(
        409, "CLIENT_MOVE_CONFIRMATION_REQUIRED",
        """"client":{"member_id":"m7","name":"Dana Levi","workouts_left":4}""",
    )

    @Test fun `a staff create answered CLIENT_MOVE shows the confirmation, Cancel keeps the form and Move to staff resends with move_client`() {
        fake.on("GET", STAFF, list)
        fake.on("POST", STAFF, clientMove, clientMove, Answer.ok(StaffFixtures.row("s5", 20, "Noa Levi", listOf("trainer"))))
        show(ActingRole.manager)
        rule.waitUntil(5_000) { exists("staff-add") }
        tap("staff-add")
        rule.waitUntil(5_000) { exists("staff-dialog") }
        type("staff-name-en", "Noa Levi")
        type("staff-phone", "050-123 4567")
        type("staff-started-on", "15012020")
        tap("staff-chip-trainer")
        tap("staff-next")
        rule.waitUntil(5_000) { exists("staff-summary") }
        tap("staff-confirm")
        rule.waitUntil(5_000) { exists("staff-move-dialog") }
        assertTrue(within("staff-move-dialog", hebrew(K.STAFF_CLIENT_MOVE_TITLE, "name" to "Dana Levi")))
        assertTrue(within("staff-move-dialog", hebrew(K.STAFF_CLIENT_MOVE_BODY, "count" to 4)))
        assertEquals("nothing resent before the button", 1, fake.requestsTo("POST", STAFF).size)
        tap("staff-move-cancel")
        rule.waitUntil(5_000) { !exists("staff-move-dialog") }
        // The form is back as typed.
        assertTrue(exists("staff-phone"))
        assertTrue(rule.onAllNodes(hasTestTag("staff-phone") and hasText("050-123 4567")).fetchSemanticsNodes().isNotEmpty())
        tap("staff-next")
        rule.waitUntil(5_000) { exists("staff-summary") }
        tap("staff-confirm")
        rule.waitUntil(5_000) { exists("staff-move-dialog") }
        tap("staff-move-confirm")
        rule.waitUntil(5_000) { !exists("staff-dialog") }
        val sent = fake.requestsTo("POST", STAFF)
        assertEquals(3, sent.size)
        assertTrue(sent.last().body, sent.last().body.contains("\"move_client\":true"))
        assertFalse(sent.first().body.contains("move_client"))
    }

    @Test fun `turning access on answered CLIENT_MOVE shows the same confirmation, and Move to staff sends ON with move_client`() {
        fake.on("GET", STAFF, StaffFixtures.list(StaffFixtures.row("s2", 12, "Avi Cohen", listOf("trainer"), version = 4, access = "off")))
        fake.on("PUT", accessUrl, clientMove, Answer.ok(StaffFixtures.row("s2", 12, "Avi Cohen", listOf("trainer"), version = 5)))
        show(ActingRole.manager)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        inRow("s2", "staff-access-switch").assertIsOff().performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("staff-move-dialog") }
        assertTrue(within("staff-move-dialog", hebrew(K.STAFF_CLIENT_MOVE_TITLE, "name" to "Dana Levi")))
        assertFalse("the access error line is not used for the question", exists("staff-access-error"))
        assertEquals(1, fake.requestsTo("PUT", accessUrl).size)
        tap("staff-move-confirm")
        rule.waitUntil(5_000) { !exists("staff-move-dialog") && fake.requestsTo("PUT", accessUrl).size == 2 }
        val sent = fake.requestsTo("PUT", accessUrl).last().body
        assertTrue(sent, sent.contains("\"access\":\"on\"") && sent.contains("\"move_client\":true") && sent.contains("\"expected_version\":4"))
    }

    @Test fun `one frozen workout shows the singular move question`() {
        val one = Answer.problem(
            409, "CLIENT_MOVE_CONFIRMATION_REQUIRED",
            """"client":{"member_id":"m7","name":"Dana Levi","workouts_left":1}""",
        )
        fake.on("GET", STAFF, StaffFixtures.list(StaffFixtures.row("s2", 12, "Avi Cohen", listOf("trainer"), version = 4, access = "off")))
        fake.on("PUT", accessUrl, one)
        show(ActingRole.manager)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        inRow("s2", "staff-access-switch").assertIsOff().performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("staff-move-dialog") }
        assertTrue(within("staff-move-dialog", hebrew(K.STAFF_CLIENT_MOVE_BODY_ONE)))
        assertFalse(within("staff-move-dialog", hebrew(K.STAFF_CLIENT_MOVE_BODY, "count" to 1)))
    }

    @Test fun `a confirmed access-on retry answered CLIENT_MOVE again asks again naming the other client`() {
        val other = Answer.problem(
            409, "CLIENT_MOVE_CONFIRMATION_REQUIRED",
            """"client":{"member_id":"m8","name":"Ron Katz","workouts_left":2}""",
        )
        fake.on("GET", STAFF, StaffFixtures.list(StaffFixtures.row("s2", 12, "Avi Cohen", listOf("trainer"), version = 4, access = "off")))
        fake.on("PUT", accessUrl, clientMove, other)
        show(ActingRole.manager)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        inRow("s2", "staff-access-switch").assertIsOff().performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("staff-move-dialog") }
        tap("staff-move-confirm")
        rule.waitUntil(5_000) { fake.requestsTo("PUT", accessUrl).size == 2 && exists("staff-move-dialog") }
        assertTrue(within("staff-move-dialog", hebrew(K.STAFF_CLIENT_MOVE_TITLE, "name" to "Ron Katz")))
    }

    @Test fun `cancelling the access-on move confirmation sends nothing more`() {
        fake.on("GET", STAFF, StaffFixtures.list(StaffFixtures.row("s2", 12, "Avi Cohen", listOf("trainer"), version = 4, access = "off")))
        fake.on("PUT", accessUrl, clientMove)
        show(ActingRole.manager)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        inRow("s2", "staff-access-switch").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("staff-move-dialog") }
        tap("staff-move-cancel")
        rule.waitUntil(5_000) { !exists("staff-move-dialog") }
        assertEquals(1, fake.requestsTo("PUT", accessUrl).size)
    }

    @Test fun `add stars the phone and the roles, and not the names`() {
        fake.on("GET", STAFF, list)
        show(ActingRole.manager)
        rule.waitUntil(5_000) { exists("staff-add") }
        tap("staff-add")
        rule.waitUntil(5_000) { exists("staff-dialog") }
        rule.onNodeWithTag("staff-phone", useUnmergedTree = true).assertStarred()
        rule.onNodeWithTag("staff-roles-label", useUnmergedTree = true).assertStarred()
        rule.onNodeWithTag("staff-name-he", useUnmergedTree = true).assertNotStarred()
        rule.onNodeWithTag("staff-name-en", useUnmergedTree = true).assertNotStarred()
    }

    @Test fun `change roles stars the roles and the reason`() {
        fake.on("GET", STAFF, list)
        show(ActingRole.manager)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        inRow("s2", "staff-roles").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("staff-dialog") }
        rule.onNodeWithTag("staff-roles-label", useUnmergedTree = true).assertStarred()
        rule.onNodeWithTag("staff-reason", useUnmergedTree = true).assertStarred()
        rule.onNodeWithTag("staff-person", useUnmergedTree = true).assertNotStarred()
    }

    // ---- the row: closed by default, opened by a tap on its head (S05, D511) ----

    private val controls = listOf("staff-names", "staff-roles", "staff-access-switch", "staff-recover", "staff-revoke-sessions")
    private val allPerms = arrayOf("staff.admin", "staff.access", "staff.sessions_revoke", "accounts.recover", "members.edit_names")
    private fun head(id: String) = rule.onNode(hasTestTag("staff-row-head") and hasAnyAncestor(hasTestTag("staff-row-$id")))
    private fun panelHead(id: String) = rule.onNode(hasTestTag("staff-panel-head") and hasAnyAncestor(hasTestTag("staff-row-$id")))

    @Test fun `a closed row shows none of the five controls and a tap opens them`() {
        fake.on("GET", STAFF, list)
        showWith(ActingRole.manager, *allPerms)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        for (t in controls) assertFalse("closed: $t", has("s2", t))
        assertFalse(has("s2", "staff-row-open"))
        head("s2").performScrollTo().performClick()
        rule.waitUntil(5_000) { has("s2", "staff-row-open") }
        for (t in controls) assertTrue("open: $t", has("s2", t))
        panelHead("s2").performScrollTo().performClick()
        rule.waitUntil(5_000) { !has("s2", "staff-row-open") }
        for (t in controls) assertFalse("closed again: $t", has("s2", t))
    }

    @Test fun `the head says whether the row is open through expand and collapse`() {
        fake.on("GET", STAFF, list)
        showWith(ActingRole.manager, *allPerms)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        val closed = head("s2").fetchSemanticsNode().config
        assertTrue(closed.contains(androidx.compose.ui.semantics.SemanticsActions.Expand))
        assertFalse(closed.contains(androidx.compose.ui.semantics.SemanticsActions.Collapse))
        openRow("s2")
        assertFalse("the small head is replaced by the panel", has("s2", "staff-row-head"))
        val open = panelHead("s2").fetchSemanticsNode().config
        assertTrue(open.contains(androidx.compose.ui.semantics.SemanticsActions.Collapse))
        assertFalse(open.contains(androidx.compose.ui.semantics.SemanticsActions.Expand))
    }

    @Test fun `opening a second row closes the first`() {
        fake.on("GET", STAFF, list)
        showWith(ActingRole.manager, *allPerms)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        openRow("s2")
        assertTrue(has("s2", "staff-row-open"))
        openRow("s9")
        rule.waitUntil(5_000) { has("s9", "staff-row-open") }
        assertFalse(has("s2", "staff-row-open"))
        assertFalse(has("s2", "staff-roles"))
    }

    @Test fun `a row with no control for this viewer opens and shows no pencil`() {
        fake.on("GET", STAFF, list)
        show(ActingRole.vice_manager)
        rule.waitUntil(5_000) { exists("staff-row-s9") }
        // A vice manager holds no staff.access, and the row holding manager has no role or name change for them: it opens all the same.
        assertTrue(has("s9", "staff-row-head"))
        openRow("s9")
        assertTrue(has("s9", "staff-row-open"))
        assertTrue(has("s9", "staff-panel-head"))
        assertFalse(has("s9", "staff-edit"))
        for (t in controls) assertFalse("no control: $t", has("s9", t))
    }

    @Test fun `the role line ends with the tenure for a start date and has none without a date or with a future one`() {
        fake.on(
            "GET", STAFF,
            StaffFixtures.list(
                StaffFixtures.row("s2", 12, "Avi Cohen", listOf("trainer"), startedOn = "2024-08-25"),
                StaffFixtures.row("s3", 13, "Gal Bar", listOf("trainer")),
                StaffFixtures.row("s4", 14, "Ori Lev", listOf("trainer"), startedOn = "2026-12-01"),
            ),
        )
        val model = StaffListModel(fake.api, StaffFixtures.acting(fake, ActingRole.manager))
        rule.setOmni { StaffScreen(model, appScope(), true, {}, today = "2026-11-25") }
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        val want = tenureText(tenure("2024-08-25", "2026-11-25")) { k, a -> hebrew(k, *a.toList().toTypedArray()) }!!
        assertTrue(want, within("staff-row-s2", want))
        val prefix = hebrew(K.STAFF_TENURE_LABEL, "tenure" to "").trim()
        assertFalse("no tenure without a date", within("staff-row-s3", prefix))
        assertFalse("no tenure for a future date", within("staff-row-s4", prefix))
    }

    private fun serving(seen: MutableList<String>) = okhttp3.OkHttpClient.Builder().addInterceptor(okhttp3.Interceptor { chain ->
        seen.add(chain.request().url.toString())
        okhttp3.Response.Builder().request(chain.request()).protocol(okhttp3.Protocol.HTTP_1_1).code(403).message("m")
            .body(ByteArray(0).toResponseBody(null)).build()
    }).build()

    @Test fun `a row with a picture asks for it, one without and one with a non-image type show initials and ask for nothing`() {
        fake.on(
            "GET", STAFF,
            StaffFixtures.list(
                StaffFixtures.row("s2", 12, "Avi Cohen", listOf("trainer"), photo = "p2"),
                StaffFixtures.row("s3", 13, "Gal Bar", listOf("trainer")),
                StaffFixtures.row("s4", 14, "Ori Lev", listOf("trainer"), photo = "p4", photoType = "application/pdf"),
            ),
        )
        val seen = java.util.Collections.synchronizedList(ArrayList<String>())
        val model = StaffListModel(fake.api, StaffFixtures.acting(fake, ActingRole.manager))
        rule.setOmni {
            androidx.compose.runtime.CompositionLocalProvider(dev.omni.pilot.media.LocalRemoteImages provides dev.omni.pilot.media.RemoteImages(serving(seen))) {
                StaffScreen(model, appScope(), true, {})
            }
        }
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        rule.waitUntil(5_000) { seen.isNotEmpty() }
        rule.waitForIdle()
        assertEquals(listOf("https://img.test/p2/small"), seen.toList())
        assertTrue("initials of the row without a picture", within("staff-row-s3", "GB"))
        assertTrue("initials of the row with a non-image type", within("staff-row-s4", "OL"))
    }

    @Test fun `pictures that keep failing read the list once more, not once each and not in a loop`() {
        // Every read answers new links, as the server signs them, so the image layer cannot tell a repeat by the address.
        val reads = java.util.concurrent.atomic.AtomicInteger()
        fake.on("GET", STAFF) { _ ->
            val n = reads.incrementAndGet()
            StaffFixtures.list(
                StaffFixtures.row("s2", 12, "Avi Cohen", listOf("trainer"), photo = "a$n"),
                StaffFixtures.row("s3", 13, "Gal Bar", listOf("trainer"), photo = "b$n"),
            )
        }
        val seen = java.util.Collections.synchronizedList(ArrayList<String>())
        val model = StaffListModel(fake.api, StaffFixtures.acting(fake, ActingRole.manager))
        rule.setOmni {
            androidx.compose.runtime.CompositionLocalProvider(dev.omni.pilot.media.LocalRemoteImages provides dev.omni.pilot.media.RemoteImages(serving(seen))) {
                StaffScreen(model, appScope(), true, {})
            }
        }
        rule.waitUntil(5_000) { reads.get() >= 2 }
        rule.waitUntil(5_000) { seen.contains("https://img.test/b2/small") }
        repeat(6) {
            Thread.sleep(100)
            rule.waitForIdle()
        }
        assertEquals(2, reads.get())
        assertTrue("initials stay when the picture cannot be read", within("staff-row-s2", "AC"))
    }

    @Test fun `an open row whose person is promoted above the viewer stays open and loses its pencil`() {
        val promoted = StaffFixtures.list(
            StaffFixtures.row("s1", 3, "Dana Own", listOf("vice_manager")),
            StaffFixtures.row("s2", 12, "Avi Cohen", listOf("area_manager")),
            StaffFixtures.row("s9", 15, "Boss Man", listOf("manager", "trainer")),
        )
        fake.on("GET", STAFF, list, promoted, list)
        val model = StaffListModel(fake.api, StaffFixtures.acting(fake, ActingRole.manager))
        rule.setOmni { StaffScreen(model, appScope(), true, {}) }
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        openRow("s2")
        assertTrue(has("s2", "staff-edit"))
        kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Default).launch { model.load() }
        rule.waitUntil(5_000) { !has("s2", "staff-edit") }
        rule.waitForIdle()
        assertTrue("still open", has("s2", "staff-row-open"))
        assertTrue(has("s2", "staff-panel-head"))
        for (t in controls) assertFalse("no control: $t", has("s2", t))
        kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Default).launch { model.load() }
        rule.waitUntil(5_000) { has("s2", "staff-edit") }
        assertTrue("still open when back in reach", has("s2", "staff-row-open"))
    }

    @Test fun `Back closes the open row`() {
        fake.on("GET", STAFF, list)
        val model = StaffListModel(fake.api, StaffFixtures.acting(fake, ActingRole.manager))
        var owner: androidx.activity.OnBackPressedDispatcherOwner? = null
        rule.setOmni {
            owner = androidx.activity.compose.LocalOnBackPressedDispatcherOwner.current
            StaffScreen(model, appScope(), true, {})
        }
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        openRow("s2")
        assertTrue(has("s2", "staff-row-open"))
        rule.runOnUiThread { owner!!.onBackPressedDispatcher.onBackPressed() }
        rule.waitUntil(5_000) { !has("s2", "staff-row-open") }
    }

    @Test fun `an open row whose person leaves the list closes, no other row opens, and the person returns closed`() {
        fake.on("GET", STAFF, list, StaffFixtures.list(StaffFixtures.row("s1", 3, "Dana Own", listOf("vice_manager")), StaffFixtures.row("s9", 15, "Boss Man", listOf("manager", "trainer"))), list)
        val model = StaffListModel(fake.api, StaffFixtures.acting(fake, ActingRole.manager))
        rule.setOmni { StaffScreen(model, appScope(), true, {}) }
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        openRow("s2")
        kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Default).launch { model.load() }
        rule.waitUntil(5_000) { !exists("staff-row-s2") }
        assertFalse(has("s9", "staff-row-open"))
        assertFalse(has("s1", "staff-row-open"))
        rule.waitForIdle()
        kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Default).launch { model.load() }
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        rule.waitForIdle()
        assertFalse("back in the list, still closed", has("s2", "staff-row-open"))
    }

    // ---- the open card: the read view (S06, D512) ----

    private val fullRow = StaffFixtures.row(
        "s2", 12, "Avi Cohen", listOf("trainer", "receptionist"), nameHe = "אבי כהן", nameEn = "Avi Cohen", gender = "male", birthDate = "1990-05-17",
        access = "on", startedOn = "2024-08-25", email = "avi@example.test", phone = "+972501234567",
        address = """{"country":"IL","city_code":5000,"city_he":"תל אביב","city_en":"Tel Aviv","street":"Herzl","house_number":"7"}""",
        branches = listOf("לנדמארק" to "Landmark", "הרצליה" to null),
    )
    private val emptyRow = StaffFixtures.row("s3", 13, "Gal Bar", listOf("trainer"), phone = null)
    private val fieldTags = listOf(
        "staff-field-access", "staff-field-roles", "staff-field-phone", "staff-field-name-he", "staff-field-name-en", "staff-field-gender",
        "staff-field-birth", "staff-field-started", "staff-field-address", "staff-field-email", "staff-field-branches",
    )
    private fun inCard(id: String, tag: String) = rule.onNode(hasTestTag(tag) and hasAnyAncestor(hasTestTag("staff-row-$id")))

    @Test fun `the panel heading collapses the card and the small head comes back`() {
        fake.on("GET", STAFF, list)
        showWith(ActingRole.manager, *allPerms)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        openRow("s2")
        assertTrue(has("s2", "staff-panel-head"))
        panelHead("s2").performScrollTo().performClick()
        rule.waitUntil(5_000) { !has("s2", "staff-row-open") }
        assertTrue(has("s2", "staff-row-head"))
    }

    @Test fun `the eleven fields show in order with the values of a full row`() {
        fake.on("GET", STAFF, StaffFixtures.list(StaffFixtures.row("s1", 3, "Dana Own", listOf("vice_manager")), fullRow))
        val model = StaffListModel(fake.api, StaffFixtures.acting(fake, ActingRole.manager))
        rule.setOmni { StaffScreen(model, appScope(), true, {}, today = "2026-11-25") }
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        openRow("s2")
        val tops = fieldTags.map { t -> assertTrue("field $t", has("s2", t)); inCard("s2", t).fetchSemanticsNode().positionInRoot.y }
        assertEquals("in order", tops.sorted(), tops)
        assertEquals("one under the other", tops.toSet().size, tops.size)
        val labels = listOf(
            K.STAFF_ACCESS_LABEL, K.STAFF_ROLES, K.STAFF_PHONE, K.NAMES_HE, K.NAMES_EN, K.DETAILS_GENDER, K.DETAILS_BIRTH_DATE, K.STAFF_STARTED_ON,
            K.DETAILS_HOME_ADDRESS, K.DETAILS_EMAIL, K.STAFF_BRANCHES,
        )
        for ((t, l) in fieldTags.zip(labels)) assertTrue("label of $t", within(t, hebrew(l)))
        assertTrue(within("staff-field-access", hebrew(K.STAFF_ACCESS_ON_VALUE)))
        assertTrue(within("staff-field-roles", role("receptionist")))
        assertTrue(within("staff-field-phone", "501234567") || within("staff-field-phone", "050"))
        assertTrue(within("staff-field-name-he", "אבי כהן"))
        assertTrue(within("staff-field-name-en", "Avi Cohen"))
        assertTrue(within("staff-field-gender", hebrew(K.GENDER_MALE)))
        assertTrue(within("staff-field-birth", "1990"))
        assertTrue(within("staff-field-started", "2024"))
        assertTrue(within("staff-field-address", "Herzl 7, תל אביב"))
        assertTrue(within("staff-field-email", "avi@example.test"))
        assertTrue(within("staff-field-branches", "לנדמארק, הרצליה"))
    }

    @Test fun `a row with nothing recorded shows the dash in every field that has no value`() {
        fake.on("GET", STAFF, StaffFixtures.list(emptyRow))
        show(ActingRole.manager)
        rule.waitUntil(5_000) { exists("staff-row-s3") }
        openRow("s3")
        val dash = hebrew(K.STAFF_EMPTY_VALUE)
        for (t in listOf("staff-field-phone", "staff-field-name-he", "staff-field-name-en", "staff-field-gender", "staff-field-birth", "staff-field-started", "staff-field-address", "staff-field-email", "staff-field-branches")) {
            assertTrue("dash in $t", within(t, dash))
        }
    }

    @Test fun `the phone and the email are laid out left to right`() {
        fake.on("GET", STAFF, StaffFixtures.list(fullRow))
        show(ActingRole.manager)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        openRow("s2")
        val lri = 0x2066.toChar().toString()
        assertTrue(within("staff-field-phone", lri))
        assertTrue(within("staff-field-email", lri + "avi@example.test"))
    }

    @Test fun `the branches show by the language of the reader`() {
        fake.on("GET", STAFF, StaffFixtures.list(fullRow))
        val model = StaffListModel(fake.api, StaffFixtures.acting(fake, ActingRole.manager))
        rule.setOmni(lang = Lang.en) { StaffScreen(model, appScope(), true, {}) }
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        openRow("s2")
        // The second branch has no English name: its Hebrew name stands in.
        assertTrue(within("staff-field-branches", "Landmark, הרצליה"))
    }

    @Test fun `the address is one line with the city in the language of the reader`() {
        fake.on("GET", STAFF, StaffFixtures.list(fullRow))
        val model = StaffListModel(fake.api, StaffFixtures.acting(fake, ActingRole.manager))
        rule.setOmni(lang = Lang.en) { StaffScreen(model, appScope(), true, {}) }
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        openRow("s2")
        assertTrue(within("staff-field-address", "Herzl 7, Tel Aviv"))
    }

    @Test fun `the pencil shows for a person the viewer may edit, is named details edit and is not inside the heading`() {
        fake.on("GET", STAFF, list)
        showWith(ActingRole.vice_manager, *allPerms)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        openRow("s2")
        assertTrue(has("s2", "staff-edit"))
        inCard("s2", "staff-edit").assertContentDescriptionEquals(hebrew(K.DETAILS_EDIT))
        assertFalse(rule.onAllNodes(hasTestTag("staff-edit") and hasAnyAncestor(hasTestTag("staff-panel-head"))).fetchSemanticsNodes().isNotEmpty())
        // A person who outranks the viewer opens with no pencil.
        openRow("s9")
        assertTrue(has("s9", "staff-row-open"))
        assertFalse(has("s9", "staff-edit"))
    }

    @Test fun `the open card shows a large round photo in the top middle`() {
        fake.on("GET", STAFF, StaffFixtures.list(StaffFixtures.row("s2", 12, "Avi Cohen", listOf("trainer"), photo = "p2")))
        val seen = java.util.Collections.synchronizedList(ArrayList<String>())
        val model = StaffListModel(fake.api, StaffFixtures.acting(fake, ActingRole.manager))
        rule.setOmni {
            androidx.compose.runtime.CompositionLocalProvider(dev.omni.pilot.media.LocalRemoteImages provides dev.omni.pilot.media.RemoteImages(serving(seen))) {
                StaffScreen(model, appScope(), true, {})
            }
        }
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        rule.waitUntil(5_000) { seen.isNotEmpty() }
        openRow("s2")
        // The heading is one tappable node that merges what is inside it, so the photo is found in the unmerged tree.
        rule.waitUntil(5_000) { photoNodes("s2").isNotEmpty() }
        fun centre(n: androidx.compose.ui.semantics.SemanticsNode) = n.positionInRoot.x + n.size.width / 2f
        val box = photoNodes("s2").single()
        assertEquals(box.size.width, box.size.height)
        assertTrue("centred", kotlin.math.abs(centre(box) - centre(inCard("s2", "staff-panel-head").fetchSemanticsNode())) < 2f)
    }

    @Test fun `the large picture of the open card that cannot be read reads the list once more, not in a loop`() {
        val reads = java.util.concurrent.atomic.AtomicInteger()
        fake.on("GET", STAFF) { _ ->
            val n = reads.incrementAndGet()
            StaffFixtures.list(StaffFixtures.row("s2", 12, "Avi Cohen", listOf("trainer"), photo = "a$n"))
        }
        val seen = java.util.Collections.synchronizedList(ArrayList<String>())
        val model = StaffListModel(fake.api, StaffFixtures.acting(fake, ActingRole.manager))
        rule.setOmni {
            androidx.compose.runtime.CompositionLocalProvider(dev.omni.pilot.media.LocalRemoteImages provides dev.omni.pilot.media.RemoteImages(serving(seen))) {
                StaffScreen(model, appScope(), true, {})
            }
        }
        rule.waitUntil(5_000) { reads.get() >= 2 }
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        openRow("s2")
        rule.waitUntil(5_000) { photoNodes("s2").isNotEmpty() }
        repeat(6) {
            Thread.sleep(100)
            rule.waitForIdle()
        }
        assertTrue("one read for the small picture and at most one more for the large", reads.get() <= 3)
        assertTrue("initials stay", rule.onAllNodes(hasText("AC") and hasAnyAncestor(hasTestTag("staff-panel-photo")), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty())
    }

    @Test fun `the interim controls stay under the fields of a card the viewer may change`() {
        fake.on("GET", STAFF, list)
        showWith(ActingRole.manager, *allPerms)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        openRow("s2")
        for (t in controls) assertTrue("open: $t", has("s2", t))
        val last = inCard("s2", "staff-field-branches").fetchSemanticsNode().positionInRoot.y
        assertTrue(inCard("s2", "staff-roles").fetchSemanticsNode().positionInRoot.y > last)
    }

    @Test fun `Back collapses the open card and a second Back is not swallowed`() {
        fake.on("GET", STAFF, list)
        val model = StaffListModel(fake.api, StaffFixtures.acting(fake, ActingRole.manager))
        var owner: androidx.activity.OnBackPressedDispatcherOwner? = null
        rule.setOmni {
            owner = androidx.activity.compose.LocalOnBackPressedDispatcherOwner.current
            StaffScreen(model, appScope(), true, {})
        }
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        openRow("s9")
        assertTrue(has("s9", "staff-row-open"))
        rule.runOnUiThread { assertTrue(owner!!.onBackPressedDispatcher.hasEnabledCallbacks()) }
        rule.runOnUiThread { owner!!.onBackPressedDispatcher.onBackPressed() }
        rule.waitUntil(5_000) { !has("s9", "staff-row-open") }
        rule.runOnUiThread { assertFalse("nothing holds Back once the card is closed", owner!!.onBackPressedDispatcher.hasEnabledCallbacks()) }
    }
}
