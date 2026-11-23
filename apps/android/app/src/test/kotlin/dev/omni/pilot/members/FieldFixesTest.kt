package dev.omni.pilot.members

import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertContentDescriptionContains
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.appointments.staff.StaffFixtures
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import dev.omni.pilot.testing.Answer as FakeAnswer

/** Constraint 18 (the first field in error comes into view), the time field's name and the chip's silent mark. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h360dp")
class FieldFixesTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private val packagesPath = "/branches/b1/members/m1/packages"
    private val today = LocalDate.of(2026, 10, 30)

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    private fun text(n: SemanticsNodeInteraction) =
        n.fetchSemanticsNode().config.getOrNull(SemanticsProperties.Text)?.joinToString("") { it.text }

    private fun showPage(member: String, packages: List<String> = emptyList()): MemberPageViewModel {
        fake.on("GET", "/branches/b1/members/m1", FakeAnswer.ok(member))
        fake.on("GET", "/branches/b1/appointments", page(emptyList()))
        fake.on("GET", packagesPath, page(packages))
        fake.on("GET", "/branches/b1/me/card", FakeAnswer.ok(StaffFixtures.cardOk))
        fake.on("GET", "/branches/b1/providers", page(listOf(StaffFixtures.providerJson("s2", "trainer", "Ron"))))
        val vm = MemberPageViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meFor(ActingRole.manager)), appScope(), "m1", today = { today })
        rule.setOmni { MemberPageScreen(vm, onOpenAppointment = {}, onOpenMember = {}, onBook = {}) }
        rule.waitUntil(5_000) { exists("section-upcoming") || exists("member-error") }
        return vm
    }

    @Test fun `add package with no trainer brings the trainer line into view`() {
        fake.on("GET", "/branches/b1/price-list", FakeAnswer.ok("""{"prices":[{"price_id":"p1","kind":"personal","size":6,"level":1,"price_minor":60000,"version":1}]}"""))
        showPage(MemberPageFixtures.json(trainer = null))
        rule.onNodeWithTag("package-add-personal").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("package-dialog") }
        rule.waitUntil(5_000) { exists("package-price-p1") }
        rule.onNodeWithTag("package-price-p1").performScrollTo().performClick()
        rule.onNodeWithTag("package-confirm").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("package-trainer-error") }
        rule.waitForIdle()
        rule.onNodeWithTag("package-trainer-error").assertIsDisplayed()
    }

    @Test fun `a refused add brings the error banner into view`() {
        fake.on("GET", "/branches/b1/price-list", FakeAnswer.ok("""{"prices":[{"price_id":"p1","kind":"personal","size":6,"level":1,"price_minor":60000,"version":1}]}"""))
        showPage(MemberPageFixtures.json())
        fake.on("POST", packagesPath, FakeAnswer.problem(409, "PROVIDER_UNAVAILABLE"))
        rule.onNodeWithTag("package-add-personal").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("package-dialog") }
        rule.waitUntil(5_000) { exists("package-price-p1") }
        rule.onNodeWithTag("package-price-p1").performScrollTo().performClick()
        rule.onNodeWithTag("package-confirm").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("package-error") }
        rule.waitForIdle()
        rule.onNodeWithTag("package-error").assertIsDisplayed()
    }

    @Config(sdk = [35], qualifiers = "w400dp-h200dp")
    @Test fun `extend with a date that is no longer after the expiry brings the date line into view`() {
        val vm = showPage(MemberPageFixtures.json(), listOf(MemberPageFixtures.packageJson("p1", expires = "2026-12-15")))
        rule.onNodeWithTag("package-extend-p1").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("extend-dialog") }
        // Someone else extends the package further while the window is open: the picked date is now too early.
        fake.on("GET", packagesPath, page(listOf(MemberPageFixtures.packageJson("p1", expires = "2027-06-01"))))
        MemberChanges.changed("m1")
        rule.waitUntil(5_000) { vm.state.value.packages?.firstOrNull()?.expires_on == "2027-06-01" }
        rule.onNodeWithTag("extend-reason").performTextInput("Because")
        rule.onNodeWithTag("extend-confirm").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("extend-date-error") }
        rule.waitForIdle()
        rule.onNodeWithTag("extend-date-error").assertIsDisplayed()
    }

    private fun seriesForm(): SeriesFormViewModel {
        fake.on("GET", "/branches/b1/members/m1", FakeAnswer.ok(MemberPageFixtures.json()))
        StandingFixtures.program(fake)
        val vm = SeriesFormViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.trainer, MemberFixtures.me), appScope(), "m1", null)
        rule.setOmni { SeriesFormScreen(vm, onDone = {}) }
        rule.waitUntil(5_000) { exists("slot-0") }
        return vm
    }

    @Config(sdk = [35], qualifiers = "w400dp-h120dp")
    @Test fun `an incomplete row brings the rows line into view`() {
        seriesForm()
        rule.onNodeWithTag("slot-0-day-1").performScrollTo().performClick()
        rule.onNodeWithTag("series-save").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("series-rows-error") }
        rule.waitForIdle()
        rule.onNodeWithTag("series-rows-error").assertIsDisplayed()
    }

    @Test fun `the time field has an accessible name`() {
        seriesForm()
        rule.onNodeWithTag("slot-0-time").performScrollTo().assertContentDescriptionContains(hebrew(K.STANDING_START_TIME), substring = true)
    }

    @Test fun `a chosen chip reads as selected without a spoken check mark in its text`() {
        showPage(MemberPageFixtures.json(trainer = null))
        rule.onNodeWithTag("package-add-personal").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("package-trainer-s2") }
        rule.onNodeWithTag("package-trainer-s2").performClick()
        rule.onNodeWithTag("package-trainer-s2").assertIsSelected()
        assertEquals("Ron", text(rule.onNodeWithTag("package-trainer-s2")))
        assertFalse(text(rule.onNodeWithTag("package-trainer-s2"))!!.contains("✓"))
    }
}
