package dev.omni.pilot.home

import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.longDateWords
import dev.omni.pilot.testing.setOmni
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import dev.omni.pilot.testing.Answer as FakeAnswer

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class CoupleRequestCardTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private val list = "/branches/b1/me/couple-requests"

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()
    private fun shown(text: String) = rule.onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isNotEmpty()

    private fun show() {
        fake.on(
            "GET", list,
            FakeAnswer.ok(
                """[{"id":"r1","partner_name":"Lior","expires_at":"2027-11-08T08:00:00.000Z"},""" +
                    """{"id":"r2","partner_name":"Noa","expires_at":"2027-11-09T08:00:00.000Z"}]""",
            ),
        )
        val vm = CoupleRequestsViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.member, MemberFixtures.me))
        rule.setOmni { CoupleRequestCards(vm) }
        rule.waitUntil(5_000) { exists("couple-request-r1") }
    }

    @Test fun `shows the title, body, expiry in words and both buttons, one card per request`() {
        show()
        assertTrue(exists("couple-request-r2"))
        for (id in listOf("r1", "r2")) {
            assertTrue(exists("couple-confirm-$id"))
            assertTrue(exists("couple-decline-$id"))
        }
        assertEquals(2, rule.onAllNodesWithText(hebrew(K.COUPLE_CARD_TITLE)).fetchSemanticsNodes().size)
        assertTrue(shown("Lior"))
        // The date is in words, with its year, not 2027-11-08.
        assertTrue(!shown("2027-11-08"))
        assertTrue(shown(longDateWords(Lang.he, 2027, 11, 8)))
        assertTrue(shown(longDateWords(Lang.he, 2027, 11, 9)))
        assertTrue(exists("couple-request-r1-expires"))
    }

    @Test fun `going back from the decline window sends nothing`() {
        show()
        rule.onNodeWithTag("couple-decline-r1").performClick()
        rule.waitUntil(5_000) { exists("couple-decline-confirm") }
        // No close cross (Expo showClose=false).
        assertTrue(!exists("couple-decline-dialog-close"))
        rule.onNodeWithTag("couple-decline-back").performClick()
        rule.waitUntil(5_000) { !exists("couple-decline-confirm") }
        assertTrue(fake.requests.none { it.method == "POST" })
    }
}
