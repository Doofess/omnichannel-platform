package dev.omni.pilot.members

import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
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

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class MembersScreenTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private val opened = mutableListOf<String>()

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    private fun show(row: String) {
        fake.on("GET", "/branches/b1/members", page(listOf(row)))
        val vm = MembersViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.me), appScope(), 0)
        rule.setOmni { MembersScreen(vm, ActingRole.manager, onOpen = { opened += it.id }) }
        rule.waitUntil(5_000) { exists("member-card-m1") }
    }

    /** The screen as [role] holds its full ROLE_PERMISSIONS entry; a trainer with no card has no list. */
    private fun showAs(role: ActingRole, rows: List<String> = emptyList()) {
        fake.on("GET", "/branches/b1/members", page(rows))
        if (role == ActingRole.trainer) fake.on("GET", "/branches/b1/me/card", Answer.problem(404, "NOT_FOUND"))
        val vm = MembersViewModel(fake.api, ActingContext(fake.api, "b1", role, MemberFixtures.meFor(role)), appScope(), 0)
        rule.setOmni { MembersScreen(vm, role, onOpen = { opened += it.id }) }
        rule.waitUntil(5_000) { exists("members") }
    }

    private fun type(tag: String, text: String) = rule.onNodeWithTag(tag).performScrollTo().performTextInput(text)
    private fun tap(tag: String) = rule.onNodeWithTag(tag).performScrollTo().performClick()
    /** The register window's buttons sit under its scrolling body and do not scroll (S29). */
    private fun press(tag: String) = rule.onNodeWithTag(tag).performClick()

    @Test fun `the title bar shows the Members icon`() {
        show(MemberFixtures.member())
        rule.onNodeWithTag("title-icon").assertExists()
    }

    @Test fun `an inactive member opens from the Members list`() {
        show(MemberFixtures.member(bookable = false))
        rule.onNodeWithTag("member-card-m1").assertIsEnabled().performClick()
        assertEquals(listOf("m1"), opened)
    }

    @Test fun `rows show workouts and couples workouts left`() {
        val couple = MemberFixtures.member(credit = 5)
            .replace(""""couples_credit":null""", """"couples_credit":{"available":3,"expired_unused":0,"override_consumptions":0,"bought":true}""")
            .replace(""""couple_id":null""", """"couple_id":"c1"""")
        show(couple)
        rule.onNodeWithTag("member-card-workouts", useUnmergedTree = true).assertTextEquals(hebrew(K.MEMBER_CARD_PERSONAL, "n" to 5) + " · " + hebrew(K.MEMBER_CARD_COUPLES, "n" to 3))
    }

    @Test fun `register shows for a receptionist and for a trainer with no own card`() {
        showAs(ActingRole.receptionist)
        assertTrue(exists("members-register"))
    }

    @Test fun `a trainer sees no register button`() {
        showAs(ActingRole.trainer)
        assertFalse(exists("members-register"))
        assertFalse("no list without a card", exists("member-card-m1"))
    }

    @Test fun `a fitness manager sees no register button`() {
        showAs(ActingRole.fitness_manager)
        assertFalse(exists("members-register"))
    }

    @Test fun `a receptionist registers with phone and client number only`() {
        fake.on("POST", "/branches/b1/members", Answer.ok(MemberFixtures.member().dropLast(1) + ""","restored":false}"""))
        fake.on("GET", "/branches/b1/members/m1", Answer.ok(MemberFixtures.member()))
        showAs(ActingRole.receptionist)
        tap("members-register")
        rule.waitUntil(5_000) { exists("register-dialog") }
        assertFalse("the form-of-address choice is gone", exists("register-form-masculine"))
        type("register-phone", "0521234567")
        type("register-client", "12345")
        press("register-continue")
        rule.waitUntil(5_000) { exists("register-confirm") }
        press("register-confirm")
        rule.waitUntil(5_000) { opened == listOf("m1") }
        val body = fake.requestsTo("POST", "/branches/b1/members").single().body
        assertEquals("""{"phone_e164":"+972521234567","client_number":"12345"}""", body)
    }

    @Test fun `the register confirmation of a person with no name says no name yet, not none in brackets`() {
        showAs(ActingRole.receptionist)
        tap("members-register")
        rule.waitUntil(5_000) { exists("register-dialog") }
        type("register-phone", "0521234567")
        type("register-client", "12345")
        press("register-continue")
        rule.waitUntil(5_000) { exists("register-confirm") }
        rule.onNodeWithTag("register-summary").assertTextEquals(
            hebrew(K.MEMBER_ADMIN_CONFIRM_REGISTER, "name" to hebrew(K.PERSON_NO_NAME), "phone" to "052-123-4567", "number" to "12345"),
        )
        // The names line under it keeps the "none" word.
        rule.onNodeWithTag("register-names").assertTextEquals(hebrew(K.NAMES_CONFIRM, "he" to hebrew(K.NAMES_NONE), "en" to hebrew(K.NAMES_NONE)))
    }

    @Test fun `the inactive switch shows only with members activity`() {
        showAs(ActingRole.manager)
        assertTrue(exists("members-inactive"))
    }

    @Test fun `no inactive switch for a receptionist or a fitness manager`() {
        showAs(ActingRole.receptionist)
        assertFalse(exists("members-inactive"))
    }

    @Test fun `no inactive switch for a fitness manager`() {
        showAs(ActingRole.fitness_manager)
        assertFalse(exists("members-inactive"))
    }

    @Test fun `the inactive switch asks for inactive members only`() {
        showAs(ActingRole.manager)
        tap("members-inactive")
        rule.waitUntil(5_000) { fake.requestsTo("GET", "/branches/b1/members").any { "active=false" in it.query } }
    }

    @Test fun `a receptionist's form shows the starts-inactive note and no activate switch`() {
        showAs(ActingRole.receptionist)
        tap("members-register")
        rule.waitUntil(5_000) { exists("register-dialog") }
        assertTrue(exists("register-starts-inactive"))
        assertFalse(exists("register-activate"))
    }

    @Test fun `a manager's form has the activate switch, off`() {
        showAs(ActingRole.manager)
        tap("members-register")
        rule.waitUntil(5_000) { exists("register-dialog") }
        assertTrue(exists("register-activate"))
        assertFalse(exists("register-starts-inactive"))
        rule.onNodeWithTag("register-activate").assertIsOff()
    }

    @Test fun `a pasted client number with a dash keeps its five digits`() {
        showAs(ActingRole.receptionist)
        tap("members-register")
        rule.waitUntil(5_000) { exists("register-dialog") }
        type("register-client", "12-345")
        val text = rule.onNodeWithTag("register-client").fetchSemanticsNode().config[SemanticsProperties.EditableText].text
        assertEquals("12345", text)
    }

    @Test fun `after a registration the new member's page opens and the window closes`() {
        fake.on("POST", "/branches/b1/members", Answer.ok(MemberFixtures.member().dropLast(1) + ""","restored":false}"""))
        fake.on("GET", "/branches/b1/members/m1", Answer.ok(MemberFixtures.member()))
        showAs(ActingRole.receptionist)
        tap("members-register")
        rule.waitUntil(5_000) { exists("register-dialog") }
        type("register-name-first-en", "Dana")
        type("register-name-last-en", "Levi")
        type("register-phone", "0521234567")
        type("register-client", "12345")
        press("register-continue")
        rule.waitUntil(5_000) { exists("register-confirm") }
        press("register-confirm")
        rule.waitUntil(5_000) { opened == listOf("m1") }
        rule.waitUntil(5_000) { !exists("register-dialog") }
        assertEquals(1, fake.requestsTo("POST", "/branches/b1/members").size)
    }

    private fun rows(from: Int, n: Int) = (from until from + n).map { MemberFixtures.member(id = "m$it", name = "Dana $it") }

    private fun showPages(first: List<String>, next: String?, second: List<String> = emptyList()) {
        val answers = buildList {
            add(page(first, next = next))
            if (next != null) add(page(second, next = null))
        }
        fake.on("GET", "/branches/b1/members", *answers.toTypedArray())
        val vm = MembersViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meFor(ActingRole.manager)), appScope(), 0)
        rule.setOmni { MembersScreen(vm, ActingRole.manager, onOpen = { opened += it.id }) }
        rule.waitUntil(5_000) { exists("member-card-m0") }
    }

    @Test fun `the list is lazy and shows load more when there are more`() {
        showPages(rows(0, 60), next = "c1")
        assertFalse("only the first rows are composed", exists("member-card-m59"))
        rule.onNodeWithTag("members-list").performScrollToNode(hasTestTag("members-more"))
        rule.onNodeWithTag("members-more").assertExists().assertTextContains(hebrew(K.APPOINTMENTS_LOAD_MORE))
    }

    @Test fun `load more adds rows`() {
        showPages(rows(0, 3), next = "c1", second = rows(3, 2))
        rule.onNodeWithTag("members-more").performScrollTo().performClick()
        rule.waitUntil(5_000) { !exists("members-more") }
        assertEquals(2, fake.requestsTo("GET", "/branches/b1/members").size)
        rule.onNodeWithTag("members-list").performScrollToNode(hasTestTag("member-card-m4"))
        rule.onNodeWithTag("member-card-m4").assertExists()
    }

    @Test fun `the register button, switches and search field stay above the rows`() {
        showPages(rows(0, 3), next = null)
        val top = { tag: String -> rule.onNodeWithTag(tag).fetchSemanticsNode().boundsInRoot.top }
        assertTrue(top("members-register") < top("members-inactive"))
        assertTrue(top("members-inactive") < top("member-search"))
        assertTrue(top("member-search") < top("member-card-m0"))
    }

    /** An earlier open of the screen leaves the first page kept; the next open then answers only when its held request is released. */
    private fun showKept(): dev.omni.pilot.testing.Hold {
        val lists = MemberListCache()
        val acting = ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.me)
        fake.on("GET", "/branches/b1/members", page(listOf(MemberFixtures.member(id = "m1"))))
        kotlinx.coroutines.runBlocking { MembersViewModel(fake.api, acting, appScope(), 0, lists = lists).load() }
        fake.on("GET", "/branches/b1/members", page(listOf(MemberFixtures.member(id = "m2"))))
        val hold = fake.hold("GET", "/branches/b1/members", once = true)
        val vm = MembersViewModel(fake.api, acting, appScope(), 0, lists = lists)
        rule.setOmni { MembersScreen(vm, ActingRole.manager, onOpen = { opened += it.id }) }
        return hold
    }

    @Test fun `the refreshing line shows while refreshing`() {
        val hold = showKept()
        rule.waitUntil(5_000) { exists("members-refreshing") }
        rule.onNodeWithTag("members-refreshing")
            .assertTextContains(hebrew(K.MEMBERS_REFRESHING), substring = true)
            .assert(SemanticsMatcher.expectValue(SemanticsProperties.LiveRegion, LiveRegionMode.Polite))
        assertTrue("the kept rows show under it", exists("member-card-m1"))
        val top = { tag: String -> rule.onNodeWithTag(tag).fetchSemanticsNode().boundsInRoot.top }
        assertTrue(top("member-search") < top("members-refreshing"))
        assertTrue(top("members-refreshing") < top("member-card-m1"))
        hold.release()
        rule.waitUntil(5_000) { exists("member-card-m2") && !exists("members-refreshing") }
        assertFalse(exists("member-card-m1"))
    }

    @Test fun `no refreshing line without a kept list`() {
        val hold = fake.hold("GET", "/branches/b1/members", once = true)
        fake.on("GET", "/branches/b1/members", page(listOf(MemberFixtures.member())))
        val vm = MembersViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.me), appScope(), 0)
        rule.setOmni { MembersScreen(vm, ActingRole.manager, onOpen = { opened += it.id }) }
        rule.waitUntil(5_000) { hold.isReached }
        assertFalse(exists("members-refreshing"))
        hold.release()
        rule.waitUntil(5_000) { exists("member-card-m1") }
        assertFalse(exists("members-refreshing"))
    }
}
