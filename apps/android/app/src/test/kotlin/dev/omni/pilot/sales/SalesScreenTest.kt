package dev.omni.pilot.sales

import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import dev.omni.pilot.sales.SalesFixtures.MONTHLY
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.appScope
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import androidx.compose.ui.unit.dp
import java.time.Instant
import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
class SalesScreenTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private val now = Instant.parse("2026-11-10T10:00:00Z")

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()
    private fun shown(text: String) = rule.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()

    private fun show(acting: dev.omni.pilot.appointments.ActingContext, lang: Lang = Lang.he): MonthlyModel {
        val model = MonthlyModel(fake.api, acting) { now }
        val prices = PriceListModel(fake.api, acting)
        rule.setOmni(lang) { SalesScreen(model, prices, acting.sales, appScope()) }
        return model
    }

    private val twoMonths = SalesFixtures.report(
        SalesFixtures.month("2026-10", p = 2 to 200_000, c = 1 to 100_000, f = 1 to 2),
        SalesFixtures.month("2026-11", p = 3 to 300_050, c = 4 to 400_000, f = 0 to 5),
    )

    // A tall window, so the total and both month cards are composed at once to compare their places.
    @Config(qualifiers = "w400dp-h2000dp")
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
        assertEquals("from=2025-12-01&to=2026-11-10", fake.requestsTo("GET", MONTHLY).single().query)
    }

    @Test fun `From and To sit side by side on one row`() {
        fake.on("GET", MONTHLY, SalesFixtures.report())
        show(SalesFixtures.manager(fake))
        rule.waitUntil(5_000) { exists("sales-from-field") && exists("sales-to-field") }
        val from = rule.onNodeWithTag("sales-from-field").getUnclippedBoundsInRoot()
        val to = rule.onNodeWithTag("sales-to-field").getUnclippedBoundsInRoot()
        assertEquals("one row", from.top, to.top)
        assertTrue("From is at the start side: the right in Hebrew", from.left > to.left)
        assertTrue("each field is at least 48 dp tall", (from.bottom - from.top) >= 48.dp && (to.bottom - to.top) >= 48.dp)
        assertEquals("equal widths", from.right - from.left, to.right - to.left)
    }

    @Test fun `in English From is on the left`() {
        fake.on("GET", MONTHLY, SalesFixtures.report())
        show(SalesFixtures.manager(fake), Lang.en)
        rule.waitUntil(5_000) { exists("sales-from-field") && exists("sales-to-field") }
        assertTrue(rule.onNodeWithTag("sales-from-field").getUnclippedBoundsInRoot().left < rule.onNodeWithTag("sales-to-field").getUnclippedBoundsInRoot().left)
    }

    @Test fun `the fields show the days as d dot M dot yyyy and name the field and the day to a screen reader`() {
        fake.on("GET", MONTHLY, SalesFixtures.report())
        show(SalesFixtures.manager(fake))
        rule.waitUntil(5_000) { exists("sales-from-field") }
        rule.onNodeWithTag("sales-from-field").assertTextContains("1.12.2025", substring = true)
        rule.onNodeWithTag("sales-to-field").assertTextContains("10.11.2026", substring = true)
        rule.onNodeWithTag("sales-from-field").assert(SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Button))
        rule.onNodeWithTag("sales-from-field").assert(
            SemanticsMatcher("describes the label and the day") { node ->
                val d = node.config.getOrNull(SemanticsProperties.ContentDescription)?.joinToString(" ").orEmpty()
                d.contains(hebrew(K.SALES_FROM)) && d.contains("1.12.2025")
            },
        )
    }

    @Test fun `a tap on From opens the picker with From's title, and choosing a day asks for the new range`() {
        fake.on("GET", MONTHLY, twoMonths)
        show(SalesFixtures.manager(fake))
        rule.waitUntil(5_000) { exists("sales-total") }
        assertTrue(!exists("date-picker"))
        rule.onNodeWithTag("sales-from-field").performClick()
        rule.waitUntil(5_000) { exists("date-picker") }
        rule.onNode(hasText(hebrew(K.SALES_FROM)) and hasAnyAncestor(hasTestTag("date-picker"))).assertExists()
        // The picker opens on From's month (December 2025); the 15th of it.
        rule.onNode(hasAnyAncestor(hasTestTag("date-picker")) and hasClickAction() and hasText(", 15 ", substring = true)).performClick()
        rule.onNodeWithTag("date-picker-choose").performClick()
        rule.waitUntil(5_000) { fake.requestsTo("GET", MONTHLY).any { it.query == "from=2025-12-15&to=2026-11-10" } }
        assertTrue(!exists("date-picker"))
    }

    @Test fun `Cancel in the picker asks for nothing`() {
        fake.on("GET", MONTHLY, twoMonths)
        show(SalesFixtures.manager(fake))
        rule.waitUntil(5_000) { exists("sales-total") }
        rule.onNodeWithTag("sales-to-field").performClick()
        rule.waitUntil(5_000) { exists("date-picker") }
        rule.onNode(hasText(hebrew(K.SALES_TO)) and hasAnyAncestor(hasTestTag("date-picker"))).assertExists()
        rule.onNodeWithTag("date-picker-cancel").performClick()
        rule.waitUntil(5_000) { !exists("date-picker") }
        assertEquals(1, fake.requestsTo("GET", MONTHLY).size)
    }

    @Config(qualifiers = "w400dp-h2000dp")
    @Test fun `a month cut by the range says which days it covers`() {
        fake.on("GET", MONTHLY, twoMonths)
        show(SalesFixtures.manager(fake))
        rule.waitUntil(5_000) { exists("sales-total") && exists("sales-month-2026-10") }
        // The default range ends on the 10th of November: that card says so; October is whole.
        // The card merges its texts into one node, so the line is read from the unmerged tree; the digits are isolated left to right.
        rule.onNodeWithTag("sales-month-2026-11-days", useUnmergedTree = true).assertTextContains("1.11–10.11", substring = true)
        rule.onNodeWithTag("sales-month-2026-10-days", useUnmergedTree = true).assertDoesNotExist()
        rule.onNodeWithTag("sales-month-2026-11").assertTextContains("1.11–10.11", substring = true)
    }

    @Test fun `many months compose only the cards near the window until scrolled to`() {
        // Oldest first as the server sends it; the page lists the newest first, so 2024-01 is the last card.
        val months = (0 until 30).map { SalesFixtures.month("%d-%02d".format(2024 + it / 12, it % 12 + 1), p = 1 to 100_000) }
        fake.on("GET", MONTHLY, SalesFixtures.report(*months.toTypedArray()))
        show(SalesFixtures.manager(fake))
        rule.waitUntil(5_000) { exists("sales-total") }
        rule.onNodeWithTag("sales-month-2024-01").assertDoesNotExist()
        rule.onNodeWithTag("sales-list").performScrollToNode(hasTestTag("sales-month-2024-01"))
        rule.onNodeWithTag("sales-month-2024-01").assertExists()
        rule.onNodeWithTag("sales-total").assertDoesNotExist()
    }

    @Test fun `a manager sees both tabs and opens on the totals`() {
        fake.on("GET", MONTHLY, SalesFixtures.report())
        show(SalesFixtures.manager(fake))
        rule.waitForIdle()
        assertTrue(exists("sales-tabs-totals"))
        assertTrue(exists("sales-tabs-prices"))
        assertTrue(exists("sales-from-field"))
        assertTrue(!exists("sales-prices"))
        rule.onNodeWithTag("sales-tabs-prices").performClick()
        rule.waitUntil(5_000) { exists("sales-prices") }
        assertTrue(!exists("sales-from-field"))
    }

    @Test fun `a receptionist sees only the Price list tab and reads no totals`() {
        show(SalesFixtures.receptionist(fake))
        rule.waitForIdle()
        assertTrue(exists("sales-tabs-prices"))
        assertTrue(!exists("sales-tabs-totals"))
        assertTrue(exists("sales-prices"))
        assertTrue(!exists("sales-total"))
        assertTrue(!exists("sales-from-field"))
        // The price list is read; the totals are not.
        rule.waitUntil(5_000) { fake.requestsTo("GET", SalesFixtures.PRICES).isNotEmpty() }
        assertEquals(0, fake.requestsTo("GET", MONTHLY).size)
    }

    @Test fun `a range over 24 months explains itself and sends no request for it`() {
        fake.on("GET", MONTHLY, twoMonths)
        val model = show(SalesFixtures.manager(fake))
        rule.waitUntil(5_000) { exists("sales-total") }
        rule.runOnIdle { model.setFrom(LocalDate.of(2024, 10, 31)) }
        rule.waitUntil(5_000) { shown(hebrew(K.SALES_RANGE_TOO_LONG)) }
        assertTrue(exists("sales-problem"))
        rule.waitForIdle()
        assertTrue(fake.requestsTo("GET", MONTHLY).none { it.query.startsWith("from=2024-10-31") })
    }

    @Test fun `a backwards range says so and sends no request for it`() {
        fake.on("GET", MONTHLY, twoMonths)
        val model = show(SalesFixtures.manager(fake))
        rule.waitUntil(5_000) { exists("sales-total") }
        rule.runOnIdle { model.setFrom(LocalDate.of(2026, 11, 11)) }
        rule.waitUntil(5_000) { shown(hebrew(K.SALES_RANGE_ORDER)) }
        rule.waitForIdle()
        assertTrue(fake.requestsTo("GET", MONTHLY).none { it.query.startsWith("from=2026-11-11") })
    }

    @Test fun `a failed read shows the error with a retry that reads again`() {
        var fail = true
        fake.on("GET", MONTHLY) { if (fail) Answer.problem(500, "INTERNAL") else twoMonths }
        show(SalesFixtures.manager(fake))
        rule.waitUntil(5_000) { exists("sales-error") }
        fail = false
        // The lazy list composes only what is near the window, so reach the button first.
        rule.onNodeWithTag("sales-list").performScrollToNode(hasTestTag("sales-retry"))
        rule.onNodeWithTag("sales-retry").performClick()
        rule.waitUntil(5_000) { exists("sales-total") }
        assertTrue(!exists("sales-error"))
    }

    @Test fun `there is no Back button, Android back is left to the host`() {
        fake.on("GET", MONTHLY, SalesFixtures.report())
        show(SalesFixtures.manager(fake))
        rule.onNodeWithTag("sales-back").assertDoesNotExist()
    }
}
