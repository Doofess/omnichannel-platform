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
import dev.omni.pilot.requests.RequestFixtures
import dev.omni.pilot.requests.RequestsModel
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.appScope
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.time.Instant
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

    // Requests (plan 34): a role that decides or files credit requests sees them on Home, whether or not it has a next card.
    private val now = Instant.parse("2026-11-03T08:00:00Z")
    private val managerMe = RequestFixtures.me(ActingRole.manager, "s1", "requests.decide_free_workout", "requests.decide_no_charge")
    private val trainerMe = RequestFixtures.me(ActingRole.trainer, "s3", "credits.request_free_workout", "credits.request_no_charge")
    private val requestsPath = RequestFixtures.BASE
    private val card = Answer.ok(
        """{"card":{"staff_id":"s3","display_name":"Noa","roles":["trainer"],"bio":null,"photo":null,"background":null,""" +
            """"certificates":[],"social_links":[],"phone":null,"version":0}}""",
    )

    private fun homeWith(role: ActingRole, me: Me) {
        val acting = ActingContext(fake.api, "b1", role, me)
        val requests = RequestsModel(fake.api, acting) { now }
        rule.setOmni { HomeScreen(HomeViewModel(fake.api, acting), onOpen = {}, requests = requests, scope = appScope()) }
    }

    @Test fun `a manager's Home shows the requests section and no coming soon`() {
        fake.on("GET", requestsPath) { r -> if (r.query == "state=open") RequestFixtures.list(RequestFixtures.json(id = "r1")) else RequestFixtures.list() }
        homeWith(ActingRole.manager, managerMe)
        rule.waitUntil(5_000) { exists("requests-section") && exists("request-card") }
        assertTrue(!shown(hebrew(K.TABS_COMING_SOON)))
        assertTrue(!exists("next-appointment"))
    }

    @Test fun `a trainer's Home shows the next appointment and their own open requests`() {
        fake.on("GET", "/branches/b1/me/card", card)
        fake.on("GET", "/branches/b1/appointments", page(listOf(MemberFixtures.appointment("a1"))))
        fake.on("GET", requestsPath) { r ->
            if (r.query == "state=open") RequestFixtures.list(RequestFixtures.json(id = "r1", by = "s3", role = "trainer")) else RequestFixtures.list()
        }
        homeWith(ActingRole.trainer, trainerMe)
        rule.waitUntil(5_000) { exists("next-appointment") && exists("request-card") }
        assertTrue(shown(hebrew(K.REQUESTS_MINE)))
        assertTrue(exists("request-withdraw"))
    }

    @Test fun `a role with no request permission keeps today's Home and reads no requests`() {
        homeWith(ActingRole.manager, MemberFixtures.me)
        rule.waitForIdle()
        assertTrue(shown(hebrew(K.TABS_COMING_SOON)))
        assertTrue(!exists("requests-section"))
        assertEquals(0, fake.requests.size)
    }
}
