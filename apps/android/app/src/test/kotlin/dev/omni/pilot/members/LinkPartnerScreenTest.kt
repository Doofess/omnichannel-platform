package dev.omni.pilot.members

import dev.omni.pilot.testing.assertNotStarred
import dev.omni.pilot.testing.assertStarred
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

    private fun row(id: String, name: String, coupled: Boolean = false, active: Boolean = true, expired: Boolean = false) =
        MemberFixtures.member(bookable = active && !expired)
            .replace(""""id":"m1"""", """"id":"$id"""").replace("Dana", name)
            .replace(""""couple_id":null""", if (coupled) """"couple_id":"c9"""" else """"couple_id":null""")
            .replace(""""active":true""", """"active":$active""")

    private var shown by mutableStateOf(true)
    private val couples = "/branches/b1/couples"
    private val coupleBody =
        """{"couple":{"id":"c1","member_a":{"member_id":"m1","display_name":"Dana"},"member_b":{"member_id":"m2","display_name":"Lior"},
        |"linked_at":"2026-11-03T08:00:00.000Z","unlinked_at":null,"version":1},"members":[${MemberPageFixtures.json()},${MemberPageFixtures.json(id = "m2", name = "Lior")}]}""".trimMargin().replace("\n", "")

    private fun show(trainer: String? = "s1") {
        fake.on("GET", "/branches/b1/members/m1", FakeAnswer.ok(MemberPageFixtures.json(trainer = trainer)))
        fake.on(
            "GET", "/branches/b1/members",
            page(listOf(row("m1", "Dana"), row("m2", "Lior"), row("m3", "Gili", coupled = true), row("m4", "Omer", active = false), row("m5", "Tal", expired = true))),
        )
        val vm = LinkPartnerViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.consultant, MemberFixtures.meAllowing(ActingRole.consultant, "members.couples")), appScope(), "m1", debounceMs = 0)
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

    @Test fun `a member whose membership expired is blocked with the inactive reason though the switch is on`() {
        show()
        rule.onNodeWithTag("member-m5").assertIsNotEnabled().assertTextContains(hebrew(K.APPOINTMENTS_MEMBER_INACTIVE), substring = true)
    }

    @Test fun `without a trainer only the need-a-trainer line shows`() {
        show(trainer = null)
        rule.onNodeWithTag("link-need-trainer").assertTextContains(hebrew(K.PARTNER_NEED_TRAINER), substring = true)
        assertFalse(exists("member-search-box"))
    }

    @Test fun `the window names both members and a refusal keeps it open`() {
        fake.on("POST", couples, FakeAnswer.problem(409, "MEMBER_ALREADY_LINKED"))
        show()
        rule.onNodeWithTag("member-m2").performClick()
        rule.onNodeWithTag("link-summary").assertTextEquals(hebrew(K.PARTNER_SUMMARY, "a" to "Dana", "b" to "Lior"))
        assertFalse("there is no request rule any more", exists("link-window"))
        // A refusal keeps the window open and says why.
        rule.onNodeWithTag("link-confirm").performClick()
        rule.waitUntil(5_000) { exists("link-error") }
        assertTrue(exists("link-dialog"))
        assertEquals(0, done)
    }

    @Test fun `a sent link goes back once and refreshes both pages`() {
        fake.on("POST", couples, FakeAnswer.Reply(201, """{"data":$coupleBody,"request_id":"r"}"""))
        show()
        rule.onNodeWithTag("member-m2").performClick()
        val before = MemberChanges.version.value
        rule.onNodeWithTag("link-confirm").performClick()
        rule.waitUntil(5_000) { done == 1 }
        assertTrue(MemberChanges.version.value > before)
        assertFalse(exists("link-dialog"))
    }

    @Test fun `the window ignores the backdrop while the link is out, and a link answered after the screen left is still announced`() {
        fake.on("POST", couples, FakeAnswer.Reply(201, """{"data":$coupleBody,"request_id":"r"}"""))
        show()
        val hold = fake.hold("POST", couples)
        rule.onNodeWithTag("member-m2").performClick()
        val before = MemberChanges.version.value
        rule.onNodeWithTag("link-confirm").performClick()
        rule.waitUntil(5_000) { hold.isReached }

        rule.onNodeWithTag("link-dialog-scrim").performTouchInput { click(Offset(2f, 2f)) }
        rule.waitForIdle()
        assertTrue("the backdrop is ignored while the link is out", exists("link-dialog"))

        shown = false
        rule.waitForIdle()
        hold.release()
        rule.waitUntil(5_000) { MemberChanges.version.value > before }
        assertEquals(1, fake.requestsTo("POST", couples).size)
    }

    @Test fun `the partner search field is starred`() {
        show()
        rule.onNodeWithTag("member-search", useUnmergedTree = true).assertStarred()
    }
}
