package dev.omni.pilot.staff

import dev.omni.pilot.testing.assertNotStarred
import dev.omni.pilot.testing.assertStarred
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasSetTextAction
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
import dev.omni.pilot.testing.LOCALITIES_JSON
import dev.omni.pilot.testing.addressJson
import dev.omni.pilot.testing.dialogBack
import dev.omni.pilot.testing.editableText
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import dev.omni.pilot.ui.Feedback
import dev.omni.pilot.ui.tenure
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.MediaType.Companion.toMediaTypeOrNull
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
    /** Opens the row and turns on its edit mode with the pencil, unless it is on already or the viewer has no pencil there. */
    private fun enterEdit(id: String) {
        openRow(id)
        if (!has(id, "staff-save") && has(id, "staff-edit")) {
            rule.onNode(hasTestTag("staff-edit") and hasAnyAncestor(hasTestTag("staff-row-$id"))).performScrollTo().performClick()
            rule.waitForIdle()
        }
    }
    /** A control of the row in edit mode (the guarded controls exist only there). */
    private fun inEdit(id: String, tag: String): androidx.compose.ui.test.SemanticsNodeInteraction {
        enterEdit(id)
        return rule.onNode(hasTestTag(tag) and hasAnyAncestor(hasTestTag("staff-row-$id")))
    }
    private fun put(tag: String, text: String) = rule.onNodeWithTag(tag).performScrollTo().performTextReplacement(text)
    private fun text(tag: String) = rule.onNodeWithTag(tag).performScrollTo().editableText()
    private fun editing(id: String) = has(id, "staff-save")
    private var owner: androidx.activity.OnBackPressedDispatcherOwner? = null
    private fun back() = rule.runOnUiThread { owner!!.onBackPressedDispatcher.onBackPressed() }
    private fun bodyOf(r: dev.omni.pilot.testing.Recorded): JsonObject = Json.parseToJsonElement(r.body).jsonObject
    private fun type(tag: String, text: String) = rule.onNodeWithTag(tag).performScrollTo().performTextInput(text)
    private fun replacePhone(tag: String, text: String) = rule.onNodeWithTag(tag).performScrollTo().performTextReplacement(text)
    private fun tap(tag: String) = rule.onNodeWithTag(tag).performScrollTo().performClick()
    /** Whether [text] is shown inside the node tagged [tag] (a container's texts are not merged). */
    private fun within(tag: String, text: String) =
        rule.onAllNodes(hasText(text, substring = true) and hasAnyAncestor(hasTestTag(tag))).fetchSemanticsNodes().isNotEmpty()
    private fun role(r: String) = hebrew("account.role.$r")

    private val list = StaffFixtures.list(
        StaffFixtures.row("s1", 3, "Dana Own", listOf("vice_manager")),
        StaffFixtures.row("s2", 12, "Avi Cohen", listOf("trainer", "receptionist"), state = "invited", phoneVerified = false),
        StaffFixtures.row("s9", 15, "Boss Man", listOf("manager", "trainer")),
    )

    private fun show(role: ActingRole, allowed: Boolean = true): StaffListModel {
        val model = StaffListModel(fake.api, StaffFixtures.acting(fake, role))
        rule.setOmni {
            owner = androidx.activity.compose.LocalOnBackPressedDispatcherOwner.current
            StaffScreen(model, appScope(), allowed, {})
        }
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
        // The "not signed in yet" line is replaced by the Not verified tag (D513c).
        assertTrue(within("staff-row-s2", hebrew(K.STAFF_UNVERIFIED)))
        assertFalse(within("staff-row-s2", "טרם בוצעה כניסה ראשונה"))
        assertTrue(within("staff-row-s1", hebrew(K.STAFF_YOU)))
        assertFalse(shown("Avi Cohen " + hebrew(K.STAFF_YOU)))
        // Review Focus 3: a vice manager has no Change roles on a row holding manager; and, holding no staff.access, no access switch anywhere (D499).
        assertTrue(exists("staff-row-s9"))
        assertFalse(has("s9", "staff-roles"))
        // The guarded controls exist in edit mode only. A vice manager changes Avi's roles, holds no access switch, and has no control on the own row.
        enterEdit("s2")
        assertFalse(exists("staff-access-switch"))
        inEdit("s2", "staff-roles").assertExists().assertContentDescriptionEquals(hebrew(K.STAFF_CHANGE_ROLES))
        enterEdit("s1")
        assertFalse(has("s1", "staff-roles"))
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
        inEdit("s9", "staff-roles").assertExists()
        assertFalse(has("s9", "staff-access-switch"))
        enterEdit("s1")
        assertTrue(editing("s1"))
        assertFalse(has("s1", "staff-access-switch"))
        inEdit("s2", "staff-access-switch").assertExists()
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
        type("staff-name-first-en", "Noa")
        type("staff-name-last-en", "Levi")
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
        type("staff-name-first-en", "Noa")
        type("staff-name-last-en", "Levi")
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
        inEdit("s2", "staff-roles").performScrollTo().performClick()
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
        inEdit("s2", "staff-access-switch").assertIsOn().performScrollTo().performClick()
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
        inEdit("s2", "staff-access-switch").performScrollTo().performClick()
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
        inEdit("s2", "staff-access-switch").assertIsOff().performScrollTo().performClick()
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

    @Test fun `a refused access write shows the server's message inside the open card, not only above the list`() {
        fake.on("GET", STAFF, list)
        fake.on("GET", futureUrl, Answer.ok("""{"count":0}"""))
        fake.on("PUT", accessUrl, Answer.problem(409, "VERSION_CONFLICT"))
        show(ActingRole.manager)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        inEdit("s2", "staff-access-switch").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("staff-access-dialog") }
        tap("staff-access-turn-off")
        rule.waitUntil(5_000) { fake.requestsTo("PUT", accessUrl).isNotEmpty() }
        rule.waitUntil(5_000) { has("s2", "staff-access-error") }
        val message = Strings.errorMessage("VERSION_CONFLICT", StringContext(Lang.he, Form.slash))!!
        assertTrue(rule.onAllNodes(hasTestTag("staff-access-error") and hasText(message) and hasAnyAncestor(hasTestTag("staff-field-access"))).fetchSemanticsNodes().isNotEmpty())
        assertEquals("one place only", 1, rule.onAllNodes(hasTestTag("staff-access-error")).fetchSemanticsNodes().size)
    }

    // ---- sign out of all devices and the number change (plan P2, Task 6) ----

    private val accountPerms = arrayOf("staff.admin", "staff.sessions_revoke", "accounts.recover")

    private fun showWith(role: ActingRole, vararg permissions: String): StaffListModel {
        val model = StaffListModel(fake.api, ActingContext(fake.api, "b1", role, RequestFixtures.me(role, "s1", *permissions)))
        rule.setOmni {
            owner = androidx.activity.compose.LocalOnBackPressedDispatcherOwner.current
            StaffScreen(model, appScope(), true, {})
        }
        return model
    }

    /** Whether the row's card holds [tag] in edit mode (a row the viewer has no pencil on never gets there). */
    private fun inRowExists(id: String, tag: String): Boolean {
        enterEdit(id)
        return has(id, tag)
    }

    @Test fun `the sign-out button and the phone input show on a row the actor outranks and hide on the own row and on a higher row`() {
        fake.on("GET", STAFF, list)
        showWith(ActingRole.vice_manager, *accountPerms)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        assertTrue(inRowExists("s2", "staff-revoke-sessions"))
        assertTrue(inRowExists("s2", "staff-phone"))
        assertFalse("own row", inRowExists("s1", "staff-revoke-sessions") || inRowExists("s1", "staff-phone"))
        assertFalse("a manager outranks a vice manager", inRowExists("s9", "staff-revoke-sessions") || inRowExists("s9", "staff-phone"))
    }

    @Test fun `the sign-out button and the phone input each need their own permission`() {
        fake.on("GET", STAFF, list)
        showWith(ActingRole.manager, "staff.admin", "accounts.recover")
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        assertTrue(inRowExists("s2", "staff-phone"))
        assertFalse(inRowExists("s2", "staff-revoke-sessions"))
    }

    @Test fun `no sign-out button and no phone input without the permissions`() {
        fake.on("GET", STAFF, list)
        showWith(ActingRole.manager, "staff.admin")
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        assertFalse(inRowExists("s2", "staff-revoke-sessions") || inRowExists("s2", "staff-phone"))
    }

    @Test fun `signing a staff member out of all devices sends the reason to the staff path`() {
        fake.on("GET", STAFF, list)
        fake.on("POST", "$STAFF/s2/sessions/revoke", Answer.ok("""{"revoked_sessions":1,"revoked_devices":1}"""))
        showWith(ActingRole.manager, *accountPerms)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        inEdit("s2", "staff-revoke-sessions").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("revoke-dialog") }
        assertTrue(shown(hebrew(K.SESSIONS_REVOKE_CONFIRM, "name" to "Avi Cohen")))
        type("revoke-reason", "Left the company")
        tap("revoke-confirm")
        rule.waitUntil(5_000) { !exists("revoke-dialog") }
        assertEquals(1, fake.requestsTo("POST", "$STAFF/s2/sessions/revoke").size)
        assertEquals(K.SESSIONS_REVOKED, Feedback.message.value)
    }

    // ---- the phone number in the card's edit mode, saved by Save (S07, D513, D516) ----

    private val phoneUrl = "/branches/b1/recoveries"
    private val recovered = Answer.ok("""{"recovery_id":"r1","state":"completed","revoked_sessions":0,"revoked_devices":0}""")

    /** The list as a holder of every account permission sees it; the row of s2 (Avi) is the one the tests edit. */
    private fun phoneEditor(vararg lists: Answer = arrayOf(editList), perms: Array<String> = allPerms): StaffListModel {
        fake.on("GET", STAFF, *lists)
        fake.on("GET", "/localities", Answer.ok(LOCALITIES_JSON))
        val model = showWith(ActingRole.manager, *perms)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        return model
    }

    private fun avi(state: String = "active", phone: String = "+972501234567", version: Int = 5, verified: Boolean? = null) = StaffFixtures.row(
        "s2", 12, "Avi Cohen", listOf("trainer"), state = state, phone = phone, version = version, nameHe = "אבי כהן", nameEn = "Avi Cohen", gender = "male",
        birthDate = "1990-05-17", startedOn = "2024-08-25", email = "avi@example.test", address = addressJson(), access = "on", phoneVerified = verified,
    )

    private fun listWith(avi: String) = StaffFixtures.list(ownRow, avi, bossRow)

    /** The writes the server has seen, in order. */
    private fun writes() = fake.requests.filter { it.method != "GET" }.map { it.method + " " + it.path }

    private fun phoneErrorText(code: String) = Strings.errorMessage(code, StringContext(Lang.he, Form.slash))!!

    @Test fun `the phone is an input in edit mode for a holder of accounts-recover, and text on the own row and without the permission`() {
        phoneEditor()
        enterEdit("s2")
        assertTrue(rule.onAllNodes(hasTestTag("staff-phone") and hasAnyAncestor(hasTestTag("staff-field-phone"))).fetchSemanticsNodes().isNotEmpty())
        assertEquals("050-123-4567", text("staff-phone"))
        assertTrue(inField("phone", hebrew(K.STAFF_PHONE)))
        // The own row: the number is text, however many permissions the viewer has.
        enterEdit("s1")
        assertTrue(editing("s1"))
        assertFalse(has("s1", "staff-phone"))
        assertTrue(inField("phone", "050-123-4567"))
    }

    @Test fun `the phone stays text in edit mode without the accounts-recover permission`() {
        phoneEditor(perms = arrayOf("staff.admin", "members.edit_names"))
        enterEdit("s2")
        assertTrue(editing("s2"))
        assertFalse(has("s2", "staff-phone"))
        assertTrue(inField("phone", "050-123-4567"))
    }

    @Test fun `the same number typed with dashes or as 05X leaves Save off`() {
        phoneEditor()
        enterEdit("s2")
        for (same in listOf("050-123 4567", "+972 50 123 4567", "0501234567", "+9720501234567", "(050) 123-4567")) {
            put("staff-phone", same)
            save().assertIsNotEnabled()
        }
        put("staff-phone", "0501234568")
        save().assertIsEnabled()
        put("staff-phone", "050-123-4567")
        save().assertIsNotEnabled()
        assertFalse(exists("phone-change-dialog"))
        assertEquals(emptyList<String>(), writes())
    }

    @Test fun `a number that is not a phone shows the phone error and sends nothing`() {
        phoneEditor()
        enterEdit("s2")
        put("staff-phone", "12345")
        save().assertIsEnabled().performClick()
        rule.waitUntil(5_000) { inField("phone", phoneErrorText("PHONE_INVALID")) }
        assertFalse(exists("phone-change-dialog"))
        assertTrue(editing("s2"))
        assertEquals("12345", text("staff-phone"))
        assertEquals(emptyList<String>(), writes())
        // Typing again clears the error.
        put("staff-phone", "050-123-45")
        rule.waitUntil(5_000) { !inField("phone", phoneErrorText("PHONE_INVALID")) }
    }

    @Test fun `text that is not a phone on a person with no number shows the phone error and sends nothing`() {
        val noPhone = StaffFixtures.row("s2", 12, "Avi Cohen", listOf("trainer"), state = "invited", phone = null, version = 5, nameEn = "Avi Cohen", access = "on")
        phoneEditor(listWith(noPhone))
        enterEdit("s2")
        put("staff-phone", "12345")
        save().assertIsEnabled().performClick()
        rule.waitUntil(5_000) { inField("phone", phoneErrorText("PHONE_INVALID")) }
        assertTrue(editing("s2"))
        assertEquals(emptyList<String>(), writes())
    }

    @Test fun `Save with a changed number of a signed-in person opens the question, its confirm is off until the tick is on, and confirming sends names, details, then the number with id_checked true and the reason staff_card`() {
        fake.on("PATCH", namesUrl, saveAnswer(6))
        fake.on("PATCH", detailsUrl, saveAnswer(7))
        fake.on("POST", phoneUrl, recovered)
        phoneEditor()
        enterEdit("s2")
        put("edit-names-last-en", "C")
        tap("edit-details-gender-female")
        put("staff-phone", "050-123-4568")
        save().assertIsEnabled().performClick()
        rule.waitUntil(5_000) { exists("phone-change-dialog") }
        assertEquals("nothing is sent before the question is answered", emptyList<String>(), writes())
        assertTrue(shown(hebrew(K.RECOVERY_TITLE, "name" to "Avi Cohen")))
        assertTrue(shown(hebrew(K.RECOVERY_BODY)))
        assertTrue(shown(hebrew(K.RECOVERY_ID_CHECKED)))
        rule.onNodeWithTag("phone-change-confirm").assertIsNotEnabled()
        tap("phone-change-id-checked")
        rule.onNodeWithTag("phone-change-confirm").assertIsEnabled().performClick()
        rule.waitUntil(5_000) { fake.requestsTo("POST", phoneUrl).isNotEmpty() }
        assertEquals(listOf("PATCH $namesUrl", "PATCH $detailsUrl", "POST $phoneUrl"), writes())
        val call = fake.requestsTo("POST", phoneUrl).single()
        val b = bodyOf(call)
        assertEquals("s2", b["staff_id"]!!.jsonPrimitive.content)
        assertEquals(JsonNull, b["member_id"])
        assertEquals("+972501234568", b["new_phone_e164"]!!.jsonPrimitive.content)
        assertEquals("true", b["id_checked"]!!.jsonPrimitive.content)
        assertEquals("staff_card", b["reason"]!!.jsonPrimitive.content)
        assertEquals(sent(namesUrl).single().headers["idempotency-key"] + ":phone", call.headers["idempotency-key"])
        rule.waitUntil(5_000) { !exists("phone-change-dialog") }
    }

    @Test fun `Save with a changed number of a person who never signed in sends id_checked false and opens no question`() {
        fake.on("POST", phoneUrl, recovered)
        phoneEditor(listWith(avi(state = "invited", verified = false)))
        enterEdit("s2")
        put("staff-phone", "050-123-4568")
        save().assertIsEnabled().performClick()
        rule.waitUntil(5_000) { fake.requestsTo("POST", phoneUrl).isNotEmpty() }
        assertFalse(exists("phone-change-dialog"))
        val b = bodyOf(fake.requestsTo("POST", phoneUrl).single())
        assertEquals("false", b["id_checked"]!!.jsonPrimitive.content)
        assertEquals("staff_card", b["reason"]!!.jsonPrimitive.content)
        assertEquals("+972501234568", b["new_phone_e164"]!!.jsonPrimitive.content)
    }

    @Test fun `ID_CHECK_REQUIRED opens the question and the second send carries a new idempotency key`() {
        fake.on("POST", phoneUrl, Answer.problem(409, "ID_CHECK_REQUIRED"), recovered)
        phoneEditor(listWith(avi(state = "invited", verified = false)), listWith(avi(state = "active")))
        enterEdit("s2")
        put("staff-phone", "050-123-4568")
        save().performClick()
        rule.waitUntil(5_000) { exists("phone-change-dialog") }
        assertEquals("the first call carried no tick", "false", bodyOf(fake.requestsTo("POST", phoneUrl).single())["id_checked"]!!.jsonPrimitive.content)
        assertFalse("the answer is the question, not an error", has("s2", "staff-edit-error"))
        assertTrue(editing("s2"))
        tap("phone-change-id-checked")
        rule.onNodeWithTag("phone-change-confirm").assertIsEnabled().performClick()
        rule.waitUntil(5_000) { fake.requestsTo("POST", phoneUrl).size >= 2 }
        val calls = fake.requestsTo("POST", phoneUrl)
        assertEquals("true", bodyOf(calls[1])["id_checked"]!!.jsonPrimitive.content)
        assertEquals("+972501234568", bodyOf(calls[1])["new_phone_e164"]!!.jsonPrimitive.content)
        assertTrue("a new key", calls[0].headers["idempotency-key"] != calls[1].headers["idempotency-key"])
        rule.waitUntil(5_000) { !editing("s2") }
    }

    @Test fun `a refused number keeps edit mode, the typed number and the error by the field, and the list is read again`() {
        fake.on("PATCH", namesUrl, saveAnswer(6))
        fake.on("POST", phoneUrl, Answer.problem(409, "STAFF_PHONE_TAKEN"))
        phoneEditor(editList, listWith(avi(version = 6)))
        enterEdit("s2")
        put("edit-names-last-en", "C")
        put("staff-phone", "050-123-4568")
        val reads = fake.requestsTo("GET", STAFF).size
        save().performClick()
        rule.waitUntil(5_000) { exists("phone-change-dialog") }
        tap("phone-change-id-checked")
        rule.onNodeWithTag("phone-change-confirm").performClick()
        rule.waitUntil(5_000) { inField("phone", phoneErrorText("STAFF_PHONE_TAKEN")) }
        assertTrue(editing("s2"))
        assertFalse(exists("phone-change-dialog"))
        assertEquals("the typed number stays", "050-123-4568", text("staff-phone"))
        rule.waitUntil(5_000) { fake.requestsTo("GET", STAFF).size > reads }
        assertEquals("the names that were sent stay saved and are not sent again", 1, sent(namesUrl).size)
        assertFalse("the error is by the phone field, not above Save", has("s2", "staff-edit-error"))
    }

    @Test fun `after a saved number the note is recovery-done with the name`() {
        fake.on("POST", phoneUrl, recovered)
        phoneEditor(editList, listWith(avi(phone = "+972501234568", verified = false)))
        enterEdit("s2")
        put("staff-phone", "050-123-4568")
        save().performClick()
        rule.waitUntil(5_000) { exists("phone-change-dialog") }
        tap("phone-change-id-checked")
        rule.onNodeWithTag("phone-change-confirm").performClick()
        rule.waitUntil(5_000) { !editing("s2") }
        assertEquals(K.RECOVERY_DONE, Feedback.message.value)
        assertEquals("Avi Cohen", Feedback.note.value!!.args["name"])
        rule.waitUntil(5_000) { inField("phone", "050-123-4568") }
    }

    // Live check 2026-11-08: the list read after a number change ran in the scope of the window, which closing the window cancelled mid-read.
    // The read is held until the question is gone, then its answer must still land.
    @Test fun `the new phone shows even when the list read answers after the question closed`() {
        fake.on("POST", phoneUrl, recovered)
        phoneEditor(editList, listWith(avi(phone = "+972501234568", verified = false)))
        enterEdit("s2")
        put("staff-phone", "050-123-4568")
        val reload = fake.hold("GET", STAFF)
        save().performClick()
        rule.waitUntil(5_000) { exists("phone-change-dialog") }
        tap("phone-change-id-checked")
        rule.onNodeWithTag("phone-change-confirm").performClick()
        rule.waitUntil(5_000) { reload.isReached }
        rule.waitUntil(5_000) { !exists("phone-change-dialog") }
        reload.release()
        rule.waitUntil(5_000) { within("staff-row-s2", "050-123-4568") }
        rule.waitUntil(5_000) { !editing("s2") }
    }

    @Test fun `an untouched phone follows the person when the row is read again`() {
        val model = phoneEditor(editList, listWith(avi(phone = "+972509999999", version = 6)))
        enterEdit("s2")
        reloadList(model)
        rule.waitUntil(5_000) { model.state.value.rows.firstOrNull { it.staff_id == "s2" }?.version == 6 }
        rule.waitForIdle()
        assertEquals("050-999-9999", text("staff-phone"))
        save().assertIsNotEnabled()
    }

    @Test fun `a typed phone keeps its text when the row is read again`() {
        val model = phoneEditor(editList, listWith(avi(phone = "+972509999999", version = 6)))
        enterEdit("s2")
        put("staff-phone", "050-123-4568")
        reloadList(model)
        rule.waitUntil(5_000) { model.state.value.rows.firstOrNull { it.staff_id == "s2" }?.version == 6 }
        rule.waitForIdle()
        assertEquals("050-123-4568", text("staff-phone"))
        save().assertIsEnabled()
    }

    @Test fun `Back while the question is open closes the question only`() {
        phoneEditor()
        enterEdit("s2")
        put("staff-phone", "050-123-4568")
        save().performClick()
        rule.waitUntil(5_000) { exists("phone-change-dialog") }
        back()
        rule.waitUntil(5_000) { !exists("phone-change-dialog") }
        assertTrue("edit mode stays", editing("s2"))
        assertEquals("the typed number stays", "050-123-4568", text("staff-phone"))
        assertFalse(exists("staff-discard"))
        assertEquals(emptyList<String>(), writes())
        // The window's own Back does the same.
        save().performClick()
        rule.waitUntil(5_000) { exists("phone-change-dialog") }
        rule.dialogBack()
        rule.waitUntil(5_000) { !exists("phone-change-dialog") }
        assertTrue(editing("s2"))
    }

    @Test fun `a row with phone_verified false shows Not verified on the row and by the phone field, and no not signed in yet`() {
        fake.on("GET", STAFF, StaffFixtures.list(ownRow, avi(state = "invited", verified = false), bossRow))
        show(ActingRole.manager)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        // The head of a closed row merges its texts, so the tag is looked for in the unmerged tree.
        assertTrue(rule.onAllNodes(hasTestTag("staff-unverified") and hasAnyAncestor(hasTestTag("staff-row-s2")), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty())
        assertTrue(within("staff-row-s2", hebrew(K.STAFF_UNVERIFIED)))
        assertFalse("a verified row has no tag", has("s1", "staff-unverified"))
        assertFalse(shown("טרם בוצעה כניסה ראשונה"))
        openRow("s2")
        assertTrue(rule.onAllNodes(hasTestTag("staff-unverified") and hasAnyAncestor(hasTestTag("staff-field-phone"))).fetchSemanticsNodes().isNotEmpty())
        assertFalse(shown("טרם בוצעה כניסה ראשונה"))
    }

    @Test fun `a row with details_hidden draws no email, address or birth date field`() {
        val hidden = StaffFixtures.row(
            "s2", 12, "Avi Cohen", listOf("trainer"), version = 5, nameHe = "אבי כהן", nameEn = "Avi Cohen", gender = "male", startedOn = "2024-08-25",
            access = "on", detailsHidden = true,
        )
        fake.on("GET", STAFF, StaffFixtures.list(ownRow, hidden, bossRow))
        fake.on("GET", "/localities", Answer.ok(LOCALITIES_JSON))
        showWith(ActingRole.manager, *allPerms)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        openRow("s2")
        for (f in listOf("birth", "address", "email")) assertFalse("read view: $f", has("s2", "staff-field-$f"))
        val rest = listOf("access", "roles", "phone", "name-he", "name-en", "gender", "started", "branches")
        val tops = rest.map { f -> assertTrue("read view: $f", has("s2", "staff-field-$f")); inCard("s2", "staff-field-$f").fetchSemanticsNode().positionInRoot.y }
        assertEquals("the other fields keep their order", tops.sorted(), tops)
        enterEdit("s2")
        assertTrue(editing("s2"))
        for (f in listOf("birth", "address", "email")) assertFalse("edit mode: $f", has("s2", "staff-field-$f"))
        for (t in listOf("staff-email", "staff-address-street", "edit-details-birth-date")) assertFalse(t, exists(t))
        assertTrue(has("s2", "staff-phone"))
    }

    @Test fun `there is no Back button, Android back is left to the host`() {
        fake.on("GET", STAFF, list)
        show(ActingRole.vice_manager)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        rule.onNodeWithTag("staff-back-screen").assertDoesNotExist()
    }

    // ---- the open card, edit mode (S06, D512): the fields turn into inputs, Save writes names then details ----

    private val namesUrl = "$STAFF/s2/names"
    private val detailsUrl = "$STAFF/s2/details"
    private val ownRow = StaffFixtures.row("s1", 3, "Dana Own", listOf("vice_manager"), version = 2, nameHe = "דנה", nameEn = "Dana Own", gender = "female", email = "dana@example.test", address = addressJson())
    private val editRow = StaffFixtures.row(
        "s2", 12, "Avi Cohen", listOf("trainer"), version = 5, nameHe = "אבי כהן", nameEn = "Avi Cohen", gender = "male", birthDate = "1990-05-17",
        startedOn = "2024-08-25", email = "avi@example.test", address = addressJson(), access = "on",
    )
    private val bossRow = StaffFixtures.row("s9", 15, "Boss Man", listOf("manager", "trainer"))
    private val editList = StaffFixtures.list(ownRow, editRow, bossRow)

    private fun reloaded(version: Int, nameEn: String = "Avi Cohen", gender: String = "male", roles: List<String> = listOf("trainer")) = StaffFixtures.list(
        ownRow,
        StaffFixtures.row(
            "s2", 12, "Avi Cohen", roles, version = version, nameHe = "אבי כהן", nameEn = nameEn, gender = gender, birthDate = "1990-05-17",
            startedOn = "2024-08-25", email = "avi@example.test", address = addressJson(), access = "on",
        ),
        bossRow,
    )

    /** Shows the list as [role] and waits for Avi's row; the localities answer too. */
    private fun editor(role: ActingRole = ActingRole.manager, vararg lists: Answer = arrayOf(editList)): StaffListModel {
        fake.on("GET", STAFF, *lists)
        fake.on("GET", "/localities", Answer.ok(LOCALITIES_JSON))
        val model = show(role)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        return model
    }

    private fun saveAnswer(version: Int) = Answer.ok(StaffFixtures.row("s2", 12, "Avi Cohen", listOf("trainer"), version = version))
    private fun sent(path: String) = fake.requestsTo("PATCH", path)
    private fun waitForWrite(path: String, n: Int = 1) = rule.waitUntil(5_000) { sent(path).size >= n }
    private fun reloadList(model: StaffListModel) { kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Default).launch { model.load() } }
    private fun save(id: String = "s2") = rule.onNode(hasTestTag("staff-save") and hasAnyAncestor(hasTestTag("staff-row-$id"))).performScrollTo()
    private fun cancel() = rule.onNode(hasTestTag("staff-cancel") and hasAnyAncestor(hasTestTag("staff-row-s2"))).performScrollTo()
    private fun inField(field: String, text: String) = within("staff-field-$field", text)
    /** The whole text of a node in the field, not a part of it ("not active" contains "active"). */
    private fun exactInField(field: String, text: String) =
        rule.onAllNodes(hasText(text) and hasAnyAncestor(hasTestTag("staff-field-$field"))).fetchSemanticsNodes().isNotEmpty()

    @Test fun `Save is disabled until a typed value differs from the row, and the pencil is gone while editing`() {
        editor()
        enterEdit("s2")
        assertFalse("the pencil hides while editing", has("s2", "staff-edit"))
        save().assertIsNotEnabled().assertTextContains(hebrew(K.CARD_EDIT_SAVE))
        assertEquals("FloppyDiskOutline", rule.onNode(androidx.compose.ui.test.hasTestTag("button-icon") and androidx.compose.ui.test.hasAnyAncestor(androidx.compose.ui.test.hasTestTag("staff-save")), useUnmergedTree = true)
            .fetchSemanticsNode().config[dev.omni.pilot.ui.glass.TitleIconName])
        cancel().assertIsEnabled().assertTextContains(hebrew(K.COMMON_CANCEL))
        put("edit-names-last-en", "C")
        save().assertIsEnabled()
        put("edit-names-last-en", "Cohen")
        save().assertIsNotEnabled()
        // Save and Cancel are the last things of the card.
        assertTrue(inCard("s2", "staff-save").fetchSemanticsNode().positionInRoot.y > inCard("s2", "staff-field-branches").fetchSemanticsNode().positionInRoot.y)
    }

    @Test fun `the fields turn into inputs under their labels, and the phone and the branches stay text`() {
        editor()
        enterEdit("s2")
        val inputs = mapOf(
            "name-he" to "edit-names-first-he", "name-en" to "edit-names-first-en", "gender" to "edit-details-gender-male", "birth" to "edit-details-birth-date",
            "started" to "details-started-on", "address" to "staff-address-street", "email" to "staff-email",
        )
        for ((field, tag) in inputs) {
            assertTrue("$tag sits in staff-field-$field", rule.onAllNodes(hasTestTag(tag) and hasAnyAncestor(hasTestTag("staff-field-$field"))).fetchSemanticsNodes().isNotEmpty())
        }
        val labels = mapOf("name-he" to K.NAMES_FIRST_HE, "name-en" to K.NAMES_FIRST_EN, "gender" to K.DETAILS_GENDER, "birth" to K.DETAILS_BIRTH_DATE, "started" to K.STAFF_STARTED_ON, "address" to K.DETAILS_HOME_ADDRESS, "email" to K.DETAILS_EMAIL)
        for ((field, key) in labels) assertTrue("label of $field", inField(field, hebrew(key)))
        for (field in listOf("phone", "branches")) {
            assertFalse("no input in $field", rule.onAllNodes(hasSetTextAction() and hasAnyAncestor(hasTestTag("staff-field-$field"))).fetchSemanticsNodes().isNotEmpty())
        }
        assertEquals("אבי", text("edit-names-first-he"))
        assertEquals("כהן", text("edit-names-last-he"))
        assertEquals("Avi", text("edit-names-first-en"))
        assertEquals("Cohen", text("edit-names-last-en"))
        assertEquals("17/05/1990", text("edit-details-birth-date"))
        assertEquals("25/08/2024", text("details-started-on"))
        assertTrue(text("staff-email") == "avi@example.test")
        assertTrue(text("staff-address-street") == "הרצל")
        assertTrue("fields keep their order", listOf("name-he", "name-en", "gender", "birth", "started", "address", "email", "branches").map { inCard("s2", "staff-field-$it").fetchSemanticsNode().positionInRoot.y }.let { it == it.sorted() })
    }

    @Test fun `Save sends names, then details with the version the names call answered and the details key`() {
        fake.on("PATCH", namesUrl, saveAnswer(6))
        fake.on("PATCH", detailsUrl, saveAnswer(7))
        editor()
        enterEdit("s2")
        put("edit-names-last-en", "C")
        tap("edit-details-gender-female")
        save().performClick()
        waitForWrite(detailsUrl)
        val names = sent(namesUrl).single()
        val details = sent(detailsUrl).single()
        assertEquals(5, bodyOf(names)["expected_version"]!!.jsonPrimitive.content.toInt())
        assertEquals("Avi", bodyOf(names)["first_name_en"]!!.jsonPrimitive.content)
        assertEquals("C", bodyOf(names)["last_name_en"]!!.jsonPrimitive.content)
        assertEquals(6, bodyOf(details)["expected_version"]!!.jsonPrimitive.content.toInt())
        assertEquals("female", bodyOf(details)["gender"]!!.jsonPrimitive.content)
        assertEquals("the details call has its own key, derived from the first", names.headers["idempotency-key"] + ":details", details.headers["idempotency-key"])
        assertEquals("nothing but what changed", setOf("gender", "birth_date", "expected_version"), bodyOf(details).keys)
    }

    @Test fun `a details body leaves out the address, the email and the start date when they did not change`() {
        fake.on("PATCH", detailsUrl, saveAnswer(6))
        editor()
        enterEdit("s2")
        tap("edit-details-gender-female")
        save().performClick()
        waitForWrite(detailsUrl)
        assertEquals(setOf("gender", "birth_date", "expected_version"), bodyOf(sent(detailsUrl).single()).keys)
        assertTrue("no names call", sent(namesUrl).isEmpty())
    }

    @Test fun `a changed address goes in the details body as the object, without the email key`() {
        fake.on("PATCH", detailsUrl, saveAnswer(6))
        editor()
        enterEdit("s2")
        put("staff-address-street", "ויצמן")
        save().performClick()
        waitForWrite(detailsUrl)
        val body = bodyOf(sent(detailsUrl).single())
        assertEquals(setOf("gender", "birth_date", "expected_version", "home_address"), body.keys)
        val address = body["home_address"]!!.jsonObject
        assertEquals(setOf("city_code", "street", "house_number"), address.keys)
        assertTrue(address["city_code"]!!.jsonPrimitive.content == "3000" && address["street"]!!.jsonPrimitive.content == "ויצמן")
    }

    @Test fun `an address that was emptied is sent as an explicit null`() {
        fake.on("PATCH", detailsUrl, saveAnswer(6))
        editor()
        enterEdit("s2")
        for (part in listOf("house", "street", "city")) put("staff-address-$part", "")
        save().performClick()
        waitForWrite(detailsUrl)
        val body = bodyOf(sent(detailsUrl).single())
        assertTrue("home_address key present", "home_address" in body.keys)
        assertEquals(JsonNull, body["home_address"])
        assertFalse("email" in body.keys)
    }

    @Test fun `a changed email is sent trimmed, and the address key is left out`() {
        fake.on("PATCH", detailsUrl, saveAnswer(6))
        editor()
        enterEdit("s2")
        put("staff-email", " new@example.test ")
        save().performClick()
        waitForWrite(detailsUrl)
        val body = bodyOf(sent(detailsUrl).single())
        assertTrue(body["email"]!!.jsonPrimitive.content == "new@example.test")
        assertEquals(setOf("gender", "birth_date", "expected_version", "email"), body.keys)
    }

    @Test fun `a changed start date is sent as started_on`() {
        fake.on("PATCH", detailsUrl, saveAnswer(6))
        editor()
        enterEdit("s2")
        put("details-started-on", "02032021")
        save().performClick()
        waitForWrite(detailsUrl)
        val body = bodyOf(sent(detailsUrl).single())
        assertEquals("2021-03-02", body["started_on"]!!.jsonPrimitive.content)
        assertEquals(setOf("gender", "birth_date", "expected_version", "started_on"), body.keys)
    }

    @Test fun `the own row has no email or address input, keeps them as text and sends neither key`() {
        fake.on("PATCH", "$STAFF/s1/details", Answer.ok(StaffFixtures.row("s1", 3, "Dana Own", listOf("vice_manager"), version = 3)))
        editor()
        enterEdit("s1")
        assertTrue(editing("s1"))
        assertFalse(exists("staff-email"))
        assertFalse(exists("staff-address-city"))
        assertTrue(inField("email", "dana@example.test"))
        assertTrue(inField("address", "הרצל"))
        tap("edit-details-gender-male")
        save("s1").performClick()
        rule.waitUntil(5_000) { fake.requestsTo("PATCH", "$STAFF/s1/details").isNotEmpty() }
        assertEquals(setOf("gender", "birth_date", "expected_version"), bodyOf(fake.requestsTo("PATCH", "$STAFF/s1/details").single()).keys)
    }

    @Test fun `an invalid email shows its message and sends nothing`() {
        editor()
        enterEdit("s2")
        put("staff-email", "not-an-email")
        save().performClick()
        rule.waitUntil(5_000) { inField("email", hebrew(K.DETAILS_EMAIL_INVALID)) }
        assertEquals(0, sent(detailsUrl).size + sent(namesUrl).size)
    }

    @Test fun `an emptied email that the row had shows Required and sends nothing`() {
        editor()
        enterEdit("s2")
        put("staff-email", "")
        save().performClick()
        rule.waitUntil(5_000) { inField("email", hebrew(K.DETAILS_REQUIRED)) }
        assertEquals(0, sent(detailsUrl).size + sent(namesUrl).size)
    }

    @Test fun `a street without a city shows the address error and sends nothing`() {
        editor()
        enterEdit("s2")
        put("staff-address-city", "")
        save().performClick()
        rule.waitUntil(5_000) { within("staff-address", hebrew(K.DETAILS_REQUIRED)) }
        assertEquals(0, sent(detailsUrl).size + sent(namesUrl).size)
    }

    @Test fun `a name with no letters shows the names rule and sends nothing`() {
        editor()
        enterEdit("s2")
        put("edit-names-first-he", "12345")
        save().performClick()
        rule.waitUntil(5_000) { inField("name-he", hebrew(K.NAMES_HE_LETTERS)) }
        assertEquals(0, sent(detailsUrl).size + sent(namesUrl).size)
    }

    @Test fun `an incomplete start date shows its message and sends nothing`() {
        editor()
        enterEdit("s2")
        put("details-started-on", "0203")
        save().performClick()
        rule.waitUntil(5_000) { inField("started", hebrew(K.STAFF_STARTED_ON_INVALID)) }
        assertEquals(0, sent(detailsUrl).size + sent(namesUrl).size)
    }

    @Test fun `success ends edit mode, keeps the card open, reads the list again and shows Details saved`() {
        fake.on("PATCH", detailsUrl, saveAnswer(6))
        editor(ActingRole.manager, editList, reloaded(6, gender = "female"))
        enterEdit("s2")
        tap("edit-details-gender-female")
        save().performClick()
        rule.waitUntil(5_000) { !editing("s2") }
        assertTrue("the card stays open", has("s2", "staff-row-open"))
        assertEquals(K.STAFF_DETAILS_SAVED, Feedback.message.value)
        rule.waitUntil(5_000) { fake.requestsTo("GET", STAFF).size >= 2 }
        rule.waitUntil(5_000) { inField("gender", hebrew(K.GENDER_FEMALE)) }
    }

    @Test fun `a refusal keeps edit mode and the draft, shows the failure inside the card above Save and reads the list again`() {
        fake.on("PATCH", detailsUrl, Answer.problem(422, "DETAILS_INCOMPLETE"))
        editor()
        enterEdit("s2")
        tap("edit-details-gender-female")
        val reads = fake.requestsTo("GET", STAFF).size
        save().performClick()
        rule.waitUntil(5_000) { has("s2", "staff-edit-error") }
        assertTrue(editing("s2"))
        assertTrue(inCard("s2", "staff-edit-error").fetchSemanticsNode().positionInRoot.y < inCard("s2", "staff-save").fetchSemanticsNode().positionInRoot.y)
        assertTrue("the failure text", rule.onAllNodes(hasTestTag("staff-edit-error") and hasText(Strings.errorMessage("DETAILS_INCOMPLETE", StringContext(Lang.he, Form.slash))!!)).fetchSemanticsNodes().isNotEmpty())
        rule.waitUntil(5_000) { fake.requestsTo("GET", STAFF).size > reads }
        rule.onNodeWithTag("edit-details-gender-female").assertIsSelected()
    }

    @Test fun `VERSION_CONFLICT keeps the draft, reads the list again, and the next Save succeeds with the new version`() {
        fake.on("PATCH", detailsUrl, Answer.problem(409, "VERSION_CONFLICT"), saveAnswer(8))
        editor(ActingRole.manager, editList, reloaded(7))
        enterEdit("s2")
        tap("edit-details-gender-female")
        save().performClick()
        waitForWrite(detailsUrl)
        rule.waitUntil(5_000) { has("s2", "staff-edit-error") && fake.requestsTo("GET", STAFF).size >= 2 }
        assertTrue(editing("s2"))
        // The reload that follows the conflict lands before the next press is accepted.
        rule.waitForIdle()
        save().performClick()
        waitForWrite(detailsUrl, 2)
        assertEquals(5, bodyOf(sent(detailsUrl)[0])["expected_version"]!!.jsonPrimitive.content.toInt())
        assertEquals(7, bodyOf(sent(detailsUrl)[1])["expected_version"]!!.jsonPrimitive.content.toInt())
        assertEquals("female", bodyOf(sent(detailsUrl)[1])["gender"]!!.jsonPrimitive.content)
        rule.waitUntil(5_000) { !editing("s2") }
    }

    @Test fun `names saved and details refused, then the next Save sends only the details with the new version`() {
        fake.on("PATCH", namesUrl, saveAnswer(6))
        fake.on("PATCH", detailsUrl, Answer.problem(422, "DETAILS_INCOMPLETE"), saveAnswer(7))
        editor(ActingRole.manager, editList, reloaded(6, nameEn = "Avi C"))
        enterEdit("s2")
        put("edit-names-last-en", "C")
        tap("edit-details-gender-female")
        save().performClick()
        rule.waitUntil(5_000) { has("s2", "staff-edit-error") && fake.requestsTo("GET", STAFF).size >= 2 }
        rule.waitForIdle()
        assertTrue(editing("s2"))
        assertEquals("C", text("edit-names-last-en"))
        save().performClick()
        waitForWrite(detailsUrl, 2)
        assertEquals("the names are not sent twice", 1, sent(namesUrl).size)
        assertEquals(6, bodyOf(sent(detailsUrl)[1])["expected_version"]!!.jsonPrimitive.content.toInt())
        rule.waitUntil(5_000) { !editing("s2") }
    }

    @Test fun `a list read again while editing keeps edit mode and the draft, and Save uses the version read last`() {
        fake.on("PATCH", namesUrl, saveAnswer(10))
        val model = editor(ActingRole.manager, editList, reloaded(9))
        enterEdit("s2")
        put("edit-names-last-en", "C")
        reloadList(model)
        rule.waitUntil(5_000) { fake.requestsTo("GET", STAFF).size >= 2 }
        rule.waitForIdle()
        assertTrue(editing("s2"))
        assertEquals("C", text("edit-names-last-en"))
        save().performClick()
        waitForWrite(namesUrl)
        assertEquals(9, bodyOf(sent(namesUrl).single())["expected_version"]!!.jsonPrimitive.content.toInt())
    }

    @Test fun `an expired picture that reads the list again keeps edit mode and the draft`() {
        val model = editor(ActingRole.manager, editList, reloaded(9))
        enterEdit("s2")
        put("edit-names-last-en", "C")
        kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Default).launch { model.onMediaExpired() }
        rule.waitUntil(5_000) { fake.requestsTo("GET", STAFF).size >= 2 }
        rule.waitForIdle()
        assertTrue(editing("s2"))
        assertEquals("C", text("edit-names-last-en"))
    }

    @Test fun `a confirmed access window keeps the draft and Save then uses the new version`() {
        fake.on("GET", futureUrl, Answer.ok("""{"count":0}"""))
        fake.on("PUT", accessUrl, Answer.ok(StaffFixtures.row("s2", 12, "Avi Cohen", listOf("trainer"), version = 8, access = "off")))
        fake.on("PATCH", namesUrl, saveAnswer(9))
        editor(ActingRole.manager, editList, reloaded(8))
        enterEdit("s2")
        put("edit-names-last-en", "C")
        tap("staff-access-switch")
        rule.waitUntil(5_000) { exists("staff-access-dialog") }
        tap("staff-access-turn-off")
        rule.waitUntil(5_000) { fake.requestsTo("GET", STAFF).size >= 2 }
        rule.waitForIdle()
        assertTrue(editing("s2"))
        assertEquals("C", text("edit-names-last-en"))
        save().performClick()
        waitForWrite(namesUrl)
        assertEquals(8, bodyOf(sent(namesUrl).single())["expected_version"]!!.jsonPrimitive.content.toInt())
    }

    @Test fun `scrolling the open card out of the list and back keeps edit mode and the draft`() {
        fake.on("GET", STAFF, StaffFixtures.list(*Array(40) { StaffFixtures.row("x${it + 1}", it + 1, "Person ${it + 1}", listOf("trainer"), nameEn = "Person ${it + 1}") }))
        show(ActingRole.manager)
        rule.waitUntil(5_000) { exists("staff-row-x1") }
        enterEdit("x1")
        // A chip, not a text field: a focused field keeps its lazy item composed.
        tap("edit-details-gender-female")
        rule.onNodeWithTag("staff-list").performScrollToNode(hasTestTag("staff-row-x40"))
        rule.onNodeWithTag("staff-row-x1").assertDoesNotExist()
        rule.onNodeWithTag("staff-list").performScrollToNode(hasTestTag("staff-row-x1"))
        rule.waitForIdle()
        assertTrue(editing("x1"))
        rule.onNodeWithTag("edit-details-gender-female").assertIsSelected()
    }

    @Test fun `the person promoted above the viewer during a read ends edit mode, drops the draft and leaves the card open without a pencil`() {
        val model = editor(ActingRole.manager, editList, reloaded(6, roles = listOf("area_manager")), editList)
        enterEdit("s2")
        put("edit-names-last-en", "C")
        reloadList(model)
        rule.waitUntil(5_000) { !editing("s2") }
        rule.waitForIdle()
        assertTrue("still open", has("s2", "staff-row-open"))
        assertFalse(has("s2", "staff-edit"))
        assertTrue(rule.onAllNodes(hasTestTag("staff-discard")).fetchSemanticsNodes().isEmpty())
        reloadList(model)
        rule.waitUntil(5_000) { has("s2", "staff-edit") }
        enterEdit("s2")
        assertEquals("the old draft is gone", "Cohen", text("edit-names-last-en"))
    }

    @Test fun `the person leaving the list while edited closes the row and ends edit mode`() {
        val model = editor(ActingRole.manager, editList, StaffFixtures.list(ownRow, bossRow), editList)
        enterEdit("s2")
        put("edit-names-last-en", "C")
        reloadList(model)
        rule.waitUntil(5_000) { !exists("staff-row-s2") }
        assertFalse(exists("staff-save"))
        rule.waitForIdle()
        reloadList(model)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        assertFalse("back in the list, closed and not editing", has("s2", "staff-row-open") || exists("staff-save"))
    }

    @Test fun `Cancel with nothing changed leaves edit mode at once and keeps the card open`() {
        editor()
        enterEdit("s2")
        cancel().performClick()
        rule.waitUntil(5_000) { !editing("s2") }
        assertTrue(has("s2", "staff-row-open"))
        assertFalse(exists("staff-discard"))
        assertTrue(has("s2", "staff-edit"))
    }

    @Test fun `Cancel with a change asks, Keep returns to the draft and Discard drops it`() {
        editor()
        enterEdit("s2")
        put("edit-names-last-en", "C")
        cancel().performClick()
        rule.waitUntil(5_000) { exists("staff-discard") }
        assertTrue(within("staff-discard", hebrew(K.STAFF_DISCARD_TITLE)) || shown(hebrew(K.STAFF_DISCARD_TITLE)))
        rule.onNodeWithTag("staff-discard-keep").assertTextContains(hebrew(K.STAFF_DISCARD_KEEP))
        rule.onNodeWithTag("staff-discard-confirm").assertTextContains(hebrew(K.STAFF_DISCARD_CONFIRM))
        tap("staff-discard-keep")
        rule.waitUntil(5_000) { !exists("staff-discard") }
        assertTrue(editing("s2"))
        assertEquals("C", text("edit-names-last-en"))
        cancel().performClick()
        rule.waitUntil(5_000) { exists("staff-discard") }
        tap("staff-discard-confirm")
        rule.waitUntil(5_000) { !editing("s2") }
        assertFalse(exists("staff-discard"))
        assertTrue(has("s2", "staff-row-open"))
        assertEquals(0, sent(namesUrl).size + sent(detailsUrl).size)
        enterEdit("s2")
        assertEquals("Cohen", text("edit-names-last-en"))
    }

    @Test fun `Back in edit mode with a change asks the discard question`() {
        editor()
        enterEdit("s2")
        put("edit-names-last-en", "C")
        back()
        rule.waitUntil(5_000) { exists("staff-discard") }
        assertTrue(editing("s2"))
        tap("staff-discard-confirm")
        rule.waitUntil(5_000) { !editing("s2") }
        assertTrue("Back left edit mode only", has("s2", "staff-row-open"))
    }

    @Test fun `Back with no change leaves edit mode, the next Back collapses the card and the one after is not swallowed`() {
        editor()
        enterEdit("s2")
        back()
        rule.waitUntil(5_000) { !editing("s2") }
        assertTrue(has("s2", "staff-row-open"))
        assertFalse(exists("staff-discard"))
        back()
        rule.waitUntil(5_000) { !has("s2", "staff-row-open") }
        rule.runOnUiThread { assertFalse("nothing holds Back once the card is closed", owner!!.onBackPressedDispatcher.hasEnabledCallbacks()) }
    }

    @Test fun `the heading with a change asks first, and Discard then collapses the card`() {
        editor()
        enterEdit("s2")
        put("edit-names-last-en", "C")
        panelHead("s2").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("staff-discard") }
        assertTrue(has("s2", "staff-row-open"))
        tap("staff-discard-confirm")
        rule.waitUntil(5_000) { !has("s2", "staff-row-open") }
        assertFalse(exists("staff-save"))
    }

    @Test fun `the heading with no change collapses the card at once`() {
        editor()
        enterEdit("s2")
        panelHead("s2").performScrollTo().performClick()
        rule.waitUntil(5_000) { !has("s2", "staff-row-open") }
        assertFalse(exists("staff-discard"))
        assertFalse(exists("staff-save"))
    }

    @Test fun `another row's head with a change asks first, Keep stays and Discard opens that row`() {
        editor()
        enterEdit("s2")
        put("edit-names-last-en", "C")
        rule.onNodeWithTag("staff-list").performScrollToNode(hasTestTag("staff-row-s9"))
        head("s9").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("staff-discard") }
        tap("staff-discard-keep")
        rule.waitUntil(5_000) { !exists("staff-discard") }
        assertTrue(editing("s2"))
        assertEquals("C", text("edit-names-last-en"))
        rule.onNodeWithTag("staff-list").performScrollToNode(hasTestTag("staff-row-s9"))
        head("s9").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("staff-discard") }
        tap("staff-discard-confirm")
        rule.waitUntil(5_000) { has("s9", "staff-row-open") }
        assertFalse(has("s2", "staff-row-open"))
        assertFalse(exists("staff-save"))
    }

    @Test fun `the roles pencil, the access switch, the phone input and the sign-out show in edit mode only`() {
        fake.on("GET", STAFF, list)
        showWith(ActingRole.manager, *allPerms)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        openRow("s2")
        for (t in controls) assertFalse("read view: $t", has("s2", t))
        assertFalse(has("s2", "staff-names"))
        enterEdit("s2")
        for (t in controls) assertTrue("edit mode: $t", has("s2", t))
        assertFalse("the names button is gone", has("s2", "staff-names"))
        assertTrue("the access control sits in the access field", rule.onAllNodes(hasTestTag("staff-access-switch") and hasAnyAncestor(hasTestTag("staff-field-access"))).fetchSemanticsNodes().isNotEmpty())
        assertTrue("the roles pencil sits in the roles field", rule.onAllNodes(hasTestTag("staff-roles") and hasAnyAncestor(hasTestTag("staff-field-roles"))).fetchSemanticsNodes().isNotEmpty())
        cancel().performClick()
        rule.waitUntil(5_000) { !editing("s2") }
        for (t in controls) assertFalse("read view again: $t", has("s2", t))
    }

    @Test fun `the own row has none of the guarded controls in edit mode`() {
        fake.on("GET", STAFF, list)
        showWith(ActingRole.manager, *allPerms)
        rule.waitUntil(5_000) { exists("staff-row-s1") }
        enterEdit("s1")
        assertTrue(editing("s1"))
        for (t in controls) assertFalse("own row: $t", has("s1", t))
    }

    @Test fun `without staff access the access stays text in edit mode, and without sign-out permission there is no sign-out`() {
        fake.on("GET", STAFF, editList)
        showWith(ActingRole.manager, "staff.admin", "accounts.recover")
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        enterEdit("s2")
        assertTrue(editing("s2"))
        assertFalse(has("s2", "staff-access-switch"))
        assertFalse(has("s2", "staff-revoke-sessions"))
        assertTrue(has("s2", "staff-phone"))
        assertTrue(exactInField("access", hebrew(K.STAFF_ACCESS_ON_VALUE)))
    }

    @Test fun `the phone input shows in edit mode only, and the number-change button and its window are gone from the staff card`() {
        fake.on("GET", STAFF, list)
        showWith(ActingRole.manager, *allPerms)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        openRow("s2")
        assertFalse("not in the read view", has("s2", "staff-phone"))
        enterEdit("s2")
        assertTrue(has("s2", "staff-phone"))
        assertFalse(has("s2", "staff-recover"))
        assertFalse(exists("recovery-dialog"))
    }

    @Test fun `the number-change button and its window are gone from the staff card`() {
        fake.on("GET", STAFF, list)
        showWith(ActingRole.manager, *allPerms)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        enterEdit("s2")
        assertTrue(editing("s2"))
        assertFalse(has("s2", "staff-recover"))
        assertFalse(exists("recovery-dialog"))
        assertFalse(within("staff-row-s2", hebrew(K.RECOVERY_ACTION)))
    }

    @Test fun `the sign-out window keeps the typed draft and edit mode`() {
        fake.on("GET", STAFF, list)
        fake.on("POST", "$STAFF/s2/sessions/revoke", Answer.ok("""{"revoked_sessions":1,"revoked_devices":1}"""))
        showWith(ActingRole.manager, *allPerms)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        enterEdit("s2")
        put("edit-names-last-en", "C")
        tap("staff-revoke-sessions")
        rule.waitUntil(5_000) { exists("revoke-dialog") }
        type("revoke-reason", "Left the company")
        tap("revoke-confirm")
        rule.waitUntil(5_000) { !exists("revoke-dialog") }
        assertEquals(1, fake.requestsTo("POST", "$STAFF/s2/sessions/revoke").size)
        assertTrue(editing("s2"))
        assertEquals("C", text("edit-names-last-en"))
    }

    // ---- the two gaps of the read view ----

    @Test fun `the access field of an inactive person says not active`() {
        fake.on("GET", STAFF, StaffFixtures.list(StaffFixtures.row("s2", 12, "Avi Cohen", listOf("trainer"), access = "off")))
        show(ActingRole.manager)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        openRow("s2")
        assertTrue(exactInField("access", hebrew(K.STAFF_ACCESS_OFF_TAG)))
        assertFalse(exactInField("access", hebrew(K.STAFF_ACCESS_ON_VALUE)))
    }

    @Test fun `only the open card's large picture fails, and that one failure reads the list once more, not again`() {
        val reads = java.util.concurrent.atomic.AtomicInteger()
        fake.on("GET", STAFF) { _ ->
            val n = reads.incrementAndGet()
            StaffFixtures.list(StaffFixtures.row("s2", 12, "Avi Cohen", listOf("trainer"), photo = "a$n"))
        }
        val seen = java.util.Collections.synchronizedList(ArrayList<String>())
        val png = java.io.ByteArrayOutputStream().also { javax.imageio.ImageIO.write(java.awt.image.BufferedImage(400, 400, java.awt.image.BufferedImage.TYPE_INT_RGB), "png", it) }.toByteArray()
        // 400 px decodes at half size for the closed row's 144 px, which is too small for the open card's 288 px: that one asks again.
        // The first request is the closed row's small picture and it loads; every later one (the open card's) cannot be read.
        val client = okhttp3.OkHttpClient.Builder().addInterceptor(okhttp3.Interceptor { chain ->
            val ok = synchronized(seen) { seen.add(chain.request().url.toString()); seen.size == 1 }
            okhttp3.Response.Builder().request(chain.request()).protocol(okhttp3.Protocol.HTTP_1_1).code(if (ok) 200 else 403).message("m")
                .body((if (ok) png else ByteArray(0)).toResponseBody(if (ok) "image/png".toMediaTypeOrNull() else null)).build()
        }).build()
        val model = StaffListModel(fake.api, StaffFixtures.acting(fake, ActingRole.manager))
        rule.setOmni {
            androidx.compose.runtime.CompositionLocalProvider(dev.omni.pilot.media.LocalRemoteImages provides dev.omni.pilot.media.RemoteImages(client)) {
                StaffScreen(model, appScope(), true, {})
            }
        }
        rule.waitUntil(5_000) { seen.size >= 1 }
        repeat(4) { Thread.sleep(100); rule.waitForIdle() }
        assertEquals("the closed row's picture loaded, so nothing asked for a second read", 1, reads.get())
        openRow("s2")
        rule.waitUntil(5_000) { reads.get() >= 2 }
        // The new links are asked for too; they fail as well, and that must not read the list a third time.
        rule.waitUntil(5_000) { seen.any { it.contains("/a2/") } }
        repeat(6) { Thread.sleep(100); rule.waitForIdle() }
        assertEquals("one more read after the open card's failure, none after that", 2, reads.get())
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
        type("staff-name-first-en", "Noa")
        type("staff-name-last-en", "Levi")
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
        assertTrue(rule.onAllNodes(hasTestTag("staff-phone") and hasText("050-123-4567")).fetchSemanticsNodes().isNotEmpty())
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
        inEdit("s2", "staff-access-switch").assertIsOff().performScrollTo().performClick()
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
        inEdit("s2", "staff-access-switch").assertIsOff().performScrollTo().performClick()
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
        inEdit("s2", "staff-access-switch").assertIsOff().performScrollTo().performClick()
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
        inEdit("s2", "staff-access-switch").performScrollTo().performClick()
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
        for (part in listOf("first-he", "last-he", "first-en", "last-en")) rule.onNodeWithTag("staff-name-$part", useUnmergedTree = true).assertNotStarred()
    }

    @Test fun `change roles stars the roles and the reason`() {
        fake.on("GET", STAFF, list)
        show(ActingRole.manager)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        inEdit("s2", "staff-roles").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("staff-dialog") }
        rule.onNodeWithTag("staff-roles-label", useUnmergedTree = true).assertStarred()
        rule.onNodeWithTag("staff-reason", useUnmergedTree = true).assertStarred()
        rule.onNodeWithTag("staff-person", useUnmergedTree = true).assertNotStarred()
    }

    // ---- the row: closed by default, opened by a tap on its head (S05, D511) ----

    private val controls = listOf("staff-roles", "staff-access-switch", "staff-phone", "staff-revoke-sessions")
    private val allPerms = arrayOf("staff.admin", "staff.access", "staff.sessions_revoke", "accounts.recover", "members.edit_names")
    private fun head(id: String) = rule.onNode(hasTestTag("staff-row-head") and hasAnyAncestor(hasTestTag("staff-row-$id")))
    private fun panelHead(id: String) = rule.onNode(hasTestTag("staff-panel-head") and hasAnyAncestor(hasTestTag("staff-row-$id")))

    @Test fun `a closed row shows none of the four controls and a tap opens the card, which shows them only in edit mode`() {
        fake.on("GET", STAFF, list)
        showWith(ActingRole.manager, *allPerms)
        rule.waitUntil(5_000) { exists("staff-row-s2") }
        for (t in controls) assertFalse("closed: $t", has("s2", t))
        assertFalse(has("s2", "staff-row-open"))
        head("s2").performScrollTo().performClick()
        rule.waitUntil(5_000) { has("s2", "staff-row-open") }
        for (t in controls) assertFalse("open, read view: $t", has("s2", t))
        enterEdit("s2")
        for (t in controls) assertTrue("edit mode: $t", has("s2", t))
        cancel().performClick()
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

    // ---- review fixes: the list read again under a draft, the discard question and the access refusal ----

    private fun avi(version: Int, address: String = addressJson()) = StaffFixtures.row(
        "s2", 12, "Avi Cohen", listOf("trainer"), version = version, nameHe = "אבי כהן", nameEn = "Avi Cohen", gender = "male", birthDate = "1990-05-17",
        startedOn = "2024-08-25", email = "avi@example.test", address = address, access = "on",
    )

    @Test fun `an address someone else changed is followed when nothing was typed, Save stays disabled, and a typed email goes without the address`() {
        fake.on("PATCH", detailsUrl, saveAnswer(7))
        val model = editor(ActingRole.manager, editList, StaffFixtures.list(ownRow, avi(6, addressJson(street = "ויצמן")), bossRow))
        enterEdit("s2")
        reloadList(model)
        rule.waitUntil(5_000) { model.state.value.rows.firstOrNull { it.staff_id == "s2" }?.version == 6 }
        rule.waitForIdle()
        assertEquals("the input shows the new street", "ויצמן", text("staff-address-street"))
        save().assertIsNotEnabled()
        put("staff-email", "new@example.test")
        save().assertIsEnabled().performClick()
        waitForWrite(detailsUrl)
        val body = bodyOf(sent(detailsUrl).single())
        assertEquals("new@example.test", body["email"]!!.jsonPrimitive.content)
        assertFalse("the old street is not sent back: " + body.keys, "home_address" in body)
        assertEquals(6, body["expected_version"]!!.jsonPrimitive.content.toInt())
    }

    @Test fun `the discard question closes when the person leaves the list while it is open, and the next Back is not swallowed`() {
        val model = editor(ActingRole.manager, editList, StaffFixtures.list(ownRow, bossRow), editList)
        enterEdit("s2")
        put("edit-names-last-en", "C")
        panelHead("s2").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("staff-discard") }
        reloadList(model)
        rule.waitUntil(5_000) { !exists("staff-row-s2") }
        rule.waitForIdle()
        assertFalse("the question went with edit mode", exists("staff-discard"))
        rule.runOnUiThread { assertFalse("nothing holds Back", owner!!.onBackPressedDispatcher.hasEnabledCallbacks()) }
    }

    @Test fun `a save that succeeds while the discard question is open closes the question and leaves the card open in the read view`() {
        fake.on("PATCH", detailsUrl, saveAnswer(6))
        val gate = fake.hold("PATCH", detailsUrl)
        editor(ActingRole.manager, editList, reloaded(6, gender = "female"))
        enterEdit("s2")
        tap("edit-details-gender-female")
        save().performClick()
        rule.waitUntil(5_000) { gate.isReached }
        back()
        rule.waitUntil(5_000) { exists("staff-discard") }
        gate.release()
        rule.waitUntil(5_000) { !editing("s2") }
        rule.waitForIdle()
        assertFalse("the question went with edit mode", exists("staff-discard"))
        assertTrue("the card stays open", has("s2", "staff-row-open"))
    }

    @Test fun `a row that left the list before Discard was answered is not left open, and Back is not held for it`() {
        val model = editor(ActingRole.manager, editList, StaffFixtures.list(ownRow, editRow))
        enterEdit("s2")
        put("edit-names-last-en", "C")
        rule.onNodeWithTag("staff-list").performScrollToNode(hasTestTag("staff-row-s9"))
        head("s9").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("staff-discard") }
        reloadList(model)
        rule.waitUntil(5_000) { model.state.value.rows.none { it.staff_id == "s9" } }
        rule.waitForIdle()
        assertTrue("edit mode of the other card goes on, so does the question", exists("staff-discard"))
        tap("staff-discard-confirm")
        rule.waitUntil(5_000) { !editing("s2") }
        rule.waitForIdle()
        rule.runOnUiThread { assertFalse("nothing holds Back for a row that is not there", owner!!.onBackPressedDispatcher.hasEnabledCallbacks()) }
    }

    private val galRow = StaffFixtures.row(
        "s4", 14, "Gal Bar", listOf("trainer"), version = 2, nameHe = "גל בר", nameEn = "Gal Bar", email = "gal@example.test", address = addressJson(), access = "on",
    )
    private val threeList = StaffFixtures.list(ownRow, editRow, galRow, bossRow)

    private fun refuseAccessOffOnAvi() {
        fake.on("GET", futureUrl, Answer.ok("""{"count":0}"""))
        fake.on("PUT", accessUrl, Answer.problem(409, "VERSION_CONFLICT"))
    }

    /** The banner above the list sits at the top, out of the window while a tall card is scrolled to: look from the top. */
    private fun bannerAboveList(): Boolean {
        rule.onNodeWithTag("staff-list").performScrollToNode(hasTestTag("staff-add"))
        rule.waitForIdle()
        return exists("staff-access-error")
    }

    private fun turnAccessOffOnAvi() {
        inEdit("s2", "staff-access-switch").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("staff-access-dialog") }
        tap("staff-access-turn-off")
    }

    @Test fun `a refusal shown inside the card is gone when edit mode ends, not left above the list`() {
        refuseAccessOffOnAvi()
        editor(ActingRole.manager, threeList)
        turnAccessOffOnAvi()
        rule.waitUntil(5_000) { has("s2", "staff-access-error") }
        cancel().performClick()
        rule.waitUntil(5_000) { !editing("s2") }
        rule.waitForIdle()
        assertFalse("the refusal is not above the list", bannerAboveList())
    }

    @Test fun `a refusal on one person does not show in another person's card in edit mode, nor above the list afterwards`() {
        refuseAccessOffOnAvi()
        val gate = fake.hold("PUT", accessUrl)
        val model = editor(ActingRole.manager, threeList)
        turnAccessOffOnAvi()
        rule.waitUntil(5_000) { gate.isReached }
        // The write is out; the viewer moves on to another person's card and its edit mode, then the refusal arrives.
        enterEdit("s4")
        assertTrue(editing("s4"))
        gate.release()
        rule.waitUntil(5_000) { model.state.value.accessError != null }
        rule.waitForIdle()
        assertFalse("not in the other person's card", has("s4", "staff-access-error"))
        assertFalse("not above the list while a card is in edit mode", bannerAboveList())
        rule.onNode(hasTestTag("staff-cancel") and hasAnyAncestor(hasTestTag("staff-row-s4"))).performScrollTo().performClick()
        rule.waitUntil(5_000) { !editing("s4") }
        rule.waitForIdle()
        assertFalse("not above the list afterwards", bannerAboveList())
        assertTrue("the state forgot it", model.state.value.accessError == null)
    }
}
