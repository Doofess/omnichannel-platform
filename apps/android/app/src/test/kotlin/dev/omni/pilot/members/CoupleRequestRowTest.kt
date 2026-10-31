package dev.omni.pilot.members

import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.appointments.staff.StaffFixtures
import dev.omni.pilot.calendar.longDate
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.strings.Form
import dev.omni.pilot.strings.StringContext
import dev.omni.pilot.strings.Strings
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.longDateWords
import dev.omni.pilot.testing.setOmni
import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import dev.omni.pilot.testing.Answer as FakeAnswer
import org.robolectric.shadows.ShadowDialog

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class CoupleRequestRowTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private val withdraw = "/branches/b1/couple-requests/r1/withdraw"
    private val desk = "/branches/b1/couple-requests/r1/desk-answer"

    private var expiryWords = ""

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    private fun about(form: Form, key: String, vararg args: Pair<String, Any>) =
        Strings.t(key, StringContext(Lang.he, form), mapOf(*args))

    private fun show(role: ActingRole, member: String): MemberPageViewModel {
        fake.on("GET", "/branches/b1/members/m1", FakeAnswer.ok(member))
        fake.on("GET", "/branches/b1/appointments", page(emptyList()))
        fake.on("GET", "/branches/b1/members/m1/packages", page(emptyList()))
        fake.on("GET", "/branches/b1/me/card", FakeAnswer.ok(StaffFixtures.cardOk))
        val vm = MemberPageViewModel(fake.api, ActingContext(fake.api, "b1", role, MemberFixtures.me), appScope(), "m1")
        rule.setOmni {
            expiryWords = longDate(LocalDate.of(2027, 11, 9))
            MemberPageScreen(vm, onOpenAppointment = {}, onOpenMember = {}, onBook = {})
        }
        rule.waitUntil(5_000) { exists("section-upcoming") || exists("member-error") }
        return vm
    }

    private fun open(thisAnswer: String? = null, otherAnswer: String? = null, form: String? = null, otherForm: String? = null) =
        MemberPageFixtures.json(
            form = form,
            request = MemberPageFixtures.requestJson(thisAnswer = thisAnswer, otherAnswer = otherAnswer, otherForm = otherForm),
        )

    @Test fun `shows each side's state in their own form and the expiry in words`() {
        show(ActingRole.manager, open(thisAnswer = "confirm", form = "feminine", otherForm = "masculine"))
        rule.onNodeWithTag("partner-request-this").performScrollTo().assertTextEquals(
            hebrew(K.PARTNER_SIDE_STATE, "name" to "Dana", "state" to about(Form.feminine, K.PARTNER_ANSWERED)),
        )
        rule.onNodeWithTag("partner-request-other").assertTextEquals(
            hebrew(K.PARTNER_SIDE_STATE, "name" to "Lior", "state" to about(Form.masculine, K.PARTNER_WAITING)),
        )
        rule.onNodeWithTag("partner-request-expires").assertTextContains(
            hebrew(K.PARTNER_EXPIRES_ON, "date" to expiryWords), substring = true,
        )
        // The words, written out independently of the production formatter (Jerusalem local date of the instant).
        rule.onNodeWithTag("partner-request-expires").assertTextContains(longDateWords(Lang.he, 2027, 11, 9), substring = true)
    }

    @Test fun `receptionists and managers get desk buttons only for sides that have not answered`() {
        show(ActingRole.receptionist, open(thisAnswer = "confirm"))
        assertFalse(exists("desk-confirm-m1"))
        assertFalse(exists("desk-decline-m1"))
        assertTrue(exists("desk-confirm-m2"))
        assertTrue(exists("desk-decline-m2"))
        assertFalse(exists("request-withdraw"))
        rule.onNodeWithTag("desk-confirm-m2").assertTextContains(hebrew(K.PARTNER_DESK_CONFIRM, "name" to "Lior"), substring = true)
        rule.onNodeWithTag("desk-decline-m2").assertTextContains(hebrew(K.PARTNER_DESK_DECLINE, "name" to "Lior"), substring = true)
    }

    @Test fun `managers also get the desk buttons`() {
        show(ActingRole.manager, open(thisAnswer = "confirm"))
        assertFalse(exists("desk-confirm-m1"))
        assertTrue(exists("desk-confirm-m2"))
        assertTrue(exists("desk-decline-m2"))
        assertTrue(exists("request-withdraw"))
    }

    @Test fun `both sides waiting gives desk buttons for both`() {
        show(ActingRole.receptionist, open())
        for (id in listOf("m1", "m2")) {
            assertTrue(exists("desk-confirm-$id"))
            assertTrue(exists("desk-decline-$id"))
        }
    }

    @Test fun `consultants and managers can withdraw, receptionists cannot`() {
        show(ActingRole.consultant, open())
        assertTrue(exists("request-withdraw"))
        rule.onNodeWithTag("request-withdraw").assertTextContains(hebrew(K.PARTNER_WITHDRAW), substring = true)
    }

    @Test fun `receptionists cannot withdraw`() {
        show(ActingRole.receptionist, open())
        assertFalse(exists("request-withdraw"))
    }

    @Test fun `a consultant sees no desk buttons`() {
        show(ActingRole.consultant, open())
        assertFalse(exists("desk-confirm-m1"))
        assertFalse(exists("desk-decline-m2"))
    }

    @Test fun `desk confirm asks first and sends nothing on back`() {
        show(ActingRole.manager, open())
        rule.onNodeWithTag("desk-confirm-m2").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("request-dialog") }
        rule.onNodeWithTag("request-summary").assertTextEquals(hebrew(K.PARTNER_SUMMARY, "a" to "Dana", "b" to "Lior"))
        assertTrue(fake.requestsTo("POST", desk).isEmpty())
        rule.onNodeWithTag("request-back").performClick()
        rule.waitUntil(5_000) { !exists("request-dialog") }
        assertTrue(fake.requestsTo("POST", desk).isEmpty())
        assertTrue(fake.requestsTo("POST", withdraw).isEmpty())
    }

    @Test fun `confirming the window sends the desk answer and closes it`() {
        fake.on(
            "POST", desk,
            FakeAnswer.ok(
                """{"id":"r1","state":"open","member_a":{"member_id":"m1","display_name":"Dana","answer":null,"via":null},
                |"member_b":{"member_id":"m2","display_name":"Lior","answer":"confirm","via":"desk"},"requested_by_staff_id":"s9",
                |"requested_at":"2026-11-01T08:00:00.000Z","expires_at":"2026-11-08T08:00:00.000Z","couple_id":null,"version":3}""".trimMargin().replace("\n", ""),
            ),
        )
        show(ActingRole.manager, open())
        rule.onNodeWithTag("desk-confirm-m2").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("request-dialog") }
        rule.onNodeWithTag("request-confirm").performClick()
        rule.waitUntil(5_000) { !exists("request-dialog") }
        assertEquals(1, fake.requestsTo("POST", desk).size)
    }

    @Test fun `system back on the desk confirm window closes it and sends nothing`() {
        show(ActingRole.manager, open())
        rule.onNodeWithTag("desk-confirm-m2").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("request-dialog") }
        @Suppress("DEPRECATION")
        rule.runOnUiThread { ShadowDialog.getLatestDialog().onBackPressed() }
        rule.waitUntil(5_000) { !exists("request-dialog") }
        assertTrue(fake.requestsTo("POST", desk).isEmpty())
        assertTrue(fake.requestsTo("POST", withdraw).isEmpty())
    }
}
