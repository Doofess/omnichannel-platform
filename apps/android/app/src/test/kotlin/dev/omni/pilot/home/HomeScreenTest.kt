package dev.omni.pilot.home

import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.MeFixtures
import dev.omni.pilot.api.OmniJson
import dev.omni.pilot.api.model.Me
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class HomeScreenTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private val me: Me = OmniJson.json.decodeFromString(Me.serializer(), MeFixtures.withAdmission("admitted"))

    private fun vm(role: ActingRole) = HomeViewModel(fake.api, ActingContext(fake.api, "b1", role, me))
    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()
    private fun shown(text: String) = rule.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()

    @Test fun `the next appointment card shows its title and opens the appointment`() {
        fake.on("GET", "/branches/b1/appointments", page(listOf(MemberFixtures.appointment("a1"))))
        var opened: String? = null
        rule.setOmni { HomeScreen(vm(ActingRole.member), onOpen = { opened = it }) }
        rule.waitUntil(5_000) { exists("next-appointment") }
        assertTrue(shown(hebrew(K.HOME_NEXT_TITLE)))
        rule.onNodeWithTag("next-appointment").performClick()
        assertEquals("a1", opened)
    }

    @Test fun `with nothing upcoming the empty line shows`() {
        fake.on("GET", "/branches/b1/appointments", page(emptyList()))
        rule.setOmni { HomeScreen(vm(ActingRole.member), onOpen = {}) }
        rule.waitUntil(5_000) { shown(hebrew(K.APPOINTMENTS_EMPTY_UPCOMING)) }
        assertTrue(!exists("next-appointment"))
    }

    @Test fun `a member's Home shows no link request card and reads no link requests`() {
        fake.on("GET", "/branches/b1/appointments", page(emptyList()))
        rule.setOmni { HomeScreen(vm(ActingRole.member), onOpen = {}) }
        rule.waitUntil(5_000) { shown(hebrew(K.APPOINTMENTS_EMPTY_UPCOMING)) }
        assertTrue(!exists("couple-decline-dialog"))
        assertTrue(!shown(hebrew(K.TABS_COMING_SOON)))
        assertTrue(fake.requests.none { it.path.contains("couple-requests") })
    }

    @Test fun `a manager sees no card and no empty line`() {
        rule.setOmni { HomeScreen(vm(ActingRole.manager), onOpen = {}) }
        rule.waitForIdle()
        assertTrue(!exists("next-appointment"))
        assertTrue(!shown(hebrew(K.APPOINTMENTS_EMPTY_UPCOMING)))
        assertEquals(0, fake.requests.size)
    }
}
