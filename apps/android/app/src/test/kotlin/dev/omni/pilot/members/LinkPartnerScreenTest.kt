package dev.omni.pilot.members

import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.strings.K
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

    private fun show(trainer: String? = "s1") {
        fake.on("GET", "/branches/b1/members/m1", FakeAnswer.ok(MemberPageFixtures.json(trainer = trainer)))
        fake.on(
            "GET", "/branches/b1/members",
            page(listOf(row("m1", "Dana"), row("m2", "Lior"), row("m3", "Gili", coupled = true), row("m4", "Omer", active = false))),
        )
        val vm = LinkPartnerViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.consultant, MemberFixtures.me), "m1", debounceMs = 0)
        rule.setOmni { LinkPartnerScreen(vm, onDone = { done++ }) }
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
}
