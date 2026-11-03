package dev.omni.pilot.members

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.click
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.activity.ComponentActivity
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.AppointmentChanges
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.appointments.staff.StaffFixtures
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import dev.omni.pilot.testing.setOmni
import dev.omni.pilot.ui.Feedback
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import dev.omni.pilot.testing.Answer as FakeAnswer

/**
 * A write belongs to the app, not to the window or the screen that sent it: it is announced once the server answers even
 * if the window is gone, and a window cannot be dismissed (and so reopened with a fresh key) while its write is out.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class WindowSubmitTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val fake = FakeApi()
    private val packagesPath = "/branches/b1/members/m1/packages"
    private val assignPath = "/branches/b1/members/m1/trainer-assignments"

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    private fun showPage(role: ActingRole, member: String): MemberPageViewModel {
        Feedback.clear()
        fake.on("GET", "/branches/b1/members/m1", FakeAnswer.ok(member))
        fake.on("GET", "/branches/b1/appointments", page(emptyList()))
        fake.on("GET", packagesPath, page(emptyList()))
        fake.on("GET", "/branches/b1/me/card", FakeAnswer.ok(StaffFixtures.cardOk))
        val vm = MemberPageViewModel(fake.api, ActingContext(fake.api, "b1", role, MemberFixtures.meFor(role)), appScope(), "m1")
        rule.setOmni { MemberPageScreen(vm, onOpenAppointment = {}, onOpenMember = {}, onBook = {}) }
        rule.waitUntil(5_000) { exists("section-upcoming") || exists("member-error") }
        return vm
    }

    /** A tap on the dimmed backdrop, outside the panel. */
    private fun tapScrim(dialog: String) {
        rule.onNodeWithTag("$dialog-scrim").performTouchInput { click(Offset(2f, 2f)) }
    }

    @Test fun `a counselling package added while the window is tapped away is still announced, and the window closes from the answer`() {
        showPage(ActingRole.receptionist, MemberPageFixtures.json(credit = null, counselling = 3))
        fake.on(
            "POST", packagesPath,
            FakeAnswer.ok("""{"package":${MemberPageFixtures.packageJson(kind = "counselling")},"member":${MemberPageFixtures.json(credit = null, counselling = 5)}}"""),
        )
        val hold = fake.hold("POST", packagesPath)
        rule.onNodeWithTag("package-add-counselling").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("package-dialog") }
        rule.onNodeWithTag("package-count").performTextInput("2")
        val before = MemberChanges.version.value
        rule.onNodeWithTag("package-confirm").performScrollTo().performClick()
        rule.waitUntil(5_000) { hold.isReached }

        tapScrim("package-dialog")
        rule.waitForIdle()
        assertTrue("the backdrop is ignored while the write is out", exists("package-dialog"))
        rule.onNodeWithTag("package-dialog-close").performClick()
        rule.waitForIdle()
        assertTrue("the close cross is ignored while the write is out", exists("package-dialog"))

        hold.release()
        rule.waitUntil(5_000) { MemberChanges.version.value > before }
        rule.waitUntil(5_000) { !exists("package-dialog") }
        assertEquals(1, fake.requestsTo("POST", packagesPath).size)
    }

    @Test fun `a window ignores the backdrop and the close cross while its write is out`() {
        showPage(ActingRole.manager, MemberPageFixtures.json())
        fake.on("GET", "/branches/b1/providers", page(listOf(StaffFixtures.providerJson("s2", "trainer", "Ron"))))
        fake.on(
            "POST", assignPath,
            FakeAnswer.ok(
                """{"assignment":{"id":"a1","member_id":"m1","trainer_staff_id":"s2","trainer_display_name":"Ron","valid_from":"2026-10-30","valid_until":null,"reason":"x"},"member":${MemberPageFixtures.json(trainer = "s2")}}""",
            ),
        )
        val hold = fake.hold("POST", assignPath)
        rule.onNodeWithTag("reassign-open").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("reassign-dialog") }
        rule.onNodeWithTag("trainer-s2").performClick()
        rule.onNodeWithTag("reassign-reason").performTextInput("Moved")
        val before = MemberChanges.version.value
        rule.onNodeWithTag("reassign-confirm").performScrollTo().performClick()
        rule.waitUntil(5_000) { hold.isReached }

        tapScrim("reassign-dialog")
        rule.waitForIdle()
        assertTrue("the backdrop is ignored while the write is out", exists("reassign-dialog"))
        rule.onNodeWithTag("reassign-dialog-close").performClick()
        rule.waitForIdle()
        assertTrue("the close cross is ignored while the write is out", exists("reassign-dialog"))

        hold.release()
        rule.waitUntil(5_000) { MemberChanges.version.value > before }
        rule.waitUntil(5_000) { !exists("reassign-dialog") }
    }

    private fun seriesForm(): Pair<SeriesFormViewModel, () -> Unit> {
        fake.on("GET", "/branches/b1/members/m1", FakeAnswer.ok(MemberPageFixtures.json()))
        StandingFixtures.program(fake)
        fake.on("POST", StandingFixtures.SERIES, StandingFixtures.written())
        val vm = SeriesFormViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.trainer, MemberFixtures.me), appScope(), "m1", null)
        var shown by mutableStateOf(true)
        rule.setOmni { if (shown) SeriesFormScreen(vm, onDone = {}) }
        rule.waitUntil(5_000) { exists("slot-0") }
        rule.onNodeWithTag("slot-0-day-1").performScrollTo().performClick()
        rule.onNodeWithTag("slot-0-time").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("time-dialog") }
        rule.onNodeWithTag("time-19:00").performScrollTo().performClick()
        rule.waitUntil(5_000) { !exists("time-dialog") }
        return vm to { shown = false }
    }

    @Test fun `a series saved after the screen is left is still announced`() {
        val (_, leave) = seriesForm()
        val hold = fake.hold("POST", StandingFixtures.SERIES)
        val members = MemberChanges.version.value
        val appointments = AppointmentChanges.version.value
        rule.onNodeWithTag("series-save").performScrollTo().performClick()
        rule.waitUntil(5_000) { hold.isReached }

        leave()
        rule.waitForIdle()
        assertFalse(exists("series-form"))

        hold.release()
        rule.waitUntil(5_000) { MemberChanges.version.value > members && AppointmentChanges.version.value > appointments }
        assertEquals(1, fake.requestsTo("POST", StandingFixtures.SERIES).size)
    }

    @Test fun `system back is blocked on the series form while a save is out`() {
        seriesForm()
        val hold = fake.hold("POST", StandingFixtures.SERIES)
        rule.onNodeWithTag("series-save").performScrollTo().performClick()
        rule.waitUntil(5_000) { hold.isReached }

        rule.waitForIdle()
        var finishing = false
        rule.activityRule.scenario.onActivity {
            it.onBackPressedDispatcher.onBackPressed()
            finishing = it.isFinishing
        }
        assertFalse("back is swallowed while the save is out", finishing)
        hold.release()
        rule.waitUntil(5_000) { exists("series-summary") }
    }
}
