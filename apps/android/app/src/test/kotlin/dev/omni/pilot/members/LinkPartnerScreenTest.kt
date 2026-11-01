package dev.omni.pilot.members

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.click
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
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
import dev.omni.pilot.testing.Answer as FakeAnswer

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class LinkPartnerScreenTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private var done = 0

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    private fun row(id: String, name: String, coupled: Boolean = false, active: Boolean = true) =
        MemberFixtures.member(bookable = active)
            .replace(""""id":"m1"""", """"id":"$id"""").replace("Dana", name)
            .replace(""""couple_id":null""", if (coupled) """"couple_id":"c9"""" else """"couple_id":null""")
            .replace(""""active":true""", """"active":$active""")

    private var shown by mutableStateOf(true)
    private val requests = "/branches/b1/couple-requests"
    private val requestBody =
        """{"id":"r1","state":"open","member_a":{"member_id":"m1","display_name":"Dana","answer":null,"via":null},
        |"member_b":{"member_id":"m2","display_name":"Lior","answer":null,"via":null},"requested_by_staff_id":"s9",
        |"requested_at":"2026-11-01T08:00:00.000Z","expires_at":"2026-11-08T08:00:00.000Z","couple_id":null,"version":1}""".trimMargin().replace("\n", "")

    private fun show(trainer: String? = "s1") {
        fake.on("GET", "/branches/b1/members/m1", FakeAnswer.ok(MemberPageFixtures.json(trainer = trainer)))
        fake.on(
            "GET", "/branches/b1/members",
            page(listOf(row("m1", "Dana"), row("m2", "Lior"), row("m3", "Gili", coupled = true), row("m4", "Omer", active = false))),
        )
        val vm = LinkPartnerViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.consultant, MemberFixtures.me), appScope(), "m1", debounceMs = 0)
        rule.setOmni { if (shown) LinkPartnerScreen(vm, onDone = { done++ }) }
        rule.waitUntil(5_000) { exists("member-m2") || exists("link-need-trainer") || exists("link-load-error") }
    }

    @Test fun `self, linked and inactive members cannot be picked and say why`() {
        show()
        rule.onNodeWithTag("member-m1").assertIsNotEnabled().assertTextContains(hebrew(K.PARTNER_SELF), substring = true)
        rule.onNodeWithTag("member-m3").assertIsNotEnabled().assertTextContains(hebrew(K.PARTNER_LINKED), substring = true)
        rule.onNodeWithTag("member-m4").assertIsNotEnabled().assertTextContains(hebrew(K.APPOINTMENTS_MEMBER_INACTIVE), substring = true)
        rule.onNodeWithTag("member-m2").performClick()
        assertTrue(exists("link-dialog"))
    }

    @Test fun `without a trainer only the need-a-trainer line shows`() {
        show(trainer = null)
        rule.onNodeWithTag("link-need-trainer").assertTextContains(hebrew(K.PARTNER_NEED_TRAINER), substring = true)
        assertFalse(exists("member-search-box"))
    }

    @Test fun `the window names both members and the 7-day rule`() {
        fake.on("POST", "/branches/b1/couple-requests", FakeAnswer.problem(409, "COUPLE_TRAINER_MISMATCH"))
        show()
        rule.onNodeWithTag("member-m2").performClick()
        rule.onNodeWithTag("link-summary").assertTextEquals(hebrew(K.PARTNER_SUMMARY, "a" to "Dana", "b" to "Lior"))
        rule.onNodeWithTag("link-window").assertTextEquals(hebrew(K.PARTNER_WINDOW))
        // A refusal keeps the window open and says why.
        rule.onNodeWithTag("link-confirm").performClick()
        rule.waitUntil(5_000) { exists("link-error") }
        assertTrue(exists("link-dialog"))
        assertEquals(0, done)
    }

    @Test fun `a sent request goes back once and refreshes both pages`() {
        fake.on("POST", requests, FakeAnswer.Reply(201, """{"data":$requestBody,"request_id":"r"}"""))
        show()
        rule.onNodeWithTag("member-m2").performClick()
        val before = MemberChanges.version.value
        rule.onNodeWithTag("link-confirm").performClick()
        rule.waitUntil(5_000) { done == 1 }
        assertTrue(MemberChanges.version.value > before)
        assertFalse(exists("link-dialog"))
    }

    @Test fun `the window ignores the backdrop while the request is out, and a request answered after the screen left is still announced`() {
        fake.on("POST", requests, FakeAnswer.Reply(201, """{"data":$requestBody,"request_id":"r"}"""))
        show()
        val hold = fake.hold("POST", requests)
        rule.onNodeWithTag("member-m2").performClick()
        val before = MemberChanges.version.value
        rule.onNodeWithTag("link-confirm").performClick()
        rule.waitUntil(5_000) { hold.isReached }

        rule.onNodeWithTag("link-dialog-scrim").performTouchInput { click(Offset(2f, 2f)) }
        rule.waitForIdle()
        assertTrue("the backdrop is ignored while the request is out", exists("link-dialog"))

        shown = false
        rule.waitForIdle()
        hold.release()
        rule.waitUntil(5_000) { MemberChanges.version.value > before }
        assertEquals(1, fake.requestsTo("POST", requests).size)
    }
}
