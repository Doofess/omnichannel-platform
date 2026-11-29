package dev.omni.pilot.members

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
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import dev.omni.pilot.testing.assertNotStarred
import dev.omni.pilot.testing.assertStarred
import dev.omni.pilot.testing.setOmni
import dev.omni.pilot.ui.Feedback
import java.time.LocalDate
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import dev.omni.pilot.testing.Answer as FakeAnswer

/** D503: the red star in the member page's windows (client number, activity, expiry, extend, names, assign, consultant, free workout, package). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class MemberWindowStarsTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private val packagesPath = "/branches/b1/members/m1/packages"

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    private fun star(tag: String) = rule.onNodeWithTag(tag, useUnmergedTree = true)

    private fun showPage(role: ActingRole, member: String = MemberPageFixtures.json(), packages: List<String> = emptyList(), me: dev.omni.pilot.api.model.Me = MemberFixtures.meFor(role)) {
        Feedback.clear()
        fake.on("GET", "/branches/b1/members/m1", FakeAnswer.ok(member))
        fake.on("GET", "/branches/b1/appointments", page(emptyList()))
        fake.on("GET", packagesPath, page(packages))
        fake.on("GET", "/branches/b1/me/card", FakeAnswer.ok(StaffFixtures.cardOk))
        fake.on("GET", "/branches/b1/providers", page(listOf(StaffFixtures.providerJson("s2", "trainer", "Ron"))))
        val vm = MemberPageViewModel(
            fake.api, ActingContext(fake.api, "b1", role, me), appScope(), "m1", today = { LocalDate.of(2026, 10, 30) },
        )
        rule.setOmni { MemberPageScreen(vm, onOpenAppointment = {}, onOpenMember = {}, onBook = {}) }
        rule.waitUntil(5_000) { exists("section-upcoming") || exists("member-error") }
    }

    private fun open(button: String, dialog: String) {
        rule.onNodeWithTag(button).performScrollTo().performClick()
        rule.waitUntil(5_000) { exists(dialog) }
    }

    @Test fun `the client number window stars the number and the reason`() {
        showPage(ActingRole.manager)
        open("membership-client-number", "client-number-dialog")
        star("client-number-input").assertStarred()
        star("client-number-reason").assertStarred()
    }

    @Test fun `the activity window stars the reason`() {
        showPage(ActingRole.manager)
        open("membership-deactivate", "activity-dialog")
        star("activity-reason").assertStarred()
    }

    @Test fun `the expiry window stars the reason and not the prefilled date`() {
        showPage(ActingRole.manager)
        open("membership-expiry", "expiry-dialog")
        star("expiry-reason").assertStarred()
        star("expiry-date").assertNotStarred()
    }

    @Test fun `the extend window stars the reason and not the prefilled date`() {
        showPage(ActingRole.manager, packages = listOf(MemberPageFixtures.packageJson("p1", expires = "2026-12-15")))
        open("package-extend-p1", "extend-dialog")
        star("extend-reason").assertStarred()
        star("extend-date").assertNotStarred()
    }

    @Test fun `the names window stars one of the two names and not the birth date`() {
        // The fixture's own member id is m1, so the actor is given another one.
        val other = MemberFixtures.meFor(ActingRole.manager).let { me -> me.copy(branches = me.branches.map { it.copy(member_id = "the-actor") }) }
        showPage(ActingRole.manager, me = other)
        open("member-edit-names", "edit-names-dialog")
        for (part in listOf("first-he", "last-he", "first-en", "last-en")) star("edit-names-$part").assertStarred()
        star("edit-details-birth-date").assertNotStarred()
    }

    @Test fun `the trainer window stars the person chosen and the reason`() {
        showPage(ActingRole.manager)
        open("reassign-open", "reassign-dialog")
        star("reassign-reason").assertStarred()
        star("reassign-choose").assertStarred()
    }

    @Test fun `the free workout window stars the reason and not the prefilled expiry`() {
        showPage(ActingRole.manager)
        open("member-free-give", "free-dialog")
        star("free-reason").assertStarred()
        star("free-no-expiry").assertNotStarred()
    }

    @Test fun `add package stars the price-list entry, and the first trainer only when the member has none`() {
        fake.on("GET", "/branches/b1/price-list", FakeAnswer.ok("""{"prices":[{"price_id":"p1","kind":"personal","size":6,"level":1,"price_minor":60000,"version":1}]}"""))
        showPage(ActingRole.manager, MemberPageFixtures.json(trainer = null))
        open("package-add-personal", "package-dialog")
        rule.waitUntil(5_000) { exists("package-first-trainer") }
        star("package-first-trainer").assertStarred()
        star("package-price-label").assertStarred()
    }

    @Test fun `add package does not star the first trainer line when the member has a trainer`() {
        fake.on("GET", "/branches/b1/price-list", FakeAnswer.ok("""{"prices":[{"price_id":"p1","kind":"personal","size":6,"level":1,"price_minor":60000,"version":1}]}"""))
        showPage(ActingRole.manager, MemberPageFixtures.json())
        open("package-add-personal", "package-dialog")
        rule.waitUntil(5_000) { exists("package-price-p1") }
        check(!exists("package-first-trainer"))
        star("package-price-label").assertStarred()
    }

    @Test fun `add counselling stars the count and not the optional price`() {
        showPage(ActingRole.receptionist, MemberPageFixtures.json(credit = null, counselling = 3))
        open("package-add-counselling", "package-dialog")
        star("package-count").assertStarred()
        star("package-price").assertNotStarred()
    }
}
