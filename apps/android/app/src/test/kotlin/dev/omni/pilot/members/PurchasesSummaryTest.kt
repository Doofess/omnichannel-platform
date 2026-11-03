package dev.omni.pilot.members

import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.appointments.staff.StaffFixtures
import dev.omni.pilot.sales.SalesFixtures
import dev.omni.pilot.sales.SalesFixtures.PURCHASES
import dev.omni.pilot.sales.formatNis
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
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

/** The purchase totals on a member's page (plan 35 task 8, D329). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class PurchasesSummaryTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private var opened = 0

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()
    private fun shownText(text: String) = rule.onAllNodes(hasText(text, substring = true)).fetchSemanticsNodes().isNotEmpty()

    private val full = SalesFixtures.history(listOf(SalesFixtures.purchase("s1")))

    private fun show(acting: ActingContext) {
        fake.on("GET", "/branches/b1/members/m1", Answer.ok(MemberPageFixtures.json()))
        fake.on("GET", "/branches/b1/appointments", page(emptyList()))
        fake.on("GET", "/branches/b1/members/m1/packages", page(emptyList()))
        fake.on("GET", "/branches/b1/me/card", Answer.ok(StaffFixtures.cardOk))
        val vm = MemberPageViewModel(fake.api, acting, appScope(), "m1")
        rule.setOmni { MemberPageScreen(vm, onOpenAppointment = {}, onOpenMember = {}, onBook = {}, onPurchases = { opened++ }) }
        rule.waitUntil(5_000) { exists("section-upcoming") || exists("member-error") }
    }

    @Test fun `a consultant sees personal and couples rows with packages, workouts and amount, and the free counts`() {
        fake.on("GET", PURCHASES, full)
        show(SalesFixtures.consultantFor(fake))
        rule.waitUntil(5_000) { exists("section-purchases") }
        val personal = rule.onNodeWithTag("purchases-row-personal")
        personal.assertTextContains(hebrew(K.SALES_KIND_PERSONAL), substring = true)
        personal.assertTextContains("36", substring = true)
        personal.assertTextContains(formatNis(108000, Lang.he), substring = true)
        val couples = rule.onNodeWithTag("purchases-row-couples")
        couples.assertTextContains(hebrew(K.SALES_KIND_COUPLES), substring = true)
        couples.assertTextContains(formatNis(90000, Lang.he), substring = true)
        rule.onNodeWithTag("purchases-free").assertTextContains(hebrew(K.PURCHASES_FREE_COUNTS, "personal" to 1, "couples" to 2), substring = true)
        assertTrue(exists("purchases-amount-header"))
    }

    @Test fun `the free counts are hidden when both are zero`() {
        fake.on("GET", PURCHASES, SalesFixtures.history(emptyList(), free = 0 to 0))
        show(SalesFixtures.consultantFor(fake))
        rule.waitUntil(5_000) { exists("section-purchases") }
        assertFalse(exists("purchases-free"))
    }

    @Test fun `the section sits after the state and the button opens the history`() {
        fake.on("GET", PURCHASES, full)
        show(SalesFixtures.consultantFor(fake))
        rule.waitUntil(5_000) { exists("section-purchases") }
        val purchases = rule.onNodeWithTag("section-purchases").fetchSemanticsNode().positionInRoot.y
        assertTrue(rule.onNodeWithTag("section-state").fetchSemanticsNode().positionInRoot.y < purchases)
        rule.onNodeWithTag("member-purchases").performScrollTo().performClick()
        assertEquals(1, opened)
    }

    @Test fun `Review Focus 1, a trainer reply shows no amount column, no shekel sign and no amount cell`() {
        fake.on(
            "GET", PURCHASES,
            SalesFixtures.history(listOf(SalesFixtures.purchase("s1", priceMinor = null)), SalesFixtures.kindTotals(2, 36, null), SalesFixtures.kindTotals(0, 0, null), 0 to 0),
        )
        show(SalesFixtures.trainerFor(fake))
        rule.waitUntil(5_000) { exists("section-purchases") }
        assertFalse(exists("purchases-amount-personal") || exists("purchases-amount-couples") || exists("purchases-amount-header"))
        assertFalse(shownText("₪"))
        assertFalse(shownText(hebrew(K.PURCHASES_AMOUNT)))
        assertTrue(exists("member-purchases"))
    }

    @Test fun `a role with the amounts permission still prints none when the reply carries none`() {
        fake.on("GET", PURCHASES, SalesFixtures.history(emptyList(), SalesFixtures.kindTotals(0, 0, null), SalesFixtures.kindTotals(0, 0, null), 0 to 0))
        show(SalesFixtures.consultantFor(fake))
        rule.waitUntil(5_000) { exists("section-purchases") }
        assertFalse(exists("purchases-amount-header"))
        assertFalse(shownText("₪"))
    }

    @Test fun `FORBIDDEN shows no section, no button and no banner`() {
        fake.on("GET", PURCHASES, Answer.problem(403, "FORBIDDEN"))
        show(SalesFixtures.trainerFor(fake))
        rule.waitUntil(5_000) { fake.requestsTo("GET", PURCHASES).isNotEmpty() }
        rule.waitForIdle()
        assertFalse(exists("section-purchases") || exists("member-purchases") || exists("purchases-failure"))
    }

    @Test fun `without history read_counts nothing shows and no call is made`() {
        show(SalesFixtures.consultantFor(fake, "history.read_amounts"))
        rule.waitForIdle()
        assertEquals(0, fake.requestsTo("GET", PURCHASES).size)
        assertFalse(exists("section-purchases") || exists("member-purchases"))
    }

    @Test fun `another failure shows the failure with a retry that reads again`() {
        fake.on("GET", PURCHASES, Answer.problem(500, "INTERNAL"), full)
        show(SalesFixtures.consultantFor(fake))
        rule.waitUntil(5_000) { exists("purchases-failure") }
        rule.onNodeWithTag("purchases-retry").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("section-purchases") }
        assertFalse(exists("purchases-failure"))
    }

    @Test fun `a write on the page announces the member and the summary reads again`() {
        fake.on("GET", PURCHASES, full)
        show(SalesFixtures.consultantFor(fake))
        rule.waitUntil(5_000) { exists("section-purchases") }
        assertEquals(1, fake.requestsTo("GET", PURCHASES).size)
        MemberChanges.changed("m1")
        rule.waitUntil(5_000) { fake.requestsTo("GET", PURCHASES).size == 2 }
    }
}
