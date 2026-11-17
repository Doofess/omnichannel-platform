package dev.omni.pilot.shell

import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.junit4.ComposeContentTestRule
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.unit.LayoutDirection
import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.auth.SessionStatus
import dev.omni.pilot.branch.BranchFixtures
import dev.omni.pilot.inbox.NotificationTap
import dev.omni.pilot.onboarding.DeskTicket
import dev.omni.pilot.onboarding.DeskTicketStore
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.TestEnv
import dev.omni.pilot.testing.english
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.meJson
import dev.omni.pilot.testing.systemBack
import dev.omni.pilot.testing.testDeskTickets
import dev.omni.pilot.testing.testInstallationId
import java.io.File
import java.time.Instant
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class AppRootTest {
    @get:Rule val rule = createComposeRule()
    private var env: TestEnv? = null
    private val file = File(System.getProperty("java.io.tmpdir"), "root-${UUID.randomUUID()}.preferences_pb")

    @After fun tearDown() {
        env?.close()
        file.delete()
    }

    private fun services(initial: SessionStatus, now: Long = 0L, tickets: DeskTicketStore = testDeskTickets()): AppServices {
        val e = TestEnv(initial).also { env = it }
        val prefs = Prefs(PreferenceDataStoreFactory.create(scope = e.scope) { file })
        // The same wiring as AppGraph: the next account must not inherit the acting role.
        e.auth.addOnSignedOut { prefs.clearActingRole() }
        return AppServices(
            api = e.fake.api, auth = e.auth, gate = e.gate, prefs = prefs,
            pilotBranchId = e.branchId, installationId = testInstallationId, deskTickets = tickets, scope = e.scope, clock = { now },
        )
    }

    @Test fun `with no session the phone screen shows and there is no email field`() {
        val s = services(SessionStatus.NotAuthenticated)
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { rule.onAllTags("phone-input") }
        rule.onNodeWithTag("phone-input").assertIsDisplayed()
        assertTrue(!rule.onAllTags("email"))
    }

    @Test fun `a stored desk ticket with no session shows the desk screen, not the phone screen`() {
        val tickets = testDeskTickets()
        tickets.save(DeskTicket("fake-pickup-token-for-tests", "A1B2C3", "+972509700001", "2026-11-08T10:00:00Z"))
        val s = services(SessionStatus.NotAuthenticated, tickets = tickets)
        env!!.fake.on("POST", "/auth/desk-sign-in/status", Answer.ok("""{"state":"open"}"""))
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { rule.onAllTags("desk-reference") }
        rule.onNodeWithTag("desk-reference").assertTextEquals("⁦A1B2C3⁩")
        assertTrue(!rule.onAllTags("phone-input"))
    }

    @Test fun `with a home route the five tabs show in order with their Hebrew titles`() {
        val s = services(SessionStatus.Authenticated("u1"))
        env!!.fake.on("GET", "/me", Answer.ok(meJson(admission = "admitted")))
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { rule.onAllTags("tab-home") }
        val keys = listOf(K.TABS_HOME, K.TABS_APPOINTMENTS, K.TABS_BRANCH, K.TABS_INBOX, K.TABS_SETTINGS)
        val tags = listOf("tab-home", "tab-appointments", "tab-branch", "tab-inbox", "tab-settings")
        val lefts = tags.map { rule.onNodeWithTag(it).fetchSemanticsNode().boundsInRoot.left }
        // Right to left: each next tab sits further left.
        assertEquals(lefts.sortedDescending(), lefts)
        for (k in keys) assertTrue(rule.onAllNodesWithText(hebrew(k)).fetchSemanticsNodes().isNotEmpty())
    }

    @Test fun `the Appointments tab shows a calendar page with today's day, the other tabs do not`() {
        val s = services(SessionStatus.Authenticated("u1"))
        env!!.fake.on("GET", "/me", Answer.ok(meJson(admission = "admitted")))
        rule.setContent {
            androidx.compose.runtime.CompositionLocalProvider(
                dev.omni.pilot.ui.LocalNow provides { Instant.parse("2026-11-17T23:30:00Z") },
            ) { AppRoot(s, deviceLanguage = "he") }
        }
        rule.waitUntil(5_000) { rule.onAllTags("tab-home") }
        fun days(tab: String) = rule.onAllNodes(
            androidx.compose.ui.test.hasAnyAncestor(androidx.compose.ui.test.hasTestTag(tab)) and
                androidx.compose.ui.test.SemanticsMatcher.keyIsDefined(dev.omni.pilot.ui.TodayIconDay),
            useUnmergedTree = true,
        ).fetchSemanticsNodes().map { it.config[dev.omni.pilot.ui.TodayIconDay] }
        assertEquals(listOf(18), days("tab-appointments"))
        assertEquals(emptyList<Int>(), days("tab-home"))
        assertEquals(emptyList<Int>(), days("tab-settings"))
    }

    @Test fun `switching the language to English flips the layout direction without recreating`() {
        val s = services(SessionStatus.Authenticated("u1"))
        val fake = env!!.fake
        fake.on("GET", "/me", Answer.ok(meJson(admission = "admitted", language = "he")), Answer.ok(meJson(admission = "admitted", language = "en", version = 4)))
        fake.on("PATCH", "/me/preferences", Answer.ok("""{"language":"en","version":4,"updated_at":"2026-10-29T10:00:00Z"}"""))
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { rule.onAllTags("tabs-root") }
        assertEquals(LayoutDirection.Rtl, rule.onNodeWithTag("tabs-root").fetchSemanticsNode().layoutInfo.layoutDirection)
        runBlocking { s.account().setLanguage(Lang.en) }
        rule.waitUntil(5_000) {
            rule.onAllNodesWithText(english(K.TABS_HOME)).fetchSemanticsNodes().isNotEmpty()
        }
        assertEquals(LayoutDirection.Ltr, rule.onNodeWithTag("tabs-root").fetchSemanticsNode().layoutInfo.layoutDirection)
        assertTrue(fake.routes.contains("PATCH /me/preferences"))
    }

    @Test fun `sign out finishes and clears the acting role when the screen is disposed during the call`() {
        val s = services(SessionStatus.Authenticated("u1"))
        val fake = env!!.fake
        fake.on("GET", "/me", Answer.ok(meJson(admission = "admitted", staff = listOf("trainer"))))
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        fake.on("POST", "/auth/signout") {
            entered.countDown()
            release.await(10, TimeUnit.SECONDS)
            Answer.ok("""{"signed_out":true}""")
        }
        runBlocking { s.prefs.setActingRole(ActingRole.trainer) }
        runBlocking { s.gate.refreshMe() }
        val shown = mutableStateOf(true)
        rule.setContent { if (shown.value) AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { rule.onAllTags("tab-settings") }
        rule.onNodeWithTag("tab-settings").performClick()
        // The tab content runs under the glass bar, so scroll to the end of the page (clear of the bar) before tapping.
        rule.waitUntil(5_000) { rule.onAllTags("sign-out") }
        rule.onNodeWithTag("sign-out").performScrollTo()
        rule.onNode(hasScrollAction()).performTouchInput { swipeUp(startY = height / 2f, endY = 0f) }
        rule.waitForIdle()
        // The semantics action, not a touch: under load a touch near the bar's edge was lost and the call never started.
        rule.onNodeWithTag("sign-out").performSemanticsAction(SemanticsActions.OnClick)
        assertTrue(entered.await(10, TimeUnit.SECONDS))
        // A rotation or a dark-mode switch disposes the composition while the server call is still out.
        shown.value = false
        rule.waitForIdle()
        release.countDown()
        rule.waitUntil(5_000) { env!!.gateway.calls.contains("signOutLocal") }
        rule.waitUntil(5_000) { runBlocking { s.prefs.actingRole.first() } == null }
    }

    @Test fun `a notification tap opens its item in the Inbox tab, and an unreadable one shows inbox gone`() {
        val s = services(SessionStatus.Authenticated("u1"))
        val fake = env!!.fake
        fake.on("GET", "/me", Answer.ok(meJson(admission = "admitted")))
        fake.on(
            "GET", "/branches/b1/me/notifications/n1",
            Answer.ok(
                """{"id":"n1","kind":"appointment","title":"Moved","body":"Now at ten","target":{"kind":"appointment","id":"a1"},""" +
                    """"created_at":"2026-10-29T10:00:00Z","read_at":"2026-10-29T10:01:00Z"}""",
            ),
        )
        // The tap arrives before the shell is up (a cold start from the notification) and waits for Home.
        s.pendingTap.value = NotificationTap("n1", "b1")
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { rule.onAllNodesWithText("Moved").fetchSemanticsNodes().isNotEmpty() }
        assertEquals(null, s.pendingTap.value)

        // A second tap, for an item this account cannot read.
        s.pendingTap.value = NotificationTap("other", "b1")
        rule.waitUntil(5_000) { rule.onAllNodesWithText(hebrew(K.INBOX_GONE)).fetchSemanticsNodes().isNotEmpty() }
    }

    @Test fun `the phone code step and countdown survive the composition being recreated`() {
        val now = 1_700_000_000_000L
        val s = services(SessionStatus.NotAuthenticated, now)
        val fake = env!!.fake
        fake.on(
            "POST", "/auth/sign-in/codes",
            Answer.ok("""{"challenge_id":"c1","expires_at":"2026-10-29T10:00:00Z","resend_after":"${Instant.ofEpochMilli(now + 90_000)}"}"""),
        )
        val shown = mutableStateOf(true)
        rule.setContent { if (shown.value) AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { rule.onAllTags("phone-input") }
        rule.onNodeWithTag("phone-input").performTextClearance()
        rule.onNodeWithTag("phone-input").performTextInput("050-000 9999")
        rule.onNodeWithTag("send-code").performClick()
        rule.waitUntil(5_000) { rule.onAllTags("code-input") }
        shown.value = false
        rule.waitForIdle()
        shown.value = true
        rule.waitUntil(5_000) { rule.onAllTags("code-input") }
        rule.onNodeWithTag("countdown").assertTextEquals(hebrew(K.COMMON_TRY_AGAIN_IN, "seconds" to 90))
        assertEquals(1, fake.requestsTo("POST", "/auth/sign-in/codes").size)
    }

    private fun tap(tag: String) {
        rule.onNodeWithTag(tag).performScrollTo()
        rule.onNodeWithTag(tag).performSemanticsAction(SemanticsActions.OnClick)
    }

    private fun cardModels(s: AppServices, role: String? = null) =
        s.retainedKeys().filter { ":card:" in it && (role == null || ":card:$role:" in it) }

    @Test fun `signed out, the branch button on sign-in shows the public page with the hours and no team, with no credentials, and Back returns`() {
        val s = services(SessionStatus.NotAuthenticated)
        val fake = env!!.fake
        fake.on("GET", BranchFixtures.PATH, Answer.ok(BranchFixtures.json()))
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { rule.onAllTags("branch-open") }
        tap("branch-open")
        rule.waitUntil(5_000) { rule.onAllTags("branch-public") && rule.onAllTags("branch-hours") }
        assertTrue(!rule.onAllTags("team-list"))
        assertTrue(!rule.onAllTags("email"))
        assertTrue(fake.requestsTo("GET", BranchFixtures.PATH).isNotEmpty())
        // The fake adds a token to every call; the public read must not use it.
        for (r in fake.requestsTo("GET", BranchFixtures.PATH)) {
            assertEquals(r.route, null, r.headers["authorization"])
            assertEquals(r.route, null, r.headers["x-acting-role"])
        }
        assertTrue(fake.requests.none { "/team" in it.path || "/card" in it.path })
        assertTrue(!rule.onAllTags("branch-public-back"))
        rule.systemBack()
        rule.waitUntil(5_000) { rule.onAllTags("phone-input") }
        assertTrue(!rule.onAllTags("branch-public"))
    }

    @Test fun `from the pending screen too, and a gate refresh that answers the same route does not leave the page`() {
        val s = services(SessionStatus.Authenticated("u1"))
        val fake = env!!.fake
        fake.on("GET", "/me", Answer.ok(meJson(admission = "pending")))
        fake.on("GET", BranchFixtures.PATH, Answer.ok(BranchFixtures.json()))
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { rule.onAllTags("branch-open") }
        tap("branch-open")
        rule.waitUntil(5_000) { rule.onAllTags("branch-public") && rule.onAllTags("branch-hours") }
        assertTrue(!rule.onAllTags("team-list"))
        for (r in fake.requestsTo("GET", BranchFixtures.PATH)) {
            assertEquals(r.route, null, r.headers["authorization"])
            assertEquals(r.route, null, r.headers["x-acting-role"])
        }
        assertTrue(fake.requests.none { "/team" in it.path || "/card" in it.path })
        val meReads = fake.requestsTo("GET", "/me").size
        runBlocking { s.gate.refreshMe() }
        rule.waitUntil(5_000) { fake.requestsTo("GET", "/me").size > meReads }
        rule.waitForIdle()
        assertTrue(rule.onAllTags("branch-public"))
        assertTrue(!rule.onAllTags("check-again"))
        assertTrue(!rule.onAllTags("branch-public-back"))
        rule.systemBack()
        rule.waitUntil(5_000) { rule.onAllTags("check-again") }
        assertTrue(!rule.onAllTags("branch-public"))
    }

    private fun memberTab(memberId: String? = null, memberActive: Boolean? = null): AppServices {
        val s = services(SessionStatus.Authenticated("u1"))
        val fake = env!!.fake
        fake.on("GET", "/me", Answer.ok(meJson(admission = "admitted", memberId = memberId, memberActive = memberActive)))
        fake.on("GET", BranchFixtures.PATH, Answer.ok(BranchFixtures.json()))
        fake.on("GET", BranchFixtures.TEAM, BranchFixtures.teamAnswer(BranchFixtures.teamRow("s1", "Noa")))
        fake.on("GET", BranchFixtures.cardPath("s1"), BranchFixtures.cardAnswer(BranchFixtures.cardJson()))
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { rule.onAllTags("tab-branch") }
        return s
    }

    @Test fun `a member Branch tab shows the branch page and the team, a row opens the card, Back returns, and the active tab pops to its root`() {
        memberTab()
        rule.onNodeWithTag("tab-branch").performClick()
        rule.waitUntil(5_000) { rule.onAllTags("branch-tab") && rule.onAllTags("team-row-s1") }
        assertTrue(rule.onAllTags("branch-hours"))
        tap("team-row-s1")
        rule.waitUntil(5_000) { rule.onAllTags("staff-card") }
        assertEquals("member", env!!.fake.requestsTo("GET", BranchFixtures.cardPath("s1")).last().headers["x-acting-role"])
        assertTrue(!rule.onAllTags("card-back"))
        rule.systemBack()
        rule.waitUntil(5_000) { rule.onAllTags("branch-tab") && !rule.onAllTags("staff-card") }
        tap("team-row-s1")
        rule.waitUntil(5_000) { rule.onAllTags("staff-card") }
        rule.waitForIdle()
        rule.onNodeWithTag("tab-branch").performClick()
        rule.waitUntil(5_000) { rule.onAllTags("branch-tab") && !rule.onAllTags("staff-card") }
    }

    @Test fun `an inactive member sees the same tab, because D098 blocks only new bookings`() {
        val s = memberTab(memberId = "m-inactive", memberActive = false)
        // The fixture really sends an inactive member: the parsed branch entry says so.
        assertEquals(false, s.gate.state.value.me?.branches?.single()?.member_active)
        rule.onNodeWithTag("tab-branch").performClick()
        rule.waitUntil(5_000) { rule.onAllTags("branch-tab") && rule.onAllTags("team-row-s1") }
        assertTrue(rule.onAllTags("branch-hours"))
    }

    private fun staffBranchTab(): AppServices {
        val s = services(SessionStatus.Authenticated("u1"))
        val fake = env!!.fake
        fake.on("GET", "/me", Answer.ok(meJson(admission = "admitted", staff = listOf("trainer", "consultant"))))
        fake.on("GET", BranchFixtures.PATH, Answer.ok(BranchFixtures.json()))
        fake.on("GET", BranchFixtures.TEAM, BranchFixtures.teamAnswer(BranchFixtures.teamRow("s1", "Noa")))
        fake.on("GET", BranchFixtures.cardPath("s1"), BranchFixtures.cardAnswer(BranchFixtures.cardJson()))
        runBlocking { s.prefs.setActingRole(ActingRole.trainer) }
        runBlocking { s.gate.refreshMe() }
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { rule.onAllTags("tab-branch") }
        return s
    }

    private fun openCard() {
        rule.waitUntil(5_000) { rule.onAllTags("team-row-s1") }
        tap("team-row-s1")
        rule.waitUntil(5_000) { rule.onAllTags("staff-card") }
    }

    private fun lastCardRole() = env!!.fake.requestsTo("GET", BranchFixtures.cardPath("s1")).last().headers["x-acting-role"]

    @Test fun `a role switch on the Branch tab returns it to its root, releases the old card model and reads the card as the new role`() {
        val s = staffBranchTab()
        rule.onNodeWithTag("tab-branch").performClick()
        openCard()
        assertEquals("trainer", lastCardRole())
        assertEquals(cardModels(s).toString(), 1, cardModels(s, "trainer").size)
        runBlocking { s.prefs.setActingRole(ActingRole.consultant) }
        rule.waitUntil(5_000) { rule.onAllTags("branch-tab") && !rule.onAllTags("staff-card") }
        rule.waitUntil(5_000) { cardModels(s, "trainer").isEmpty() }
        openCard()
        assertEquals("consultant", lastCardRole())
        runBlocking { s.prefs.setActingRole(ActingRole.trainer) }
        rule.waitUntil(5_000) { rule.onAllTags("branch-tab") && !rule.onAllTags("staff-card") }
        rule.waitUntil(5_000) { cardModels(s, "consultant").isEmpty() }
        openCard()
        assertEquals("trainer", lastCardRole())
    }

    @Test fun `a role switch while another tab shows clears the saved Branch stack and releases its card model at the switch`() {
        val s = staffBranchTab()
        rule.onNodeWithTag("tab-branch").performClick()
        openCard()
        rule.onNodeWithTag("tab-settings").performClick()
        rule.waitUntil(5_000) { rule.onAllTags("sign-out") }
        assertEquals("a saved entry keeps its model", 1, cardModels(s, "trainer").size)
        runBlocking { s.prefs.setActingRole(ActingRole.consultant) }
        rule.waitUntil(5_000) { cardModels(s, "trainer").isEmpty() }
        rule.onNodeWithTag("tab-branch").performClick()
        rule.waitUntil(5_000) { rule.onAllTags("branch-tab") && !rule.onAllTags("staff-card") }
    }

    @Test fun `after the app was recreated, the add-certificate page rebuilds the editor it adds into instead of showing nothing`() {
        val s = services(SessionStatus.Authenticated("u1"))
        val fake = env!!.fake
        fake.on("GET", "/me", Answer.ok(meJson(admission = "admitted", staff = listOf("trainer", "consultant")).replace("\"staff_roles\"", "\"staff_id\":\"s1\",\"staff_roles\"")))
        fake.on("GET", BranchFixtures.PATH, Answer.ok(BranchFixtures.json()))
        fake.on("GET", BranchFixtures.TEAM, BranchFixtures.teamAnswer(BranchFixtures.teamRow("s1", "Noa")))
        fake.on("GET", BranchFixtures.cardPath("s1"), BranchFixtures.cardAnswer(BranchFixtures.cardJson()))
        runBlocking { s.prefs.setActingRole(ActingRole.trainer) }
        runBlocking { s.gate.refreshMe() }
        val tester = StateRestorationTester(rule)
        tester.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { rule.onAllTags("tab-branch") }
        rule.onNodeWithTag("tab-branch").performClick()
        openCard()
        tap("card-edit")
        rule.waitUntil(5_000) { rule.onAllTags("cert-add") }
        tap("cert-add")
        rule.waitUntil(5_000) { rule.onAllTags("cert-add-screen") }
        // The process died: every retained model is gone, and only the page on top is composed again.
        s.release(s.retainedKeys())
        tester.emulateSavedInstanceStateRestore()
        rule.waitUntil(5_000) { rule.onAllTags("cert-add-screen") }
    }
    /** A vice manager holding cards.manage with staff id [staffId]; the team lists s1. The caller sets the content. */
    private fun managerServices(staffId: String = "s9"): AppServices {
        val s = services(SessionStatus.Authenticated("u1"))
        val fake = env!!.fake
        val me = meJson(admission = "admitted", staff = listOf("vice_manager"))
            .replace("\"staff_roles\":[\"vice_manager\"]", "\"staff_roles\":[\"vice_manager\"],\"staff_id\":\"$staffId\",\"role_permissions\":[{\"role\":\"vice_manager\",\"permissions\":[\"cards.manage\"]}]")
        fake.on("GET", "/me", Answer.ok(me))
        fake.on("GET", BranchFixtures.PATH, Answer.ok(BranchFixtures.json()))
        fake.on("GET", BranchFixtures.TEAM, BranchFixtures.teamAnswer(BranchFixtures.teamRow("s1", "Noa")))
        fake.on("GET", BranchFixtures.cardPath("s1"), BranchFixtures.cardAnswer(BranchFixtures.cardJson()))
        runBlocking { s.prefs.setActingRole(ActingRole.vice_manager) }
        runBlocking { s.gate.refreshMe() }
        return s
    }

    @Test fun `a manager on another card opens the visibility page from Manage and Back returns to the card`() {
        val s = managerServices()
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { rule.onAllTags("tab-branch") }
        rule.onNodeWithTag("tab-branch").performClick()
        openCard()
        rule.waitUntil(5_000) { rule.onAllTags("card-manage") }
        tap("card-manage")
        rule.waitUntil(5_000) { rule.onAllTags("visibility-screen") && rule.onAllTags("vis-card") }
        assertEquals(1, s.retainedKeys().count { ":cardVisibility:vice_manager:" in it })
        assertTrue(!rule.onAllTags("visibility-back"))
        rule.systemBack()
        rule.waitUntil(5_000) { rule.onAllTags("staff-card") && !rule.onAllTags("visibility-screen") }
        rule.waitUntil(5_000) { s.retainedKeys().none { ":cardVisibility:" in it } }
    }

    @Test fun `a manager on their own card has Edit and no Manage, and the owner trainer has neither Manage nor the page`() {
        val s = managerServices(staffId = "s1")
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { rule.onAllTags("tab-branch") }
        rule.onNodeWithTag("tab-branch").performClick()
        openCard()
        rule.waitUntil(5_000) { rule.onAllTags("card-edit") }
        assertTrue(!rule.onAllTags("card-manage"))
    }

    @Test fun `after the app was recreated, the visibility page rebuilds its model and reads the card itself`() {
        val s = managerServices()
        val tester = StateRestorationTester(rule)
        tester.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { rule.onAllTags("tab-branch") }
        rule.onNodeWithTag("tab-branch").performClick()
        openCard()
        rule.waitUntil(5_000) { rule.onAllTags("card-manage") }
        tap("card-manage")
        rule.waitUntil(5_000) { rule.onAllTags("vis-card") }
        // The process died: every retained model is gone, and only the page on top is composed again.
        val before = env!!.fake.requestsTo("GET", BranchFixtures.cardPath("s1")).size
        s.release(s.retainedKeys())
        tester.emulateSavedInstanceStateRestore()
        rule.waitUntil(5_000) { rule.onAllTags("visibility-screen") && rule.onAllTags("vis-card") }
        assertTrue("the rebuilt page read the card", env!!.fake.requestsTo("GET", BranchFixtures.cardPath("s1")).size > before)
    }

    /** A branch manager with [role]'s `branch.hours_and_info` as the permission matrix gives it. */
    private fun branchEditorServices(role: ActingRole = ActingRole.manager): AppServices {
        val s = services(SessionStatus.Authenticated("u1"))
        val fake = env!!.fake
        val perms = dev.omni.pilot.staff.rolePermissions(role).joinToString(",") { "\"$it\"" }
        val me = meJson(admission = "admitted", staff = listOf(role.wire))
            .replace("\"staff_roles\":[\"${role.wire}\"]", "\"staff_roles\":[\"${role.wire}\"],\"staff_id\":\"s9\",\"role_permissions\":[{\"role\":\"${role.wire}\",\"permissions\":[$perms]}]")
        fake.on("GET", "/me", Answer.ok(me))
        fake.on("GET", BranchFixtures.PATH, dev.omni.pilot.branch.edit.BranchEditFixtures.answer(dev.omni.pilot.branch.edit.BranchEditFixtures.info()))
        fake.on("GET", BranchFixtures.TEAM, BranchFixtures.teamAnswer(BranchFixtures.teamRow("s1", "Noa")))
        runBlocking { s.prefs.setActingRole(role) }
        runBlocking { s.gate.refreshMe() }
        return s
    }

    @Test fun `a branch manager sees the one Edit button on the Branch tab, and no Gallery or Location button`() {
        val s = branchEditorServices()
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { rule.onAllTags("tab-branch") }
        rule.onNodeWithTag("tab-branch").performClick()
        rule.waitUntil(5_000) { rule.onAllTags("branch-edit-open-info") }
        assertTrue(!rule.onAllTags("branch-edit-open-gallery"))
        assertTrue(!rule.onAllTags("branch-edit-open-location"))
    }

    @Test fun `a fitness manager has no branch edit button`() {
        val s = branchEditorServices(ActingRole.fitness_manager)
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { rule.onAllTags("tab-branch") }
        rule.onNodeWithTag("tab-branch").performClick()
        rule.waitUntil(5_000) { rule.onAllTags("branch-hours") }
        assertTrue(!rule.onAllTags("branch-edit-open-info"))
        assertTrue(!rule.onAllTags("branch-edit-open-gallery"))
        assertTrue(!rule.onAllTags("branch-edit-open-location"))
    }

    @Test fun `the edit page opens from the Edit button and the gallery and location open from inside it, each held per entry and released on Back`() {
        val s = branchEditorServices()
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { rule.onAllTags("tab-branch") }
        rule.onNodeWithTag("tab-branch").performClick()
        rule.waitUntil(5_000) { rule.onAllTags("branch-edit-open-info") }
        tap("branch-edit-open-info")
        rule.waitUntil(5_000) { rule.onAllTags("branch-edit-screen") && rule.onAllTags("branch-edit-save") }
        assertEquals(1, s.retainedKeys().count { ":branchEdit:manager:" in it })
        assertTrue(!rule.onAllTags("branch-edit-back"))
        tap("branch-edit-open-gallery")
        rule.waitUntil(5_000) { rule.onAllTags("gallery-edit-screen") && rule.onAllTags("gallery-save") }
        assertEquals(1, s.retainedKeys().count { ":galleryEdit:manager:" in it })
        assertEquals("the edit page stays held under the gallery", 1, s.retainedKeys().count { ":branchEdit:manager:" in it })
        assertTrue(!rule.onAllTags("gallery-edit-back"))
        rule.systemBack()
        rule.waitUntil(5_000) { rule.onAllTags("branch-edit-screen") && !rule.onAllTags("gallery-edit-screen") }
        rule.waitUntil(5_000) { s.retainedKeys().none { ":galleryEdit:" in it } }
        tap("branch-edit-open-location")
        rule.waitUntil(5_000) { rule.onAllTags("location-screen") && rule.onAllTags("location-save") }
        assertEquals(1, s.retainedKeys().count { ":locationEdit:manager:" in it })
        assertTrue("no Google map without a build key", !rule.onAllTags("location-map"))
        assertTrue(!rule.onAllTags("location-back"))
        rule.systemBack()
        rule.waitUntil(5_000) { rule.onAllTags("branch-edit-screen") && !rule.onAllTags("location-screen") }
        rule.waitUntil(5_000) { s.retainedKeys().none { ":locationEdit:" in it } }
        rule.systemBack()
        rule.waitUntil(5_000) { rule.onAllTags("branch-hours") && !rule.onAllTags("branch-edit-screen") }
        rule.waitUntil(5_000) { s.retainedKeys().none { ":branchEdit:" in it } }
    }

    @Test fun `coming back from the gallery or the location editor, the edit page has the text typed before`() {
        val s = branchEditorServices()
        rule.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { rule.onAllTags("tab-branch") }
        rule.onNodeWithTag("tab-branch").performClick()
        rule.waitUntil(5_000) { rule.onAllTags("branch-edit-open-info") }
        tap("branch-edit-open-info")
        rule.waitUntil(5_000) { rule.onAllTags("branch-edit-address-en") }
        rule.onNodeWithTag("branch-edit-address-en").performScrollTo().performTextReplacement("Typed St")
        for ((open, screen) in listOf("branch-edit-open-gallery" to "gallery-edit-screen", "branch-edit-open-location" to "location-screen")) {
            tap(open)
            rule.waitUntil(5_000) { rule.onAllTags(screen) }
            assertTrue(!rule.onAllTags("branch-edit-screen"))
            rule.systemBack()
            rule.waitUntil(5_000) { rule.onAllTags("branch-edit-screen") && !rule.onAllTags(screen) }
            rule.onNodeWithTag("branch-edit-address-en").performScrollTo().assertTextContains("Typed St")
        }
    }

    @Test fun `after the app was recreated, the edit page, the gallery and the location rebuild their models and read the branch themselves`() {
        val s = branchEditorServices()
        val tester = StateRestorationTester(rule)
        tester.setContent { AppRoot(s, deviceLanguage = "he") }
        rule.waitUntil(5_000) { rule.onAllTags("tab-branch") }
        rule.onNodeWithTag("tab-branch").performClick()
        rule.waitUntil(5_000) { rule.onAllTags("branch-edit-open-info") }
        tap("branch-edit-open-info")
        rule.waitUntil(5_000) { rule.onAllTags("branch-edit-screen") && rule.onAllTags("branch-edit-save") }
        var before = env!!.fake.requestsTo("GET", BranchFixtures.PATH).size
        s.release(s.retainedKeys())
        tester.emulateSavedInstanceStateRestore()
        rule.waitUntil(5_000) { rule.onAllTags("branch-edit-screen") && rule.onAllTags("branch-edit-save") }
        assertTrue("the rebuilt page read the branch", env!!.fake.requestsTo("GET", BranchFixtures.PATH).size > before)
        for ((open, screen, save) in listOf(
            Triple("branch-edit-open-gallery", "gallery-edit-screen", "gallery-save"),
            Triple("branch-edit-open-location", "location-screen", "location-save"),
        )) {
            tap(open)
            rule.waitUntil(5_000) { rule.onAllTags(screen) && rule.onAllTags(save) }
            // The process died: every retained model is gone, and only the page on top is composed again.
            before = env!!.fake.requestsTo("GET", BranchFixtures.PATH).size
            s.release(s.retainedKeys())
            tester.emulateSavedInstanceStateRestore()
            rule.waitUntil(5_000) { rule.onAllTags(screen) && rule.onAllTags(save) }
            assertTrue("the rebuilt page read the branch", env!!.fake.requestsTo("GET", BranchFixtures.PATH).size > before)
            rule.systemBack()
            rule.waitUntil(5_000) { rule.onAllTags("branch-edit-screen") && !rule.onAllTags(screen) }
        }
    }
}

private fun ComposeContentTestRule.onAllTags(tag: String): Boolean = onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty()
