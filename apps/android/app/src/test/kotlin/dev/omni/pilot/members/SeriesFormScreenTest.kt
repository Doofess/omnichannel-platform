package dev.omni.pilot.members

import dev.omni.pilot.testing.assertNotStarred
import dev.omni.pilot.testing.assertStarred
import androidx.compose.ui.test.assertContentDescriptionContains
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import dev.omni.pilot.testing.assertPinnedShown
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.staff.StaffFixtures
import dev.omni.pilot.strings.Form
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.strings.StringContext
import dev.omni.pilot.strings.Strings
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
class SeriesFormScreenTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private var done = 0

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    private fun show(role: ActingRole = ActingRole.trainer, member: String = MemberPageFixtures.json(), seriesId: String? = null, vararg series: String, me: dev.omni.pilot.api.model.Me = MemberFixtures.me): SeriesFormViewModel {
        fake.on("GET", "/branches/b1/members/m1", FakeAnswer.ok(member))
        StandingFixtures.program(fake, *series)
        val vm = SeriesFormViewModel(fake.api, ActingContext(fake.api, "b1", role, me), appScope(), "m1", seriesId)
        rule.setOmni { SeriesFormScreen(vm, onDone = { done++ }) }
        rule.waitUntil(5_000) { exists("slot-0") || exists("series-noaccess") }
        return vm
    }

    @Test fun `the time field opens a centred list of half-hour times and picks one`() {
        val vm = show()
        rule.onNodeWithTag("slot-0-time").assertTextContains("—")
        rule.onNodeWithTag("slot-0-time").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("time-dialog") }
        assertEquals(34, Standing.GRID.size)
        for (t in Standing.GRID) assertTrue("missing $t", exists("time-$t"))
        rule.onNodeWithTag("time-06:00").assertHeightIsAtLeast(48.dp)
        rule.onNodeWithTag("time-19:00").performScrollTo().performClick()
        rule.waitUntil(5_000) { !exists("time-dialog") }
        rule.onNodeWithTag("slot-0-time").assertTextContains("19:00")
        assertEquals("19:00", vm.state.value.rows[0].time)
    }

    @Test fun `a length stepper at its end is shown and marked disabled`() {
        val vm = show()
        rule.onNodeWithTag("slot-0-minus").performScrollTo().assertIsEnabled()
        rule.runOnUiThread { vm.stepMinutes(0, -Standing.MAX_MINUTES) }
        rule.onNodeWithTag("slot-0-minus").performScrollTo().assertIsNotEnabled()
        rule.onNodeWithTag("slot-0-plus").assertIsEnabled()
        rule.runOnUiThread { vm.stepMinutes(0, 2 * Standing.MAX_MINUTES) }
        rule.onNodeWithTag("slot-0-plus").performScrollTo().assertIsNotEnabled()
    }

    @Test fun `no access reads in the member's form`() {
        show(ActingRole.consultant, MemberPageFixtures.json(form = "feminine"))
        val expected = Strings.tAbout(Form.feminine, K.STANDING_NO_ACCESS, StringContext(Lang.he, Form.slash))
        rule.onNodeWithTag("series-noaccess").assertTextContains(expected)
        assertTrue(expected.contains("המתאמנת"))
        assertFalse(exists("slot-0"))
        assertFalse(exists("series-save"))
        assertFalse("no pinned bar without a form", exists("screen-pinned"))
    }

    @Test fun `an edit shows the fixed type and the booked choice and ends with the summary`() {
        val written = StandingFixtures.written(
            occurrences = listOf(StandingFixtures.occurrence("2026-11-08", outcome = "booked", appointment = "a1")),
        )
        fake.on("PUT", "${StandingFixtures.SERIES}/sr1", written)
        show(ActingRole.trainer, MemberPageFixtures.json(), "sr1", StandingFixtures.seriesJson())
        assertTrue(exists("series-type-fixed"))
        assertFalse(exists("series-type-t1"))
        rule.onNodeWithTag("slot-0-time").assertTextContains("19:00")
        rule.onNodeWithTag("series-booked-keep").performScrollTo()
        assertTrue(exists("series-booked-cancel"))
        rule.onNodeWithTag("series-save").performClick()
        rule.waitUntil(5_000) { exists("series-summary") }
        assertFalse("no pinned bar without a form", exists("screen-pinned"))
        rule.onNodeWithTag("series-summary-line-0").assertTextContains(hebrew(K.STANDING_SUMMARY_BOOKED_ONE), substring = true)
        rule.onNodeWithTag("series-done").performScrollTo().performClick()
        assertEquals(1, done)
    }

    @Test fun `an incomplete row shows the line under the slots`() {
        show()
        rule.onNodeWithTag("series-save").performClick()
        rule.waitUntil(5_000) { exists("series-rows-error") }
        rule.onNodeWithTag("series-rows-error").assertTextContains(hebrew(K.STANDING_ROWS_INCOMPLETE))
        assertTrue(fake.requestsTo("POST", StandingFixtures.SERIES).isEmpty())
    }

    @Test fun `save is disabled when the member's trainer has no trainer profile`() {
        fake.on("GET", "/branches/b1/members/m1", FakeAnswer.ok(MemberPageFixtures.json()))
        StandingFixtures.program(fake)
        fake.on("GET", StandingFixtures.PROVIDERS, MemberFixtures.page(listOf(StaffFixtures.providerJson("s1", "consultant"))))
        val vm = SeriesFormViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.trainer, MemberFixtures.me), appScope(), "m1", null)
        rule.setOmni { SeriesFormScreen(vm, onDone = {}) }
        rule.waitUntil(5_000) { exists("slot-0") }
        rule.onNodeWithTag("slot-0-day-1").performScrollTo().performClick()
        rule.onNodeWithTag("series-save").assertIsNotEnabled().performClick()
        assertTrue(fake.requests.none { it.method == "POST" })
        assertFalse(vm.state.value.hasProfile)
    }

    @Test fun `the time list opens at the current time and marks it`() {
        show(ActingRole.trainer, MemberPageFixtures.json(), "sr1", StandingFixtures.seriesJson(slots = listOf(StandingFixtures.slot(time = "21:00"))))
        rule.onNodeWithTag("slot-0-time").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("time-dialog") }
        rule.onNodeWithTag("time-21:00").assertIsDisplayed().assertIsSelected()
        rule.onNodeWithTag("time-06:00").assertIsNotDisplayed()
        rule.onNodeWithTag("time-20:30").assertIsNotSelected()
    }

    @Test fun `blocked chip is disabled with reason`() {
        show(member = MemberPageFixtures.json(partner = "m2" to "Lior", couples = 0))
        rule.onNodeWithTag("series-type-t2").assertIsNotEnabled()
        rule.onNodeWithTag("series-type-t1").assertIsEnabled()
        rule.onNodeWithTag("series-type-reason-t2").assertTextContains("אימונים זוגיים שנותרו: 0")
    }

    @Test fun `partner blocked chip shows the partner reason`() {
        show(member = MemberPageFixtures.json(partner = "m2" to "Lior", couples = 3, partnerCouples = 0))
        rule.onNodeWithTag("series-type-t2").assertIsNotEnabled()
        rule.onNodeWithTag("series-type-reason-t2").assertTextContains("לבן/בת הזוג לא נשארו אימונים זוגיים.")
    }

    @Test fun `each slot's day and time are starred, and the reason only for a manager`() {
        show(ActingRole.trainer, me = MemberFixtures.meAllowing(ActingRole.trainer, "availability.manage_any"))
        rule.onNodeWithTag("slot-0-title", useUnmergedTree = true).assertStarred()
        rule.onNodeWithTag("slot-0-time", useUnmergedTree = true).assertContentDescriptionContains(hebrew(K.COMMON_REQUIRED_FIELD), substring = true)
        rule.onNodeWithTag("series-reason", useUnmergedTree = true).assertStarred()
    }

    @Test fun `a trainer's new series has no star on the reason`() {
        show(ActingRole.trainer)
        rule.onNodeWithTag("slot-0-title", useUnmergedTree = true).assertStarred()
        rule.onNodeWithTag("series-reason", useUnmergedTree = true).assertNotStarred()
    }

    @Test fun `a trainer's edit stars the reason once it cancels the booked sessions without the no-charge permission`() {
        show(ActingRole.trainer, MemberPageFixtures.json(), "sr1", StandingFixtures.seriesJson())
        rule.onNodeWithTag("series-reason", useUnmergedTree = true).assertNotStarred()
        rule.onNodeWithTag("series-booked-cancel").performScrollTo().performClick()
        rule.waitForIdle()
        rule.onNodeWithTag("series-reason", useUnmergedTree = true).assertStarred()
    }

    @Config(sdk = [35], qualifiers = "w360dp-h640dp")
    @Test fun `Save on the standing sessions form is pinned and shown without scrolling`() {
        show()
        rule.assertPinnedShown("series-save")
    }
}
