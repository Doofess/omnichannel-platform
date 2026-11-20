package dev.omni.pilot.members

import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.appointments.staff.StaffFixtures
import dev.omni.pilot.calendar.longDate
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.longDateWords
import dev.omni.pilot.testing.setOmni
import java.time.LocalDate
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

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class PackagesSectionTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private val packagesPath = "/branches/b1/members/m1/packages"
    private val today = LocalDate.of(2026, 10, 30)

    /** `longDate` needs the composition (the language), so the words are read there. */
    private var dec15 = ""

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    private fun texts(n: SemanticsNodeInteraction) =
        n.fetchSemanticsNode().config[SemanticsProperties.Text].joinToString("") { it.text }

    private fun show(
        role: ActingRole = ActingRole.manager,
        member: String = MemberPageFixtures.json(),
        packages: List<String> = emptyList(),
    ): MemberPageViewModel {
        fake.on("GET", "/branches/b1/members/m1", Answer.ok(member))
        fake.on("GET", "/branches/b1/appointments", page(emptyList()))
        fake.on("GET", packagesPath, page(packages))
        fake.on("GET", "/branches/b1/me/card", Answer.ok(StaffFixtures.cardOk))
        val vm = MemberPageViewModel(fake.api, ActingContext(fake.api, "b1", role, MemberFixtures.meFor(role)), appScope(), "m1", today = { today })
        rule.setOmni {
            dec15 = longDate(LocalDate.of(2027, 12, 15))
            MemberPageScreen(vm, onOpenAppointment = {}, onOpenMember = {}, onBook = {})
        }
        rule.waitUntil(5_000) { exists("section-upcoming") || exists("member-error") }
        return vm
    }

    private fun click(tag: String) {
        rule.onNodeWithTag(tag).performScrollTo().performClick()
    }

    private fun openAdd(kind: String) {
        click("package-add-$kind")
        rule.waitUntil(5_000) { exists("package-dialog") }
    }

    @Test fun `receptionist sees the counselling block only, with its add button`() {
        show(ActingRole.receptionist, MemberPageFixtures.json(credit = null, counselling = 3))
        assertTrue(exists("package-block-counselling"))
        assertFalse(exists("package-block-personal"))
        assertFalse(exists("package-block-couples"))
        assertTrue(exists("package-add-counselling"))
        assertFalse(exists("package-add-personal"))
        assertEquals(hebrew(K.PACKAGES_LEFT, "n" to 3), texts(rule.onNodeWithTag("package-left-counselling")))
        assertTrue(exists("package-empty-counselling"))
    }

    @Test fun `trainer sees no counselling block`() {
        show(ActingRole.trainer, MemberPageFixtures.json(counselling = null))
        assertTrue(exists("package-block-personal"))
        assertFalse(exists("package-block-counselling"))
        assertFalse(exists("package-add-personal"))
        assertFalse(exists("package-add-counselling"))
    }

    @Test fun `couples is offered without a partner when the member has a trainer`() {
        show(ActingRole.consultant)
        openAdd("personal")
        assertTrue(exists("package-kind"))
        assertFalse(exists("package-couples-note"))
    }

    @Test fun `couples is not offered without a partner and without a trainer`() {
        fake.on("GET", "/branches/b1/providers", Answer.ok("[]"))
        show(ActingRole.consultant, MemberPageFixtures.json(trainer = null))
        openAdd("personal")
        assertFalse(exists("package-kind"))
    }

    @Test fun `couples is offered with a partner and names the partner`() {
        show(ActingRole.consultant, MemberPageFixtures.json(partner = "m2" to "Lior"))
        openAdd("personal")
        assertTrue(exists("package-kind"))
        rule.onNodeWithTag("package-kind-couples").performClick()
        rule.waitUntil(5_000) { exists("package-couples-note") }
        assertEquals(hebrew(K.PACKAGES_COUPLES_NOTE, "name" to "Lior"), texts(rule.onNodeWithTag("package-couples-note")))
    }

    @Test fun `the couples block has no add button`() {
        show(ActingRole.manager, MemberPageFixtures.json(partner = "m2" to "Lior").replace("\"couples_credit\":null", "\"couples_credit\":{\"available\":2,\"expired_unused\":0,\"override_consumptions\":0,\"bought\":true}"))
        assertTrue(exists("package-block-couples"))
        assertFalse(exists("package-add-couples"))
    }

    @Test fun `only a manager sees extend expiry`() {
        val rows = listOf(MemberPageFixtures.packageJson("p1"), MemberPageFixtures.packageJson("p2", expires = null))
        show(ActingRole.manager, packages = rows)
        assertTrue(exists("package-extend-p1"))
        assertFalse(exists("package-extend-p2"))
    }

    @Test fun `an unknown package kind still lists the member's packages`() {
        // A newer server may add a kind this app does not know (an installed app is older than the API, D119): the read must
        // not fail, the known rows stay under their kind, and the unknown one shows under the generic label.
        val rows = listOf(MemberPageFixtures.packageJson("p1"), MemberPageFixtures.packageJson("p9", kind = "yoga_pack"))
        val vm = show(ActingRole.manager, packages = rows)
        assertFalse(exists("member-error"))
        assertEquals(listOf("p1", "p9"), vm.state.value.packages!!.map { it.id })
        assertTrue(exists("package-row-p1"))
        assertTrue(exists("package-row-p9"))
        assertTrue(exists("package-block-other"))
        assertEquals(hebrew(K.PACKAGE_KIND_OTHER), texts(rule.onNodeWithTag("package-other-title")))
    }

    @Test fun `no unknown kind, no generic block`() {
        show(ActingRole.manager, packages = listOf(MemberPageFixtures.packageJson("p1")))
        assertFalse(exists("package-block-other"))
    }

    @Test fun `a consultant does not see extend expiry`() {
        show(ActingRole.consultant, packages = listOf(MemberPageFixtures.packageJson("p1")))
        assertTrue(exists("package-row-p1"))
        assertFalse(exists("package-extend-p1"))
    }

    @Test fun `the expiry reads as words and expired-but-unused shows`() {
        val rows = listOf(
            MemberPageFixtures.packageJson("p1", expires = "2027-12-15", expiredNow = false),
            MemberPageFixtures.packageJson("p2", used = 4, count = 8, expires = "2026-09-01", expiredNow = true),
            MemberPageFixtures.packageJson("p3", used = 1, count = 2, expires = null),
        )
        show(ActingRole.manager, MemberPageFixtures.json(expiredUnused = 4), rows)
        assertEquals(
            hebrew(K.PACKAGES_ROW, "used" to 3, "count" to 10, "date" to dec15),
            texts(rule.onNodeWithTag("package-row-text-p1")),
        )
        assertEquals(longDateWords(Lang.he, 2027, 12, 15), dec15)
        assertTrue(texts(rule.onNodeWithTag("package-row-text-p1")).contains("\u20662027\u2069"))
        assertEquals(hebrew(K.PACKAGES_ROW_NO_EXPIRY, "used" to 1, "count" to 2), texts(rule.onNodeWithTag("package-row-text-p3")))
        assertFalse(exists("package-expired-p1"))
        assertEquals(hebrew(K.PACKAGES_EXPIRED_TAG), texts(rule.onNodeWithTag("package-expired-p2")))
        assertEquals(hebrew(K.PACKAGES_EXPIRED_UNUSED, "n" to 4), texts(rule.onNodeWithTag("package-expired-unused-personal")))
    }

    @Test fun `the expiry field in the add window shows the year`() {
        show()
        openAdd("personal")
        assertTrue(Regex("[\u2066]\\d{4}[\u2069]").containsMatchIn(texts(rule.onNodeWithTag("package-date"))))
    }

    @Test fun `the no expiry row toggles from its label`() {
        val vm = show()
        openAdd("personal")
        assertTrue(exists("package-date"))
        rule.onNodeWithTag("package-no-expiry").assertHeightIsAtLeast(48.dp)
        rule.onNode(hasText(hebrew(K.PACKAGES_NO_EXPIRY)), useUnmergedTree = true).performClick()
        rule.waitUntil(5_000) { !exists("package-date") }
        val window = vm.packageWindow.value as PackageWindow.Add
        assertTrue(window.model.state.value.noExpiry)
        rule.onNode(hasText(hebrew(K.PACKAGES_NO_EXPIRY)), useUnmergedTree = true).performClick()
        rule.waitUntil(5_000) { exists("package-date") }
    }

    @Test fun `a member without a trainer is offered the enabled trainers`() {
        val providers = """[{"id":"s9","display_name":"Noa","provider_profiles":[{"id":"pp9","branch_id":"b1","kind":"trainer","enabled":true}]},
            |{"id":"s8","display_name":"Off","provider_profiles":[{"id":"pp8","branch_id":"b1","kind":"trainer","enabled":false}]}]""".trimMargin()
        fake.on("GET", "/branches/b1/providers", Answer.ok(providers))
        show(ActingRole.consultant, MemberPageFixtures.json(trainer = null))
        openAdd("personal")
        assertTrue(exists("package-trainer-s9"))
        assertFalse(exists("package-trainer-s8"))
        assertTrue(exists("package-first-trainer"))
    }

    @Test fun `confirming without a count shows the line and sends nothing`() {
        show(member = MemberPageFixtures.json(counselling = 3))
        openAdd("counselling")
        rule.onNodeWithTag("package-confirm").performScrollTo().performClick()
        rule.waitUntil(5_000) { rule.onAllNodes(hasText(hebrew(K.PACKAGES_COUNT_INVALID))).fetchSemanticsNodes().isNotEmpty() }
        assertTrue(fake.requestsTo("POST", packagesPath).isEmpty())
    }

    @Test fun `extend closes once a reload no longer has its package`() {
        val vm = show(packages = listOf(MemberPageFixtures.packageJson("p1")))
        click("package-extend-p1")
        rule.waitUntil(5_000) { exists("extend-dialog") }
        fake.on("GET", packagesPath, page(emptyList()))
        rule.waitUntil(5_000) { MemberChanges.subscribers.value > 0 }
        MemberChanges.changed("m1")
        rule.waitUntil(5_000) { !exists("extend-dialog") }
        assertNull(vm.state.value.packages?.firstOrNull { it.id == "p1" })
    }

    @Test fun `a failed refresh does not tear down an open window or its input`() {
        val vm = show()
        openAdd("personal")
        val window = vm.packageWindow.value as PackageWindow.Add
        window.model.setCount("7")
        fake.on("GET", "/branches/b1/members/m1", Answer.problem(500, "INTERNAL"))
        rule.waitUntil(5_000) { MemberChanges.subscribers.value > 0 }
        MemberChanges.changed("m1")
        rule.waitUntil(5_000) { exists("member-error") }
        assertTrue(exists("package-dialog"))
        assertNotNull(vm.packageWindow.value)
        assertEquals("7", window.model.state.value.count)
    }

    @Test fun `a failed refresh does not tear down an open extend window or its reason`() {
        val vm = show(packages = listOf(MemberPageFixtures.packageJson("p1")))
        click("package-extend-p1")
        rule.waitUntil(5_000) { exists("extend-dialog") }
        val window = vm.packageWindow.value as PackageWindow.Extend
        window.model.setReason("Illness")
        fake.on("GET", "/branches/b1/members/m1", Answer.problem(500, "INTERNAL"))
        rule.waitUntil(5_000) { MemberChanges.subscribers.value > 0 }
        MemberChanges.changed("m1")
        rule.waitUntil(5_000) { exists("member-error") }
        assertTrue(exists("extend-dialog"))
        assertNotNull(vm.packageWindow.value)
        assertEquals("Illness", window.model.state.value.reason)
    }
}
