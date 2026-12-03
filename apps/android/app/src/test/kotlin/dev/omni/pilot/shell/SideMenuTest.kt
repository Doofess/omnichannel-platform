package dev.omni.pilot.shell

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import dev.omni.pilot.appointments.detail.ExternalLinks
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.staff.StaffFixtures
import dev.omni.pilot.auth.SessionStatus
import dev.omni.pilot.branch.BranchFixtures
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.TestEnv
import dev.omni.pilot.testing.english
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.meJson
import dev.omni.pilot.testing.systemBack
import dev.omni.pilot.testing.testDeskTickets
import dev.omni.pilot.testing.testInstallationId
import dev.omni.pilot.ui.assertWhatsAppLogo
import java.io.File
import java.util.UUID
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The bar of three and the side menu (S26, S35, D528). */
@RunWith(RobolectricTestRunner::class)
class SideMenuTest {
    @get:Rule val rule = createComposeRule()
    private var env: TestEnv? = null
    private val file = File(System.getProperty("java.io.tmpdir"), "sidemenu-${UUID.randomUUID()}.preferences_pb")

    @After fun tearDown() {
        env?.close()
        file.delete()
    }

    private fun exists(tag: String) = rule.onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty()

    private val opened = mutableListOf<String>()

    private fun shell(
        language: String,
        me: String,
        unread: Int? = null,
        card: List<Answer> = emptyList(),
        branch: Answer = Answer.ok(BranchFixtures.json()),
    ) {
        val e = TestEnv(SessionStatus.Authenticated("u1")).also { env = it }
        e.fake.on("GET", "/me", Answer.ok(me))
        if (card.isNotEmpty()) e.fake.on("GET", "/branches/b1/me/card", *card.toTypedArray())
        e.fake.on("GET", BranchFixtures.PATH, branch)
        e.fake.on("GET", BranchFixtures.TEAM, BranchFixtures.teamAnswer(BranchFixtures.teamRow("s1", "Noa")))
        if (unread != null) e.fake.on("GET", "/branches/b1/me/activity/count", Answer.ok("""{"count":$unread}"""))
        val s = AppServices(
            api = e.fake.api, auth = e.auth, gate = e.gate, prefs = Prefs(PreferenceDataStoreFactory.create(scope = e.scope) { file }),
            pilotBranchId = e.branchId, installationId = testInstallationId, deskTickets = testDeskTickets(), scope = e.scope, clock = { 0L },
            external = ExternalLinks { url -> opened += url; true },
        )
        rule.setContent { AppRoot(s, deviceLanguage = language) }
        rule.waitUntil(5_000) { exists("tab-home") }
    }

    private fun openMenu() {
        rule.onNodeWithTag("shell-menu-button").performClick()
        rule.waitUntil(5_000) { exists("shell-menu") }
    }

    @Test fun `the bar has three tabs, Home, Appointments, Activity, with Appointments in the middle in both directions`() {
        shell("he", meJson(admission = "admitted"))
        assertTrue(!exists("tab-branch") && !exists("tab-settings"))
        fun lefts() = listOf("tab-home", "tab-appointments", "tab-activity").map { rule.onNodeWithTag(it).fetchSemanticsNode().boundsInRoot.left }
        // Hebrew runs right to left: Home is the rightmost.
        assertEquals(lefts().sortedDescending(), lefts())
        assertEquals(3, rule.onAllNodesWithTag("tab-home").fetchSemanticsNodes().size + rule.onAllNodesWithTag("tab-appointments").fetchSemanticsNodes().size + rule.onAllNodesWithTag("tab-activity").fetchSemanticsNodes().size)
    }

    @Test fun `in English the same three tabs run left to right`() {
        shell("en", meJson(admission = "admitted", language = "en"))
        val lefts = listOf("tab-home", "tab-appointments", "tab-activity").map { rule.onNodeWithTag(it).fetchSemanticsNode().boundsInRoot.left }
        assertEquals(lefts.sorted(), lefts)
        assertTrue(!exists("tab-branch") && !exists("tab-settings"))
    }

    @Test fun `the Activity badge is still on the bar`() {
        shell("he", meJson(admission = "admitted", staff = listOf("manager")), unread = 3)
        rule.waitUntil(5_000) { rule.onAllNodes(hasTestTag("activity-badge"), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() }
    }

    @Test fun `the menu button opens the menu, which enters from the right in Hebrew`() {
        shell("he", meJson(admission = "admitted"))
        assertTrue(!exists("shell-menu"))
        openMenu()
        rule.waitForIdle()
        val root = rule.onNodeWithTag("tabs-root").fetchSemanticsNode().boundsInRoot
        val menu = rule.onNodeWithTag("shell-menu").fetchSemanticsNode().boundsInRoot
        assertEquals("flush with the right edge", root.right, menu.right, 1f)
    }

    @Test fun `in English the menu enters from the left`() {
        shell("en", meJson(admission = "admitted", language = "en"))
        openMenu()
        rule.waitForIdle()
        val root = rule.onNodeWithTag("tabs-root").fetchSemanticsNode().boundsInRoot
        val menu = rule.onNodeWithTag("shell-menu").fetchSemanticsNode().boundsInRoot
        assertEquals("flush with the left edge", root.left, menu.left, 1f)
    }

    @Test fun `Branch and Settings open their stacks from the menu`() {
        shell("he", meJson(admission = "admitted"))
        openMenu()
        rule.onNodeWithTag("shell-menu-branch").performClick()
        rule.waitUntil(5_000) { exists("branch-tab") }
        assertTrue("the menu closes", !exists("shell-menu"))
        openMenu()
        rule.onNodeWithTag("shell-menu-settings").performClick()
        rule.waitUntil(5_000) { exists("sign-out") }
        assertTrue(!exists("shell-menu"))
    }

    private val serviceUrl = "https://wa.me/97239876543"
    private fun withService(url: String? = serviceUrl) = Answer.ok(BranchFixtures.json(customerServiceWhatsapp = url))

    @Test fun `a member's menu has a Customer service row after Settings that opens the branch's WhatsApp and closes the menu`() {
        shell("he", meJson(admission = "admitted"), branch = withService())
        openMenu()
        rule.waitUntil(5_000) { exists("shell-menu-customer-service") }
        rule.onNodeWithTag("shell-menu-customer-service").assertTextEquals(hebrew(K.BRANCH_CUSTOMER_SERVICE))
        rule.assertWhatsAppLogo("shell-menu-customer-service")
        val settings = rule.onNodeWithTag("shell-menu-settings").fetchSemanticsNode().boundsInRoot.top
        val service = rule.onNodeWithTag("shell-menu-customer-service").fetchSemanticsNode().boundsInRoot.top
        assertTrue("after Settings", service > settings)
        rule.onNodeWithTag("shell-menu-customer-service").performClick()
        rule.waitUntil(5_000) { !exists("shell-menu") }
        assertEquals(listOf(serviceUrl), opened)
    }

    @Test fun `a staff acting role has no Customer service row`() {
        shell("he", meJson(admission = "admitted", staff = listOf("manager")), branch = withService())
        openMenu()
        rule.waitForIdle()
        assertTrue(exists("shell-menu-branch") && exists("shell-menu-settings"))
        assertTrue(!exists("shell-menu-customer-service"))
        assertEquals("the branch is not read for staff", 0, env!!.fake.requestsTo("GET", BranchFixtures.PATH).size)
    }

    @Test fun `a member who is also staff, acting as staff, has no Customer service row`() {
        shell("he", meJson(admission = "admitted", memberId = "m1", staff = listOf("trainer")), branch = withService())
        openMenu()
        rule.waitForIdle()
        assertTrue("acting as staff: the role line shows", exists("shell-menu-role"))
        assertTrue(exists("shell-menu-branch") && exists("shell-menu-settings"))
        assertTrue(!exists("shell-menu-customer-service"))
    }

    private fun branchReads() = env!!.fake.requestsTo("GET", BranchFixtures.PATH).size

    private fun serviceLink(): String? =
        rule.onAllNodesWithTag("shell-menu-customer-service").fetchSemanticsNodes().singleOrNull()?.config?.getOrNull(MenuServiceUrl)

    @Test fun `each open reads the branch again, so a changed customer-service number reaches the menu`() {
        shell("he", meJson(admission = "admitted"), branch = withService())
        env!!.fake.on("GET", BranchFixtures.PATH, withService(), withService("https://wa.me/972535550000"))
        openMenu()
        rule.waitUntil(5_000) { exists("shell-menu-customer-service") }
        rule.systemBack()
        rule.waitUntil(5_000) { !exists("shell-menu") }
        openMenu()
        // The second read is recorded before its answer is published, and the row keeps the first link until then: wait for the
        // link the tap will open, not for the request.
        rule.waitUntil(5_000) { serviceLink() == "https://wa.me/972535550000" }
        assertEquals(2, branchReads())
        rule.onNodeWithTag("shell-menu-customer-service").performClick()
        assertEquals(listOf("https://wa.me/972535550000"), opened)
    }

    @Test fun `a failed read at a later open keeps the row it already had`() {
        shell("he", meJson(admission = "admitted"), branch = withService())
        env!!.fake.on("GET", BranchFixtures.PATH, withService(), Answer.NetworkFailure)
        openMenu()
        rule.waitUntil(5_000) { exists("shell-menu-customer-service") }
        rule.systemBack()
        rule.waitUntil(5_000) { !exists("shell-menu") }
        openMenu()
        rule.waitUntil(5_000) { branchReads() == 2 }
        rule.waitForIdle()
        assertTrue(exists("shell-menu-customer-service"))
    }

    @Test fun `after a failed read, opening the menu again reads the branch again and shows the row`() {
        shell("he", meJson(admission = "admitted"), branch = Answer.NetworkFailure)
        env!!.fake.on("GET", BranchFixtures.PATH, Answer.NetworkFailure, withService())
        openMenu()
        rule.waitUntil(5_000) { branchReads() == 1 }
        rule.waitForIdle()
        assertTrue(!exists("shell-menu-customer-service"))
        rule.systemBack()
        rule.waitUntil(5_000) { !exists("shell-menu") }
        openMenu()
        rule.waitUntil(5_000) { exists("shell-menu-customer-service") }
        assertEquals(2, branchReads())
    }

    private fun assertNoServiceRow(branch: Answer) {
        shell("he", meJson(admission = "admitted"), branch = branch)
        openMenu()
        rule.waitUntil(5_000) { env!!.fake.requestsTo("GET", BranchFixtures.PATH).isNotEmpty() }
        rule.waitForIdle()
        assertTrue(exists("shell-menu-branch") && exists("shell-menu-settings"))
        assertTrue(!exists("shell-menu-customer-service"))
    }

    @Test fun `no Customer service row without a number`() = assertNoServiceRow(withService(null))

    @Test fun `no Customer service row for an http link`() = assertNoServiceRow(withService("http://wa.me/97239876543"))

    @Test fun `no Customer service row when the branch cannot be read`() = assertNoServiceRow(Answer.NetworkFailure)

    @Test fun `Back closes the menu and leaves the page as it was`() {
        shell("he", meJson(admission = "admitted"))
        openMenu()
        rule.systemBack()
        rule.waitUntil(5_000) { !exists("shell-menu") }
        assertTrue("still on Home", exists("home") && exists("tab-home"))
    }

    @Test fun `Back with the menu open on a staff calendar away from its first view closes the menu and leaves the view`() {
        shell("he", meJson(admission = "admitted", staff = listOf("manager")))
        val fake = env!!.fake
        fake.on("GET", "/branches/b1/providers", MemberFixtures.page(listOf(StaffFixtures.providerJson("s1", "trainer"))))
        fake.on("GET", "/branches/b1/appointment-types", MemberFixtures.page(listOf(StaffFixtures.typeJson("t1", "trainer_session"))))
        fake.on("GET", "/branches/b1/availability", Answer.ok(StaffFixtures.availabilityJson(emptyList(), emptyList())))
        fake.on("GET", "/branches/b1/calendar", MemberFixtures.page(emptyList()))
        rule.onNodeWithTag("tab-appointments").performClick()
        rule.waitUntil(5_000) { exists("calendar-view-menu") }
        rule.onNodeWithTag("calendar-view-menu").performClick()
        rule.onNodeWithTag("calendar-view-month").performClick()
        rule.waitUntil(5_000) { exists("month-grid") }
        rule.waitForIdle()
        openMenu()
        rule.systemBack()
        rule.waitUntil(5_000) { !exists("shell-menu") }
        rule.waitForIdle()
        assertTrue("the month is still on show", exists("month-grid"))
    }

    @Test fun `Back closes the menu opened on another tab's root, and that tab stays on show`() {
        shell("he", meJson(admission = "admitted"))
        rule.onNodeWithTag("tab-appointments").performClick()
        rule.waitUntil(5_000) { exists("shell-menu-button") }
        openMenu()
        rule.systemBack()
        rule.waitUntil(5_000) { !exists("shell-menu") }
        rule.onNodeWithTag("tab-appointments").assertIsSelected()
        assertTrue("not back on Home", !exists("home"))
    }

    // A phone wide enough (411 dp) to leave a strip of the page beside the 360 dp menu.
    @Config(qualifiers = "w411dp-h891dp")
    @Test fun `a tap on the dimmed page beside the menu closes it`() {
        shell("he", meJson(admission = "admitted"))
        openMenu()
        rule.waitForIdle()
        // Hebrew: the menu is on the right, so the far left is the dimmed page.
        rule.onNodeWithTag("tabs-root").performTouchInput { click(Offset(8f, centerY)) }
        rule.waitUntil(5_000) { !exists("shell-menu") }
        assertTrue("still on Home", exists("home"))
    }

    @Config(qualifiers = "w411dp-h891dp")
    @Test fun `a swipe in from the start edge does not open the menu`() {
        shell("he", meJson(admission = "admitted"))
        // Hebrew: the start edge is on the right, so the swipe runs from the right edge to the left.
        rule.onNodeWithTag("tabs-root").performTouchInput { swipeLeft(startX = right - 1f, endX = centerX) }
        rule.waitForIdle()
        assertTrue(!exists("shell-menu"))
    }

    @Test fun `the close button closes the menu and is spoken as Close menu`() {
        shell("en", meJson(admission = "admitted", language = "en"))
        openMenu()
        val spoken = rule.onNodeWithTag("shell-menu-close").fetchSemanticsNode().config[SemanticsProperties.ContentDescription].joinToString("")
        assertEquals(english(K.SHELL_MENU_CLOSE), spoken)
        rule.onNodeWithTag("shell-menu-close").performClick()
        rule.waitUntil(5_000) { !exists("shell-menu") }
    }

    @Test fun `the header shows the photo, the name and the role line`() {
        shell("he", meJson(admission = "admitted", staff = listOf("manager"), staffName = "Noa Levi", staffId = "s1"))
        openMenu()
        assertTrue(exists("shell-menu-photo"))
        rule.onNodeWithTag("shell-menu-name").assertTextEquals("Noa Levi")
        assertTrue(exists("shell-menu-role"))
    }

    private val photoUrl = "https://media.test/p1.jpg?sig=1"
    private val cardWithPhoto =
        """{"card":{"staff_id":"s1","display_name":"Noa","roles":["manager"],"bio":null,""" +
            """"photo":{"media_id":"p1","url":"$photoUrl","expires_at":"2030-01-01T00:00:00Z","content_type":"image/jpeg","byte_size":10},""" +
            """"background":null,"certificates":[],"social_links":[],"phone":null,"version":0}}"""

    private fun shownPhoto(): String? =
        rule.onNode(SemanticsMatcher.keyIsDefined(MenuPhotoUrl), useUnmergedTree = true).fetchSemanticsNode().config.getOrNull(MenuPhotoUrl)

    @Test fun `a staff header keeps the last photo when the card cannot be read again on the next open`() {
        val me = meJson(admission = "admitted", staff = listOf("manager"), staffName = "Noa Levi", staffId = "s1")
        shell("he", me, card = listOf(Answer.ok(cardWithPhoto), Answer.NetworkFailure))
        openMenu()
        rule.waitUntil(5_000) { shownPhoto() == photoUrl }
        rule.onNodeWithTag("shell-menu-close").performClick()
        rule.waitUntil(5_000) { !exists("shell-menu") }
        openMenu()
        rule.waitUntil(5_000) { env!!.fake.requestsTo("GET", "/branches/b1/me/card").size == 2 }
        rule.waitForIdle()
        assertEquals("not the initials", photoUrl, shownPhoto())
    }

    @Test fun `the button is spoken as Open menu and has no visible text`() {
        shell("he", meJson(admission = "admitted"))
        val node = rule.onNodeWithTag("shell-menu-button").fetchSemanticsNode()
        assertEquals(hebrew(K.SHELL_MENU_OPEN), node.config[SemanticsProperties.ContentDescription].joinToString(""))
        assertNull(node.config.getOrNull(SemanticsProperties.Text))
        val inner = rule.onAllNodes(androidx.compose.ui.test.hasAnyAncestor(hasTestTag("shell-menu-button")) and androidx.compose.ui.test.SemanticsMatcher.keyIsDefined(SemanticsProperties.Text), useUnmergedTree = true)
        assertEquals(0, inner.fetchSemanticsNodes().size)
    }
}
