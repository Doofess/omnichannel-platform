package dev.omni.pilot.sales

import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import dev.omni.pilot.sales.SalesFixtures.MONTHLY
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.appScope
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import java.time.Instant
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class SalesScreenTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private val now = Instant.parse("2026-11-10T10:00:00Z")

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()
    private fun shown(text: String) = rule.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()

    private fun show(acting: dev.omni.pilot.appointments.ActingContext, onBack: () -> Unit = {}) {
        val model = MonthlyModel(fake.api, acting) { now }
        val prices = PriceListModel(fake.api, acting)
        rule.setOmni { SalesScreen(model, prices, acting.sales, appScope(), onBack = onBack) }
    }

    private val twoMonths = SalesFixtures.report(
        SalesFixtures.month("2026-10", p = 2 to 200_000, c = 1 to 100_000, f = 1 to 2),
        SalesFixtures.month("2026-11", p = 3 to 300_050, c = 4 to 400_000, f = 0 to 5),
    )

    @Test fun `the total card comes first and adds the months`() {
        fake.on("GET", MONTHLY, twoMonths)
        show(SalesFixtures.manager(fake))
        rule.waitUntil(5_000) { exists("sales-total") && exists("sales-month-2026-11") }
        val total = rule.onNodeWithTag("sales-total").getUnclippedBoundsInRoot().top
        val newest = rule.onNodeWithTag("sales-month-2026-11").getUnclippedBoundsInRoot().top
        val oldest = rule.onNodeWithTag("sales-month-2026-10").getUnclippedBoundsInRoot().top
        assertTrue("the total is above the newest month", total < newest)
        assertTrue("the newest month is above the older one", newest < oldest)
        val card = rule.onNodeWithTag("sales-total")
        card.assertTextContains(hebrew(K.SALES_TOTAL), substring = true)
        card.assertTextContains(formatNis(500_050, Lang.he), substring = true)
        card.assertTextContains(formatNis(500_000, Lang.he), substring = true)
        // Free workouts added into one number: 1 + 2 + 0 + 5.
        card.assertTextContains("8", substring = true)
        // A month shows its own free workouts as one number, too.
        rule.onNodeWithTag("sales-month-2026-10").assertTextContains("3", substring = true)
        assertEquals(1, fake.requestsTo("GET", MONTHLY).size)
        assertEquals("from=2025-12&to=2026-11", fake.requestsTo("GET", MONTHLY).single().query)
    }

    @Test fun `a manager sees both tabs and opens on the totals`() {
        fake.on("GET", MONTHLY, SalesFixtures.report())
        show(SalesFixtures.manager(fake))
        rule.waitForIdle()
        assertTrue(exists("sales-tabs-totals"))
        assertTrue(exists("sales-tabs-prices"))
        assertTrue(exists("sales-from-back"))
        assertTrue(!exists("sales-prices"))
        rule.onNodeWithTag("sales-tabs-prices").performClick()
        rule.waitUntil(5_000) { exists("sales-prices") }
        assertTrue(!exists("sales-from-back"))
    }

    @Test fun `a receptionist sees only the Price list tab and reads no totals`() {
        show(SalesFixtures.receptionist(fake))
        rule.waitForIdle()
        assertTrue(exists("sales-tabs-prices"))
        assertTrue(!exists("sales-tabs-totals"))
        assertTrue(exists("sales-prices"))
        assertTrue(!exists("sales-total"))
        assertTrue(!exists("sales-from-back"))
        // The price list is read; the totals are not.
        rule.waitUntil(5_000) { fake.requestsTo("GET", SalesFixtures.PRICES).isNotEmpty() }
        assertEquals(0, fake.requestsTo("GET", MONTHLY).size)
    }

    @Test fun `stepping From forward asks for the shorter range`() {
        fake.on("GET", MONTHLY, twoMonths)
        show(SalesFixtures.manager(fake))
        rule.waitUntil(5_000) { exists("sales-total") }
        rule.onNodeWithTag("sales-from-fwd").performClick()
        rule.waitUntil(5_000) { fake.requestsTo("GET", MONTHLY).any { it.query == "from=2026-01&to=2026-11" } }
    }

    @Test fun `a range over 24 months explains itself and sends no request for it`() {
        fake.on("GET", MONTHLY, twoMonths)
        show(SalesFixtures.manager(fake))
        rule.waitUntil(5_000) { exists("sales-total") }
        repeat(13) { rule.onNodeWithTag("sales-from-back").performClick() }
        rule.waitUntil(5_000) { shown(hebrew(K.SALES_RANGE_TOO_LONG)) }
        assertTrue(exists("sales-problem"))
        rule.waitForIdle()
        assertTrue(fake.requestsTo("GET", MONTHLY).none { it.query == "from=2024-11&to=2026-11" })
    }

    @Test fun `a backwards range says so`() {
        fake.on("GET", MONTHLY, twoMonths)
        show(SalesFixtures.manager(fake))
        rule.waitUntil(5_000) { exists("sales-total") }
        repeat(12) { rule.onNodeWithTag("sales-from-fwd").performClick() }
        rule.waitUntil(5_000) { shown(hebrew(K.SALES_RANGE_ORDER)) }
    }

    @Test fun `a failed read shows the error with a retry that reads again`() {
        var fail = true
        fake.on("GET", MONTHLY) { if (fail) Answer.problem(500, "INTERNAL") else twoMonths }
        show(SalesFixtures.manager(fake))
        rule.waitUntil(5_000) { exists("sales-error") && exists("sales-retry") }
        fail = false
        rule.onNodeWithTag("sales-retry").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("sales-total") }
        assertTrue(!exists("sales-error"))
    }

    @Test fun `back runs onBack`() {
        fake.on("GET", MONTHLY, SalesFixtures.report())
        var backed = false
        show(SalesFixtures.manager(fake)) { backed = true }
        rule.onNodeWithTag("sales-back").performClick()
        assertTrue(backed)
    }
}
