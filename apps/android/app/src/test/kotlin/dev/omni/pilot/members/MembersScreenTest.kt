package dev.omni.pilot.members

import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertTextContains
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
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class MembersScreenTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private val opened = mutableListOf<String>()

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    private fun show(row: String) {
        fake.on("GET", "/branches/b1/members", page(listOf(row)))
        val vm = MembersViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.me), 0)
        rule.setOmni { MembersScreen(vm, ActingRole.manager, onOpen = { opened += it.id }) }
        rule.waitUntil(5_000) { exists("member-m1") }
    }

    @Test fun `an inactive member opens from the Members list`() {
        show(MemberFixtures.member(bookable = false))
        rule.onNodeWithTag("member-m1").assertIsEnabled().performClick()
        assertEquals(listOf("m1"), opened)
    }

    @Test fun `rows show workouts and couples workouts left`() {
        val couple = MemberFixtures.member(credit = 5)
            .replace(""""couples_credit":null""", """"couples_credit":{"available":3,"expired_unused":0,"override_consumptions":0}""")
            .replace(""""couple_id":null""", """"couple_id":"c1"""")
        show(couple)
        rule.onNodeWithTag("member-m1").assertTextContains(hebrew(K.APPOINTMENTS_WORKOUTS_LEFT, "n" to 5), substring = true)
        rule.onNodeWithTag("member-m1").assertTextContains(hebrew(K.MEMBER_COUPLES_LEFT, "n" to 3), substring = true)
    }
}
