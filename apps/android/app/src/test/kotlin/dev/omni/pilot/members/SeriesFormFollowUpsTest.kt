package dev.omni.pilot.members

import androidx.compose.ui.test.assertIsNotEnabled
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
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Form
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

/** Plan 28 follow-ups on the series form (issue 42): the load error, the missing profile and the unlisted series. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class SeriesFormFollowUpsTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private var done = 0

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    private fun show(member: String = MemberPageFixtures.json(), seriesId: String? = null, vararg series: String): SeriesFormViewModel {
        fake.on("GET", "/branches/b1/members/m1", FakeAnswer.ok(member))
        StandingFixtures.program(fake, *series)
        val vm = SeriesFormViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.trainer, MemberFixtures.me), appScope(), "m1", seriesId)
        rule.setOmni { SeriesFormScreen(vm, onDone = { done++ }) }
        return vm
    }

    @Test fun `a failed first load shows the error with retry, and retry loads the form`() {
        fake.on("GET", "/branches/b1/members/m1", FakeAnswer.problem(500, "INTERNAL"), FakeAnswer.ok(MemberPageFixtures.json()))
        StandingFixtures.program(fake)
        val vm = SeriesFormViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.trainer, MemberFixtures.me), appScope(), "m1", null)
        rule.setOmni { SeriesFormScreen(vm, onDone = {}) }
        rule.waitUntil(5_000) { exists("series-load-error") }
        assertFalse(exists("slot-0"))
        rule.onNodeWithTag("series-retry").performClick()
        rule.waitUntil(5_000) { exists("slot-0") }
        assertFalse(exists("series-load-error"))
    }

    @Test fun `a failed reload keeps the typed form and shows the error with retry`() {
        val vm = show()
        rule.waitUntil(5_000) { exists("slot-0") }
        rule.onNodeWithTag("slot-0-day-1").performScrollTo().performClick()
        fake.on("GET", "/branches/b1/members/m1", FakeAnswer.problem(500, "INTERNAL"), FakeAnswer.ok(MemberPageFixtures.json()))
        rule.runOnUiThread { kotlinx.coroutines.runBlocking { vm.load() } }
        rule.waitUntil(5_000) { exists("series-load-error") }
        assertTrue("the form stays", exists("slot-0") && exists("series-save"))
        assertEquals(1, vm.state.value.rows[0].weekday)
        rule.onNodeWithTag("series-retry").performScrollTo().performClick()
        rule.waitUntil(5_000) { !exists("series-load-error") }
        assertEquals(1, vm.state.value.rows[0].weekday)
    }

    @Test fun `no enabled trainer profile disables save and says why`() {
        fake.on("GET", "/branches/b1/members/m1", FakeAnswer.ok(MemberPageFixtures.json(form = "feminine")))
        StandingFixtures.program(fake)
        fake.on("GET", StandingFixtures.PROVIDERS, page(listOf("""{"id":"s1","display_name":"Noa","provider_profiles":[]}""")))
        val vm = SeriesFormViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.trainer, MemberFixtures.me), appScope(), "m1", null)
        rule.setOmni { SeriesFormScreen(vm, onDone = {}) }
        rule.waitUntil(5_000) { exists("slot-0") }
        rule.onNodeWithTag("series-save").assertIsNotEnabled()
        val expected = Strings.tAbout(Form.feminine, K.STANDING_NO_PROFILE, StringContext(Lang.he, Form.slash))
        rule.onNodeWithTag("series-no-profile").assertTextEquals(expected)
        assertTrue(expected.contains("המתאמנת"))
    }

    @Test fun `a profile present shows no missing-profile line`() {
        show()
        rule.waitUntil(5_000) { exists("slot-0") }
        assertFalse(exists("series-no-profile"))
    }

    @Test fun `editing a series of a member whose trainer has no profile shows the no-profile line, not gone`() {
        fake.on("GET", "/branches/b1/members/m1", FakeAnswer.ok(MemberPageFixtures.json()))
        StandingFixtures.program(fake)
        fake.on("GET", StandingFixtures.PROVIDERS, page(listOf("""{"id":"s1","display_name":"Noa","provider_profiles":[]}""")))
        val vm = SeriesFormViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.trainer, MemberFixtures.me), appScope(), "m1", "sr1")
        rule.setOmni { SeriesFormScreen(vm, onDone = { done++ }) }
        rule.waitUntil(5_000) { exists("series-no-profile") }
        assertFalse(exists("series-gone"))
        assertFalse(exists("series-save"))
        assertFalse("no pinned bar without a form", exists("screen-pinned"))
        rule.onNodeWithTag("series-gone-back").assertDoesNotExist()
    }

    @Test fun `editing a series that is no longer listed says so and offers back, not a create form`() {
        show(seriesId = "sr9", series = arrayOf(StandingFixtures.seriesJson(id = "sr1")))
        rule.waitUntil(5_000) { exists("series-gone") }
        rule.onNodeWithTag("series-gone").assertTextEquals(hebrew(K.STANDING_GONE))
        assertFalse(exists("slot-0"))
        assertFalse(exists("series-save"))
        assertFalse("no pinned bar without a form", exists("screen-pinned"))
        rule.onNodeWithTag("series-gone-back").assertDoesNotExist()
    }
}
