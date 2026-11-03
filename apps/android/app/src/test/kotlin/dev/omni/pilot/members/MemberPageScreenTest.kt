package dev.omni.pilot.members

import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.appointments.staff.StaffFixtures
import dev.omni.pilot.calendar.dateText
import dev.omni.pilot.calendar.longDate
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import java.time.LocalDate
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
class MemberPageScreenTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private val openedAppointments = mutableListOf<String>()
    private val openedMembers = mutableListOf<String>()
    private var booked = 0

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    private fun texts(n: SemanticsNodeInteraction) =
        n.fetchSemanticsNode().config[SemanticsProperties.Text].joinToString("") { it.text }

    private fun y(tag: String) = rule.onNodeWithTag(tag).fetchSemanticsNode().positionInRoot.y

    private fun program(role: ActingRole, member: String, upcoming: List<String>, me: dev.omni.pilot.api.model.Me = MemberFixtures.meFor(role)): MemberPageViewModel {
        fake.on("GET", "/branches/b1/members/m1", Answer.ok(member))
        fake.on("GET", "/branches/b1/appointments", page(upcoming))
        fake.on("GET", "/branches/b1/members/m1/packages", page(emptyList()))
        fake.on("GET", "/branches/b1/me/card", Answer.ok(StaffFixtures.cardOk))
        return MemberPageViewModel(fake.api, ActingContext(fake.api, "b1", role, me), appScope(), "m1")
    }

    private fun show(
        role: ActingRole = ActingRole.manager,
        member: String = MemberPageFixtures.json(),
        upcoming: List<String> = emptyList(),
        me: dev.omni.pilot.api.model.Me = MemberFixtures.meFor(role),
    ) {
        val vm = program(role, member, upcoming, me)
        rule.setOmni {
            MemberPageScreen(
                vm,
                onOpenAppointment = { openedAppointments += it },
                onOpenMember = { openedMembers += it },
                onBook = { booked++ },
            )
        }
        rule.waitUntil(5_000) { exists("section-upcoming") || exists("member-error") }
    }

    @Test fun `manager sees the sections in order`() {
        show(member = MemberPageFixtures.json(partner = "m2" to "Gili"))
        val order = listOf("section-state", "section-trainer", "section-partner", "section-upcoming", "member-book")
        for (tag in order) assertTrue("$tag exists", exists(tag))
        val ys = order.map { y(it) }
        assertEquals(ys.sorted(), ys)
        assertTrue(exists("member-page"))
    }

    @Test fun `trainer line and consultant line follow the gates`() {
        show(member = MemberPageFixtures.json(consultant = "c1"))
        rule.onNodeWithTag("member-trainer").assertTextContains(hebrew(K.MEMBER_TRAINER, "name" to "Noa"), substring = true)
        rule.onNodeWithTag("member-consultant").assertTextContains(hebrew(K.MEMBER_CONSULTANT, "name" to "Gal"), substring = true)
        assertTrue(exists("reassign-open"))
        assertTrue(exists("consultant-open"))
    }

    @Test fun `a trainer sees neither the consultant line nor the trainer buttons`() {
        show(role = ActingRole.trainer, member = MemberPageFixtures.json(consultant = "c1"))
        assertFalse(exists("member-consultant"))
        assertFalse(exists("reassign-open"))
        assertFalse(exists("consultant-open"))
        assertTrue(exists("member-book"))
    }

    @Test fun `inactive shows the inactive word and no book button`() {
        show(member = MemberPageFixtures.json(active = false))
        rule.onNodeWithTag("member-inactive").assertTextEquals(hebrew(K.APPOINTMENTS_MEMBER_INACTIVE))
        assertFalse(exists("member-book"))
    }

    @Test fun `the expiry reads as words`() {
        var expected = ""
        val vm = program(ActingRole.manager, MemberPageFixtures.json(expires = "2027-12-01"), emptyList())
        rule.setOmni {
            expected = hebrew(K.MEMBER_EXPIRES, "date" to longDate(LocalDate.of(2027, 12, 1)))
            MemberPageScreen(vm, onOpenAppointment = {}, onOpenMember = {}, onBook = {})
        }
        rule.waitUntil(5_000) { exists("member-expires") }
        val shown = texts(rule.onNodeWithTag("member-expires"))
        assertEquals(expected, shown)
        assertFalse(shown.contains("2027-12-01"))
        assertTrue(shown.contains("\u20662027\u2069"))
    }

    @Test fun `upcoming rows name the provider and open the appointment`() {
        show(upcoming = listOf(MemberFixtures.appointment("a1")))
        rule.onNodeWithTag("appt-row-a1").performScrollTo()
        val row = texts(rule.onNodeWithTag("appt-row-a1"))
        assertTrue(row, row.contains("Noa"))
        assertFalse(row, row.contains("Dana"))
        rule.onNodeWithTag("appt-row-a1").performClick()
        assertEquals(listOf("a1"), openedAppointments)
    }

    @Test fun `no upcoming says so`() {
        show()
        rule.onNodeWithTag("upcoming-empty").performScrollTo().assertTextEquals(hebrew(K.APPOINTMENTS_EMPTY_UPCOMING))
    }

    @Test fun `book opens the booking for the member`() {
        show()
        rule.onNodeWithTag("member-book").performScrollTo().performClick()
        assertEquals(1, booked)
    }

    @Test fun `a trainer gets no book button on another trainer's trainee`() {
        show(role = ActingRole.trainer, member = MemberPageFixtures.json(trainer = "s2"))
        assertTrue(exists("section-trainer"))
        assertFalse(exists("member-book"))
    }

    @Test fun `the partner row opens the partner's page`() {
        show(member = MemberPageFixtures.json(partner = "m2" to "Gili"))
        rule.onNodeWithTag("member-partner").performScrollTo()
        rule.onNodeWithTag("member-partner").assertTextContains(hebrew(K.MEMBER_PARTNER, "name" to "Gili"), substring = true)
        assertFalse(exists("partner-link"))
        assertTrue(exists("partner-unlink"))
        rule.onNodeWithTag("member-partner").performClick()
        assertEquals(listOf("m2"), openedMembers)
    }

    @Test fun `no partner and a trainer offers the link`() {
        show(role = ActingRole.consultant)
        rule.onNodeWithTag("member-no-partner").assertTextContains(hebrew(K.MEMBER_NO_PARTNER), substring = true)
        assertTrue(exists("partner-link"))
        assertFalse(exists("partner-unlink"))
    }

    @Test fun `no partner and no trainer says a trainer is needed first`() {
        show(role = ActingRole.consultant, member = MemberPageFixtures.json(trainer = null))
        rule.onNodeWithTag("partner-need-trainer").assertTextContains(hebrew(K.PARTNER_NEED_TRAINER), substring = true)
        assertFalse(exists("partner-link"))
    }

    @Test fun `a failed read shows only the error banner`() {
        fake.on("GET", "/branches/b1/members/m1", Answer.problem(500, "INTERNAL"))
        val vm = MemberPageViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meFor(ActingRole.manager)), appScope(), "m1")
        rule.setOmni { MemberPageScreen(vm, onOpenAppointment = {}, onOpenMember = {}, onBook = {}) }
        rule.waitUntil(5_000) { exists("member-error") }
        assertFalse(exists("section-state"))
        assertFalse(exists("member-book"))
    }

    @Test fun `a giver sees the give button, an asker the ask button, whoever is inactive or has no trainer`() {
        show(member = MemberPageFixtures.json(active = false, trainer = null), me = MemberFixtures.meAllowing(ActingRole.manager, "credits.grant_free_workout", "credits.request_free_workout"))
        assertTrue(exists("member-free-give"))
        assertFalse("a giver does not ask", exists("member-free-ask"))
        rule.onNodeWithTag("member-free-give").assertTextEquals(hebrew(K.FREE_GIVE))
    }

    @Test fun `an asker sees only the ask button`() {
        show(role = ActingRole.trainer, me = MemberFixtures.meAllowing(ActingRole.trainer, "credits.request_free_workout"))
        assertTrue(exists("member-free-ask"))
        assertFalse(exists("member-free-give"))
        rule.onNodeWithTag("member-free-ask").assertTextEquals(hebrew(K.FREE_ASK))
    }

    @Test fun `no free workout button without either permission`() {
        show(role = ActingRole.trainer, me = MemberFixtures.meAllowing(ActingRole.trainer))
        assertFalse(exists("member-free-give") || exists("member-free-ask"))
    }

    @Test fun `the give button opens the window`() {
        show(me = MemberFixtures.meAllowing(ActingRole.manager, "credits.grant_free_workout"))
        rule.onNodeWithTag("member-free-give").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("free-dialog") }
        assertFalse("no couples choice without a partner", exists("free-kind"))
    }
}
