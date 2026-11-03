package dev.omni.pilot.members

import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import dev.omni.pilot.sales.SalesFixtures
import dev.omni.pilot.sales.SalesFixtures.PURCHASES
import dev.omni.pilot.sales.formatNis
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The full purchase history screen (plan 35 task 8, D329). */
@RunWith(RobolectricTestRunner::class)
class PurchaseHistoryScreenTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private var backed = 0

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()
    private fun shownText(text: String) = rule.onAllNodes(hasText(text, substring = true)).fetchSemanticsNodes().isNotEmpty()

    private fun show(answer: Answer, trainer: Boolean = false) {
        fake.on("GET", PURCHASES, answer)
        val acting = if (trainer) SalesFixtures.trainerFor(fake) else SalesFixtures.consultantFor(fake)
        val model = PurchasesModel(fake.api, acting, "m1")
        rule.setOmni { PurchaseHistoryScreen(model, onBack = { backed++ }) }
        rule.waitUntil(5_000) { exists("purchase-s2") || exists("purchases-empty") || exists("purchases-failure") }
    }

    private fun item(kind: String, size: Int, level: Int) = hebrew(K.PRICES_ITEM, "kind" to hebrew(kind), "size" to size, "level" to level)

    // Newest first, as the server sends them.
    private val rows = listOf(
        SalesFixtures.purchase("s4", source = "free_workout", size = 1, level = null, priceMinor = null, soldOn = "2026-11-05", reason = "Make-up class"),
        SalesFixtures.purchase("s3", kind = "couples", size = 6, level = 3, priceMinor = 90000, soldOn = "2026-11-04", partner = "Dalia Linked"),
        SalesFixtures.purchase("s2", soldOn = "2026-11-03"),
        SalesFixtures.purchase("s1", source = "import", size = 24, level = null, priceMinor = 0, soldOn = "2026-10-01", soldBy = null),
    )

    private fun top(tag: String) = rule.onNodeWithTag(tag).fetchSemanticsNode().positionInRoot.y

    @Test fun `rows keep the server order, newest first`() {
        show(SalesFixtures.history(rows))
        val ys = listOf("s4", "s3", "s2", "s1").map { top("purchase-$it") }
        assertEquals(ys.sorted(), ys)
    }

    @Test fun `a sale shows the item, the price and who sold it`() {
        show(SalesFixtures.history(rows))
        val r = rule.onNodeWithTag("purchase-s2")
        r.assertTextContains(item(K.SALES_KIND_PERSONAL, 12, 2), substring = true)
        r.assertTextContains(formatNis(108000, Lang.he), substring = true)
        r.assertTextContains(hebrew(K.PURCHASES_SOLD_BY, "name" to "Noa Seller"), substring = true)
    }

    @Test fun `an import shows imported and no seller, with the kind and size when it has no level`() {
        show(SalesFixtures.history(rows))
        val r = rule.onNodeWithTag("purchase-s1")
        r.assertTextContains(hebrew(K.PURCHASES_IMPORTED), substring = true)
        r.assertTextContains(hebrew(K.SALES_KIND_PERSONAL) + " · 24 " + hebrew(K.PURCHASES_WORKOUTS), substring = true)
    }

    @Test fun `a free workout shows the free item, who gave it and the reason`() {
        show(SalesFixtures.history(rows))
        val r = rule.onNodeWithTag("purchase-s4")
        r.assertTextContains(hebrew(K.PURCHASES_FREE_ITEM, "kind" to hebrew(K.SALES_KIND_PERSONAL)), substring = true)
        r.assertTextContains(hebrew(K.PURCHASES_GIVEN_BY, "name" to "Noa Seller"), substring = true)
        r.assertTextContains(hebrew(K.PURCHASES_REASON, "reason" to "Make-up class"), substring = true)
    }

    @Test fun `a couples row shows its partner`() {
        show(SalesFixtures.history(rows))
        val r = rule.onNodeWithTag("purchase-s3")
        r.assertTextContains(item(K.SALES_KIND_COUPLES, 6, 3), substring = true)
        r.assertTextContains(formatNis(90000, Lang.he), substring = true)
        r.assertTextContains(hebrew(K.PURCHASES_WITH, "name" to "Dalia Linked"), substring = true)
    }

    @Test fun `an empty history says so`() {
        show(SalesFixtures.history(emptyList()))
        rule.onNodeWithTag("purchases-empty").assertTextContains(hebrew(K.PURCHASES_EMPTY))
    }

    @Test fun `Review Focus 1, a trainer row carries no amount and no shekel sign`() {
        val trainerRows = listOf(
            SalesFixtures.purchase("s2", priceMinor = null),
            SalesFixtures.purchase("s1", source = "import", size = 24, level = null, priceMinor = null, soldOn = "2026-10-01", soldBy = null),
        )
        show(SalesFixtures.history(trainerRows, SalesFixtures.kindTotals(2, 36, null), SalesFixtures.kindTotals(0, 0, null)), trainer = true)
        assertFalse(shownText("₪"))
        assertFalse(exists("purchase-amount-s2") || exists("purchase-amount-s1"))
        rule.onNodeWithTag("purchase-s2").assertTextContains(item(K.SALES_KIND_PERSONAL, 12, 2), substring = true)
    }

    @Test fun `FORBIDDEN shows no rows and no banner`() {
        fake.on("GET", PURCHASES, Answer.problem(403, "FORBIDDEN"))
        val model = PurchasesModel(fake.api, SalesFixtures.trainerFor(fake), "m1")
        rule.setOmni { PurchaseHistoryScreen(model, onBack = {}) }
        rule.waitUntil(5_000) { fake.requestsTo("GET", PURCHASES).isNotEmpty() }
        rule.waitForIdle()
        assertFalse(exists("purchases-failure") || exists("purchases-empty") || exists("purchase-s1"))
    }

    @Test fun `Back goes back`() {
        show(SalesFixtures.history(rows))
        rule.onNodeWithTag("purchases-back").performClick()
        assertEquals(1, backed)
    }
}
