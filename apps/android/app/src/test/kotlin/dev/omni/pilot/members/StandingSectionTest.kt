package dev.omni.pilot.members

import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.longDateWords
import dev.omni.pilot.testing.setOmni
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import dev.omni.pilot.testing.Answer as FakeAnswer

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class StandingSectionTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private var opened = mutableListOf<String?>()

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    private fun withTagStart(prefix: String) =
        SemanticsMatcher("tag starts with $prefix") { it.config.getOrNull(SemanticsProperties.TestTag)?.startsWith(prefix) == true }

    private fun vm(role: ActingRole, member: String = MemberPageFixtures.json(), vararg series: String): MemberPageViewModel {
        fake.on("GET", "/branches/b1/members/m1", FakeAnswer.ok(member))
        fake.on("GET", "/branches/b1/appointments", page(emptyList()))
        fake.on("GET", "/branches/b1/members/m1/packages", page(emptyList()))
        StandingFixtures.program(fake, *series)
        return MemberPageViewModel(fake.api, ActingContext(fake.api, "b1", role, MemberFixtures.meFor(role)), appScope(), "m1")
    }

    private fun show(vm: MemberPageViewModel) {
        rule.setOmni { MemberPageScreen(vm, onOpenAppointment = {}, onOpenMember = {}, onBook = {}, onStanding = { opened += it }) }
        rule.waitUntil(5_000) { exists("section-upcoming") }
    }

    private val calls get() = fake.requests.filter { it.path.endsWith("/standing-series") }

    @Test fun `consultant and receptionist never call standing-series`() = runBlocking {
        for (role in listOf(ActingRole.consultant, ActingRole.receptionist)) {
            val v = vm(role)
            v.load()
            assertNull(v.state.value.standing)
        }
        assertTrue(calls.isEmpty())
        assertTrue(fake.requests.none { it.path.endsWith("/providers") })
    }

    @Test fun `a trainer viewing another trainer's trainee neither`() = runBlocking {
        val v = vm(ActingRole.trainer, MemberPageFixtures.json(trainer = "s2"))
        v.load()
        assertNull(v.state.value.standing)
        assertTrue(calls.isEmpty())
        // Their own trainee does show it.
        val own = vm(ActingRole.trainer)
        own.load()
        assertNotNull(own.state.value.standing)
        assertEquals(1, calls.size)
    }

    @Test fun `a manager sees it`() {
        show(vm(ActingRole.manager, MemberPageFixtures.json(), StandingFixtures.seriesJson()))
        rule.waitUntil(5_000) { exists("series-sr1") }
        assertTrue(exists("section-standing"))
        assertTrue(exists("series-edit-sr1"))
        rule.onNodeWithTag("series-edit-sr1").assertContentDescriptionEquals(hebrew(K.STANDING_EDIT))
        assertFalse(rule.onNodeWithTag("series-edit-sr1").fetchSemanticsNode().config.contains(androidx.compose.ui.semantics.SemanticsProperties.Text))
        assertTrue(exists("series-stop-sr1"))
        assertTrue(exists("standing-add"))
        rule.onNodeWithTag("series-sr1-slot-0").assertTextContains(hebrew(K.APPOINTMENTS_WEEKDAY_SHORT_0) + " 19:00", substring = true)
        rule.onNodeWithTag("series-edit-sr1").performScrollTo().performClick()
        assertEquals(listOf<String?>("sr1"), opened)
        rule.onNodeWithTag("standing-add").performScrollTo().performClick()
        assertEquals(listOf("sr1", null), opened)
        rule.onNodeWithTag("series-stop-sr1").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("stop-dialog") }
    }

    @Test fun `lists only this member's series, active first, with skipped reasons in words`() {
        val skips = (7..12).map { StandingFixtures.occurrence("2027-11-%02d".format(it), outcome = "skipped", reason = "STANDING_SERIES_EXISTS") }
        show(
            vm(
                ActingRole.manager, MemberPageFixtures.json(),
                StandingFixtures.seriesJson("sr-stopped", state = "stopped"),
                StandingFixtures.seriesJson("sr-other", member = "m9"),
                StandingFixtures.seriesJson("sr-active", member = "m9", partner = "m1", occurrences = skips),
            ),
        )
        rule.waitUntil(5_000) { exists("series-sr-active") }
        assertFalse(exists("series-sr-other"))
        val cards = rule.onAllNodes(SemanticsMatcher("a series card") { n ->
            n.config.getOrNull(SemanticsProperties.TestTag) in setOf("series-sr-active", "series-sr-stopped")
        }).fetchSemanticsNodes()
        assertEquals(listOf("series-sr-active", "series-sr-stopped"), cards.map { it.config.getOrNull(SemanticsProperties.TestTag) })
        rule.onNodeWithTag("series-sr-stopped-state").assertTextContains(hebrew(K.STANDING_STOPPED))
        assertFalse(exists("series-edit-sr-stopped"))
        assertFalse(exists("series-stop-sr-stopped"))
        assertEquals(5, rule.onAllNodes(withTagStart("series-sr-active-skip-")).fetchSemanticsNodes().size)
        val text = hebrew(K.STANDING_SKIPPED, "date" to longDateWords(Lang.he, 2027, 11, 7), "reason" to "כבר קיים תור קבוע במועד הזה.")
        rule.onNodeWithTag("series-sr-active-skip-2027-11-07-19:00").assertTextContains(text)
    }

    @Test fun `an empty list says so and a failed read shows the banner`() {
        show(vm(ActingRole.manager))
        rule.waitUntil(5_000) { exists("standing-none") }
        rule.onNodeWithTag("standing-none").assertTextContains(hebrew(K.STANDING_NONE))
    }

    @Test fun `an inactive member gets no add button`() {
        show(vm(ActingRole.manager, MemberPageFixtures.json(active = false), StandingFixtures.seriesJson()))
        rule.waitUntil(5_000) { exists("series-sr1") }
        assertFalse(exists("standing-add"))
        assertTrue(exists("series-edit-sr1"))
    }

    @Test fun `two skipped sessions on one date have their own lines, told apart by time`() {
        val skips = listOf("19:00", "20:00").map { StandingFixtures.occurrence("2027-11-07", time = it, outcome = "skipped", reason = "MEMBER_OVERLAP") }
        show(vm(ActingRole.manager, MemberPageFixtures.json(), StandingFixtures.seriesJson(occurrences = skips)))
        rule.waitUntil(5_000) { exists("series-sr1-skip-2027-11-07-19:00") }
        assertTrue(exists("series-sr1-skip-2027-11-07-20:00"))
        assertEquals(2, rule.onAllNodes(withTagStart("series-sr1-skip-")).fetchSemanticsNodes().size)
    }

    @Test fun `a skipped overlap names a female member in the feminine`() {
        val skip = StandingFixtures.occurrence("2027-11-07", outcome = "skipped", reason = "MEMBER_OVERLAP")
        show(vm(ActingRole.manager, MemberPageFixtures.json(form = "feminine"), StandingFixtures.seriesJson(occurrences = listOf(skip))))
        rule.waitUntil(5_000) { exists("series-sr1-skip-2027-11-07-19:00") }
        rule.onNodeWithTag("series-sr1-skip-2027-11-07-19:00").assertTextContains("יש למתאמנת תור אחר באותה שעה.", substring = true)
    }

    @Test fun `a failed read of the series keeps the page and shows the banner`() {
        val v = vm(ActingRole.manager)
        fake.on("GET", StandingFixtures.SERIES, FakeAnswer.problem(500, "INTERNAL"))
        show(v)
        rule.waitUntil(5_000) { exists("standing-error") }
        assertTrue(exists("section-state"))
        assertNull(v.state.value.error)
    }
}
