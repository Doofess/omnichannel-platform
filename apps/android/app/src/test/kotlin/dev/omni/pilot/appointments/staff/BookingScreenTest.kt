package dev.omni.pilot.appointments.staff

import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.appointments.member.MemberFixtures.start
import dev.omni.pilot.appointments.staff.StaffFixtures.providerJson
import dev.omni.pilot.appointments.staff.StaffFixtures.typeJson
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.setOmni
import java.time.LocalDate
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class BookingScreenTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    @Test fun `preset day, start and provider from the free-time tap are selected`() {
        fake.on("GET", "/branches/b1/providers", page(listOf(providerJson("s1", "trainer", "Noa"), providerJson("s2", "trainer", "Ron"))))
        fake.on("GET", "/branches/b1/appointment-types", page(listOf(typeJson("t1", "trainer_session"))))
        fake.on("GET", "/branches/b1/members", page(emptyList()))
        fake.on(
            "GET", "/branches/b1/availability",
            Answer.ok(
                MemberFixtures.availability(
                    listOf(start("2026-11-02T07:00:00.000Z"), start("2026-11-02T07:30:00.000Z"), start("2026-11-03T07:00:00.000Z")),
                ),
            ),
        )
        val vm = BookingViewModel(
            fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.me),
            // The free-time tap passes the start as an ISO instant, without milliseconds.
            BookArgs(LocalDate.of(2026, 11, 2), "2026-11-02T07:30:00Z", "s2"),
            today = { LocalDate.of(2026, 11, 1) }, debounceMs = 0,
        )
        rule.setOmni { BookingScreen(vm, onDone = {}) }
        rule.waitUntil(5_000) { exists("time-2026-11-02T07:30:00.000Z") }
        rule.onNodeWithTag("provider-s2").assertIsSelected()
        rule.onNodeWithTag("strip-day-2026-11-02").assertIsSelected()
        rule.onNodeWithTag("time-2026-11-02T07:30:00.000Z").assertIsSelected()
    }
}
