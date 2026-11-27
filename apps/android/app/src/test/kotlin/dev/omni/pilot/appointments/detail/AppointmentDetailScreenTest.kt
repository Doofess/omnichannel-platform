package dev.omni.pilot.appointments.detail

import dev.omni.pilot.testing.assertNotStarred
import dev.omni.pilot.testing.assertStarred
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import dev.omni.pilot.ui.assertWhatsAppLogo
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.Key
import dev.omni.pilot.appointments.colourNameKey
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.detail.DetailFixtures.PATH
import dev.omni.pilot.appointments.detail.DetailFixtures.appt
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.MemberFixtures.query
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class AppointmentDetailScreenTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private val opened = mutableListOf<String>()
    private var moved: String? = null

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    private fun show(role: ActingRole, canOpen: Boolean = true, me: dev.omni.pilot.api.model.Me = MemberFixtures.me) {
        val vm = AppointmentDetailViewModel(
            fake.api, ActingContext(fake.api, "b1", role, me), "a1",
            external = { url -> opened += url; canOpen },
            scope = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Unconfined),
        )
        rule.setOmni { AppointmentDetailScreen(vm, onMove = { moved = it }, onHandoff = {}) }
        rule.waitUntil(5_000) { exists("appt-title") || exists("appt-gone") }
    }

    @Test fun `a member sees contact but no move or cancel`() {
        fake.on("GET", PATH, Answer.ok(appt(actions = """["contact"]""")))
        fake.on("GET", "$PATH/contact", DetailFixtures.contact("trainer"))
        show(ActingRole.member)
        rule.waitUntil(5_000) { exists("contact-open") }
        rule.onNodeWithTag("contact-open").assertTextContains(hebrew(K.APPOINTMENTS_MESSAGE_TRAINER))
        rule.assertWhatsAppLogo("contact-open")
        assertFalse(exists("move-open"))
        assertFalse(exists("cancel-open"))
        assertFalse(exists("reminder-open"))
        assertFalse("the member's own name is staff-only", exists("appt-member"))
        assertFalse(exists("appt-credit"))
        rule.onNodeWithTag("contact-open").performClick()
        rule.waitUntil(5_000) { opened.isNotEmpty() }
        assertEquals(listOf(DetailFixtures.WHATSAPP), opened)
    }

    @Test fun `an appointment with an off provider shows the warning with the provider's name, and an ordinary one does not`() {
        fake.on("GET", PATH, Answer.ok(appt(providerAccessOff = true)))
        show(ActingRole.manager)
        rule.onNodeWithTag("appt-provider-off").assertTextEquals(hebrew(K.APPOINTMENTS_PROVIDER_ACCESS_OFF, "name" to "Noa"))
    }

    @Test fun `a consultant meeting with an off provider says it can only be cancelled`() {
        fake.on("GET", PATH, Answer.ok(appt(kind = "consultant", providerAccessOff = true)))
        show(ActingRole.manager)
        rule.onNodeWithTag("appt-provider-off").assertTextEquals(hebrew(K.APPOINTMENTS_PROVIDER_ACCESS_OFF_CANCEL, "name" to "Noa"))
    }

    @Test fun `no warning when the provider is on`() {
        fake.on("GET", PATH, Answer.ok(appt(providerAccessOff = false)))
        show(ActingRole.manager)
        assertFalse(exists("appt-provider-off"))
    }

    @Test fun `the length button follows the actions and opens its window`() {
        fake.on("GET", PATH, Answer.ok(appt(actions = """["duration"]""")))
        show(ActingRole.manager)
        rule.waitUntil(5_000) { exists("duration-open") }
        assertFalse(exists("duration-dialog"))
        rule.onNodeWithTag("duration-open").assertContentDescriptionEquals(hebrew(K.DURATION_ACTION))
        assertFalse(rule.onNodeWithTag("duration-open").fetchSemanticsNode().config.contains(androidx.compose.ui.semantics.SemanticsProperties.Text))
        rule.onNodeWithTag("duration-open").performClick()
        rule.waitUntil(5_000) { exists("duration-dialog") }
    }

    @Test fun `in Hebrew the time range sits on the right under the date, beside the length pencil`() = rangeOnTheRight("""["duration"]""")

    @Test fun `in Hebrew the time range sits on the right under the date without the length pencil`() = rangeOnTheRight("""["move"]""")

    private fun rangeOnTheRight(actions: String) {
        fake.on("GET", PATH, Answer.ok(appt(actions = actions)))
        show(ActingRole.manager)
        rule.waitUntil(5_000) { exists("appt-range") }
        val range = rule.onNodeWithTag("appt-range").fetchSemanticsNode().boundsInRoot
        val title = rule.onNodeWithTag("appt-title").fetchSemanticsNode().boundsInRoot
        assertEquals("the range ends where the title ends (the right in Hebrew)", title.right, range.right, 2f)
        assertTrue("the range is its own width, not stretched across the row", range.width < title.right / 2)
    }

    @Test fun `no length button without the action`() {
        fake.on("GET", PATH, Answer.ok(appt(actions = """["move","cancel"]""")))
        show(ActingRole.manager)
        assertFalse(exists("duration-open"))
    }

    @Test fun `the branch is messaged when the server says so`() {
        fake.on("GET", PATH, Answer.ok(appt(actions = """["contact"]""")))
        fake.on("GET", "$PATH/contact", DetailFixtures.contact("branch"))
        show(ActingRole.member)
        rule.waitUntil(5_000) { exists("contact-open") }
        rule.onNodeWithTag("contact-open").assertTextContains(hebrew(K.APPOINTMENTS_MESSAGE_BRANCH))
    }

    @Test fun `the return switch is hidden for a manager-override session`() {
        fake.on("GET", PATH, Answer.ok(appt(actions = """["cancel"]""", credit = """{"source":"manager_override","returned":false}""")))
        show(ActingRole.manager)
        rule.onNodeWithTag("cancel-open").performClick()
        rule.waitUntil(5_000) { exists("cancel-dialog") }
        assertTrue(exists("cancel-reason"))
        assertFalse(exists("cancel-return-credit"))
    }

    @Test fun `the return switch is hidden for a workout when the role lacks the no-charge permission`() {
        fake.on("GET", PATH, Answer.ok(appt(actions = """["cancel"]""")))
        show(ActingRole.manager)
        rule.onNodeWithTag("cancel-open").performClick()
        rule.waitUntil(5_000) { exists("cancel-dialog") }
        assertFalse(exists("cancel-return-credit"))
    }

    @Test fun `the ask switch shows only when it is offered`() {
        fake.on("GET", PATH, Answer.ok(appt(actions = """["cancel"]""")))
        show(ActingRole.trainer, me = MemberFixtures.meAllowing(ActingRole.trainer, "credits.request_no_charge"))
        rule.onNodeWithTag("cancel-open").performClick()
        rule.waitUntil(5_000) { exists("cancel-dialog") }
        assertTrue(exists("cancel-ask-no-charge"))
        assertFalse("the manager's own switch stays away", exists("cancel-return-credit"))
    }

    @Test fun `the ask switch is hidden for a role that returns it directly`() {
        fake.on("GET", PATH, Answer.ok(appt(actions = """["cancel"]""")))
        show(ActingRole.manager, me = MemberFixtures.meAllowing(ActingRole.manager, "credits.cancel_no_charge", "credits.request_no_charge"))
        rule.onNodeWithTag("cancel-open").performClick()
        rule.waitUntil(5_000) { exists("cancel-dialog") }
        assertFalse(exists("cancel-ask-no-charge"))
        assertTrue(exists("cancel-return-credit"))
    }

    @Test fun `the return switch shows for a funded workout and a reason is required`() {
        fake.on("GET", PATH, Answer.ok(appt(actions = """["cancel"]""")))
        show(ActingRole.manager, me = MemberFixtures.meAllowing(ActingRole.manager, "credits.cancel_no_charge"))
        rule.onNodeWithTag("cancel-open").performClick()
        rule.waitUntil(5_000) { exists("cancel-dialog") }
        assertTrue(exists("cancel-return-credit"))
        rule.onNodeWithTag("cancel-confirm").performClick()
        rule.waitUntil(5_000) { rule.onAllNodesWithText(hebrew(K.COMMON_REASON_REQUIRED)).fetchSemanticsNodes().isNotEmpty() }
        assertTrue(fake.requestsTo("POST", "$PATH/cancel").isEmpty())
    }

    @Test fun `staff see the member, the partner, the credit line and the hours note`() {
        fake.on(
            "GET", PATH,
            Answer.ok(
                appt(
                    actions = "[]", partnerId = "m2", partner = "Gal", outsideHours = true,
                    credit = """{"source":"manager_override","returned":false,"package_expired_now":true}""",
                ),
            ),
        )
        show(ActingRole.manager)
        rule.onNodeWithTag("appt-member-link").assertTextContains("Dana")
        rule.onNodeWithTag("appt-partner-link").assertTextContains("Gal")
        rule.onNodeWithTag("appt-credit").assertTextContains(hebrew(K.APPOINTMENTS_CREDIT_OVERRIDE))
        assertTrue(exists("appt-credit-expired"))
        assertTrue(exists("appt-outside-hours"))
    }

    @Test fun `a couple's reminder asks which member in a window with both names`() {
        fake.on("GET", PATH, Answer.ok(appt(actions = """["prepared_reminder"]""", partnerId = "m2", partner = "Gal")))
        fake.on("GET", "$PATH/prepared-whatsapp-reminder", DetailFixtures.reminder())
        show(ActingRole.trainer)
        rule.assertWhatsAppLogo("reminder-open")
        rule.onNodeWithTag("reminder-open").performClick()
        rule.waitUntil(5_000) { exists("reminder-dialog") }
        rule.onNodeWithTag("reminder-member").assertTextContains("Dana")
        rule.onNodeWithTag("reminder-partner").assertTextContains("Gal")
        rule.assertWhatsAppLogo("reminder-member") // D460
        rule.assertWhatsAppLogo("reminder-partner")
        rule.onNodeWithTag("reminder-partner").performClick()
        rule.waitUntil(5_000) { exists("reminder-note") }
        rule.onNodeWithTag("reminder-note").assertTextContains(hebrew(K.APPOINTMENTS_REMINDER_OPENED))
        assertEquals("m2", query(fake.requestsTo("GET", "$PATH/prepared-whatsapp-reminder").single().query)["member_id"])
        assertEquals(listOf(DetailFixtures.WHATSAPP), opened)
    }

    @Test fun `a phone without WhatsApp shows the missing note and never claims the reminder was opened`() {
        fake.on("GET", PATH, Answer.ok(appt(actions = """["prepared_reminder"]""")))
        fake.on("GET", "$PATH/prepared-whatsapp-reminder", DetailFixtures.reminder())
        show(ActingRole.trainer, canOpen = false)
        rule.onNodeWithTag("reminder-open").performClick()
        rule.waitUntil(5_000) { exists("whatsapp-missing") }
        rule.onNodeWithTag("whatsapp-missing").assertTextContains(hebrew(K.APPOINTMENTS_WHATSAPP_MISSING))
        assertFalse(exists("reminder-note"))
    }

    @Test fun `move goes to the move page`() {
        fake.on("GET", PATH, Answer.ok(appt(actions = """["move"]""")))
        show(ActingRole.manager)
        rule.onNodeWithTag("move-open").performClick()
        assertEquals("a1", moved)
    }

    @Test fun `a missing appointment says it no longer exists`() {
        fake.on("GET", PATH, Answer.problem(404, "NOT_FOUND"))
        show(ActingRole.manager)
        rule.onNodeWithTag("appt-gone").assertTextContains(hebrew(K.INBOX_GONE))
    }

    @Test fun `a member sees the name as plain text`() {
        fake.on("GET", PATH, Answer.ok(appt(actions = "[]", partnerId = "m2", partner = "Gal")))
        show(ActingRole.member)
        assertFalse(exists("appt-member-link"))
        assertFalse(exists("appt-partner-link"))
    }

    @Test fun `staff names open the member page`() {
        fake.on("GET", PATH, Answer.ok(appt(actions = "[]", partnerId = "m2", partner = "Gal")))
        val vm = AppointmentDetailViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.me), "a1", external = { false }, scope = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Unconfined))
        rule.setOmni { AppointmentDetailScreen(vm, onMove = {}, onHandoff = {}, onOpenMember = { opened += it }) }
        rule.waitUntil(5_000) { exists("appt-member-link") }
        rule.onNodeWithTag("appt-member-link").performClick()
        rule.onNodeWithTag("appt-partner-link").performClick()
        assertEquals(listOf("m1", "m2"), opened)
    }

    @Test fun `a tap on the chevron at the row's end opens the member page too`() {
        fake.on("GET", PATH, Answer.ok(appt(actions = "[]", partnerId = "m2", partner = "Gal")))
        val vm = AppointmentDetailViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.me), "a1", external = { false }, scope = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Unconfined))
        rule.setOmni { AppointmentDetailScreen(vm, onMove = {}, onHandoff = {}, onOpenMember = { opened += it }) }
        rule.waitUntil(5_000) { exists("appt-member-link") }
        rule.onNodeWithTag("appt-member-link-chevron", useUnmergedTree = true).performClick()
        rule.onNodeWithTag("appt-partner-link-chevron", useUnmergedTree = true).performClick()
        assertEquals(listOf("m1", "m2"), opened)
    }

    @Test fun `the name links keep a 48 dp tap area`() {
        fake.on("GET", PATH, Answer.ok(appt(actions = "[]", partnerId = "m2", partner = "Gal")))
        show(ActingRole.manager)
        rule.onNodeWithTag("appt-member-link").assertHeightIsAtLeast(48.dp)
        rule.onNodeWithTag("appt-partner-link").assertHeightIsAtLeast(48.dp)
    }

    @Test fun `there is no Back button, Android back is left to the host`() {
        fake.on("GET", PATH, Answer.ok(appt(actions = """["contact"]""")))
        fake.on("GET", "$PATH/contact", DetailFixtures.contact("trainer"))
        show(ActingRole.member)
        rule.waitUntil(5_000) { exists("contact-open") }
        rule.onNodeWithTag("appt-back").assertDoesNotExist()
    }

    @Test fun `the cancel reason is starred`() {
        fake.on("GET", PATH, Answer.ok(appt(actions = """["cancel"]""")))
        show(ActingRole.manager)
        rule.onNodeWithTag("cancel-open").performClick()
        rule.waitUntil(5_000) { exists("cancel-dialog") }
        rule.onNodeWithTag("cancel-reason", useUnmergedTree = true).assertStarred()
    }

    private fun pkg(number: Int, count: Int, used: Int, free: Boolean = false, expires: String? = "2027-10-30") =
        """{"number":$number,"count":$count,"used":$used,"expires_on":${expires?.let { "\"$it\"" } ?: "null"},"free":$free}"""

    private fun credit(detail: String?, source: String = "package", returned: Boolean = false, expired: Boolean = false) =
        """{"source":"$source","returned":$returned,"package_expired_now":$expired${detail?.let { ""","package_detail":$it""" } ?: ""}}"""

    private fun text(tag: String) = rule.onNodeWithTag(tag)

    @Test fun `a manager reads which session of the package it is and the package usage`() {
        fake.on("GET", PATH, Answer.ok(appt(actions = "[]", credit = credit(pkg(7, 48, 20)))))
        show(ActingRole.manager)
        text("appt-credit").assertTextEquals(hebrew(K.APPOINTMENTS_CREDIT_PACKAGE_NUMBER, "n" to 7, "count" to 48))
        val date = dev.omni.pilot.testing.longDateWords(dev.omni.pilot.strings.Lang.he, 2027, 10, 30)
        text("appt-credit-usage").assertTextEquals(hebrew(K.PACKAGES_ROW, "used" to 20, "count" to 48, "date" to date))
    }

    @Test fun `a package without an expiry reads the usage without a date`() {
        fake.on("GET", PATH, Answer.ok(appt(actions = "[]", credit = credit(pkg(2, 6, 1, expires = null)))))
        show(ActingRole.manager)
        text("appt-credit-usage").assertTextEquals(hebrew(K.PACKAGES_ROW_NO_EXPIRY, "used" to 1, "count" to 6))
    }

    @Test fun `a counselling session reads the counselling wording`() {
        fake.on("GET", PATH, Answer.ok(appt(kind = "consultant", actions = "[]", credit = credit(pkg(3, 6, 2)))))
        show(ActingRole.manager)
        text("appt-credit").assertTextEquals(hebrew(K.APPOINTMENTS_CREDIT_PACKAGE_NUMBER_COUNSELLING, "n" to 3, "count" to 6))
    }

    @Test fun `a gift session reads the gift line`() {
        fake.on("GET", PATH, Answer.ok(appt(actions = "[]", credit = credit(pkg(1, 6, 0, free = true)))))
        show(ActingRole.manager)
        text("appt-credit").assertTextEquals(hebrew(K.APPOINTMENTS_CREDIT_FREE))
    }

    @Test fun `a one-session package reads single`() {
        fake.on("GET", PATH, Answer.ok(appt(actions = "[]", credit = credit(pkg(1, 1, 0)))))
        show(ActingRole.manager)
        text("appt-credit").assertTextEquals(hebrew(K.APPOINTMENTS_CREDIT_SINGLE))
    }

    @Test fun `a one-session counselling package reads single counselling`() {
        fake.on("GET", PATH, Answer.ok(appt(kind = "consultant", actions = "[]", credit = credit(pkg(1, 1, 0)))))
        show(ActingRole.manager)
        text("appt-credit").assertTextEquals(hebrew(K.APPOINTMENTS_CREDIT_SINGLE_COUNSELLING))
    }

    @Test fun `without package detail the line falls back and there is no usage line`() {
        fake.on("GET", PATH, Answer.ok(appt(actions = "[]", credit = credit(null))))
        show(ActingRole.manager)
        text("appt-credit").assertTextEquals(hebrew(K.APPOINTMENTS_CREDIT_PACKAGE))
        assertFalse(exists("appt-credit-usage"))
    }

    @Test fun `a returned session keeps its text and has no usage line`() {
        fake.on("GET", PATH, Answer.ok(appt(actions = "[]", credit = credit(pkg(7, 48, 20), returned = true))))
        show(ActingRole.manager)
        text("appt-credit").assertTextEquals(hebrew(K.APPOINTMENTS_CREDIT_RETURNED))
        assertFalse(exists("appt-credit-usage"))
    }

    @Test fun `an override session keeps its text and has no usage line`() {
        fake.on("GET", PATH, Answer.ok(appt(actions = "[]", credit = credit(null, source = "manager_override"))))
        show(ActingRole.manager)
        text("appt-credit").assertTextEquals(hebrew(K.APPOINTMENTS_CREDIT_OVERRIDE))
        assertFalse(exists("appt-credit-usage"))
    }

    @Test fun `a couples session shows a block per side with the member's name`() {
        fake.on(
            "GET", PATH,
            Answer.ok(
                appt(
                    actions = "[]", partnerId = "m2", partner = "Gal", credit = credit(pkg(7, 48, 20)),
                    partnerCredit = credit(pkg(2, 6, 1, expires = null), expired = true),
                ),
            ),
        )
        show(ActingRole.manager)
        text("appt-credit-name").assertTextEquals("Dana")
        text("appt-partner-credit-name").assertTextEquals("Gal")
        text("appt-credit").assertTextEquals(hebrew(K.APPOINTMENTS_CREDIT_PACKAGE_NUMBER, "n" to 7, "count" to 48))
        text("appt-partner-credit").assertTextEquals(hebrew(K.APPOINTMENTS_CREDIT_PACKAGE_NUMBER, "n" to 2, "count" to 6))
        text("appt-partner-credit-usage").assertTextEquals(hebrew(K.PACKAGES_ROW_NO_EXPIRY, "used" to 1, "count" to 6))
        assertTrue(exists("appt-partner-credit-expired"))
        assertFalse(exists("appt-credit-expired"))
    }

    @Test fun `a member sees no package block`() {
        fake.on("GET", PATH, Answer.ok(appt(actions = "[]", credit = credit(pkg(7, 48, 20)))))
        show(ActingRole.member)
        assertFalse(exists("appt-credit"))
        assertFalse(exists("appt-credit-usage"))
    }

    @Test fun `the colour dot button sits on the title row, small, wide enough and named`() {
        fake.on("GET", PATH, Answer.ok(appt(actions = "[]")))
        show(ActingRole.manager)
        val dot = rule.onNodeWithTag("colour-open").fetchSemanticsNode().boundsInRoot
        val title = rule.onNodeWithTag("appt-title").fetchSemanticsNode().boundsInRoot
        assertEquals("same top as the title", title.top, dot.top, 2f)
        val density = rule.density.density
        assertTrue("under 64 dp tall", dot.height < 64 * density)
        assertTrue("at least 48 dp wide", dot.width >= 48 * density - 1f)
        val name = hebrew(colourNameKey(Key.BLUE))
        rule.onNodeWithTag("colour-open").assertContentDescriptionEquals("${hebrew(K.COLOUR_ROW)}: $name")
        rule.onNodeWithTag("colour-open").performClick()
        rule.waitUntil(5_000) { rule.onAllNodesWithText(hebrew(K.COLOUR_SHEET_TITLE)).fetchSemanticsNodes().isNotEmpty() }
    }

    @Test fun `no colour dot once the appointment is cancelled`() {
        fake.on("GET", PATH, Answer.ok(appt(actions = "[]", status = "cancelled")))
        show(ActingRole.manager)
        assertFalse(exists("colour-open"))
    }

    @Test fun `the warning rows show their icon`() {
        fake.on("GET", PATH, Answer.ok(appt(actions = "[]", providerAccessOff = true, outsideHours = true)))
        show(ActingRole.manager)
        assertTrue(exists("appt-provider-off-icon"))
        assertTrue(exists("appt-outside-hours-icon"))
    }

    @Test fun `the expired warning shows its icon`() {
        fake.on("GET", PATH, Answer.ok(appt(actions = "[]", credit = credit(pkg(7, 48, 20), expired = true))))
        show(ActingRole.manager)
        assertTrue(exists("appt-credit-expired-icon"))
    }

    @Test fun `cancel sits below hand-off with at least 16 dp between them`() {
        fake.on("GET", PATH, Answer.ok(appt(actions = """["move","cancel"]""")))
        show(ActingRole.trainer)
        val hand = rule.onNodeWithTag("handoff-open").fetchSemanticsNode().boundsInRoot
        val cancel = rule.onNodeWithTag("cancel-open").fetchSemanticsNode().boundsInRoot
        assertTrue("cancel below hand-off", cancel.top >= hand.bottom + 16 * rule.density.density - 1f)
    }
}
