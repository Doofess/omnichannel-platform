package dev.omni.pilot.sales

import dev.omni.pilot.testing.assertNotStarred
import dev.omni.pilot.testing.assertStarred
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.sales.SalesFixtures.PRICES
import dev.omni.pilot.strings.Form
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.StringContext
import dev.omni.pilot.strings.Strings
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import dev.omni.pilot.ui.Feedback
import java.time.Instant
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class PriceViewsTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()

    // Deliberately out of order: the list sorts personal first, then couples, by size and level.
    private val three = SalesFixtures.priceList(
        SalesFixtures.entry("p2", "couples", 6, 1, 70000, 3),
        SalesFixtures.entry("p1", "personal", 12, 2, 108000),
        SalesFixtures.entry("p3", "personal", 1, 1, 15000),
    )

    @Before fun clean() = Feedback.clear()

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()
    private fun count(tag: String) = rule.onAllNodesWithTag(tag).fetchSemanticsNodes().size
    private fun shown(text: String) = rule.onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isNotEmpty()
    private fun inRow(id: String, tag: String) = rule.onNode(hasTestTag(tag) and hasAnyAncestor(hasTestTag("price-row-$id")))

    private fun show(acting: ActingContext): PriceListModel {
        val model = PriceListModel(fake.api, acting)
        rule.setOmni { Column(Modifier.verticalScroll(rememberScrollState())) { PriceListTab(model, appScope()) } }
        rule.waitUntil(5_000) { exists("price-list") }
        return model
    }

    private fun item(kind: String, size: Int, level: Int) = hebrew(K.PRICES_ITEM, "kind" to hebrew(kind), "size" to size, "level" to level)
    private val personal = K.SALES_KIND_PERSONAL
    private val couples = K.SALES_KIND_COUPLES

    private fun type(tag: String, text: String) = rule.onNodeWithTag(tag).performScrollTo().performTextInput(text)
    private fun tap(tag: String) = rule.onNodeWithTag(tag).performScrollTo().performClick()

    // ---- list and gates ----

    @Test fun `a receptionist sees the live entries grouped and sorted and no edit buttons`() {
        fake.on("GET", PRICES, three)
        show(SalesFixtures.receptionist(fake))
        rule.waitUntil(5_000) { exists("price-row-p1") }
        val order = listOf("p3", "p1", "p2").map { rule.onNodeWithTag("price-row-$it").getUnclippedBoundsInRoot().top.value }
        assertTrue("personal by size first, then couples", order == order.sorted())
        rule.onNode(hasText(item(personal, 12, 2)) and hasAnyAncestor(hasTestTag("price-row-p1"))).assertExists()
        rule.onNode(hasText(formatNis(108000, Lang.he)) and hasAnyAncestor(hasTestTag("price-row-p1"))).assertExists()
        for (tag in listOf("price-add", "price-change", "price-retire")) assertFalse("$tag is for price_list.edit", exists(tag))
    }

    @Test fun `a chain admin sees add, and change and retire on every row`() {
        fake.on("GET", PRICES, three)
        show(SalesFixtures.chainAdmin(fake))
        rule.waitUntil(5_000) { exists("price-row-p1") }
        assertEquals(1, count("price-add"))
        assertEquals(3, count("price-change"))
        rule.onAllNodes(hasTestTag("price-change"))[0].assertContentDescriptionEquals(hebrew(K.PRICES_CHANGE))
        assertFalse(rule.onAllNodes(hasTestTag("price-change"))[0].fetchSemanticsNode().config.contains(androidx.compose.ui.semantics.SemanticsProperties.Text))
        assertEquals(3, count("price-retire"))
    }

    @Test fun `an empty list says so and a failed read shows the error with a retry`() {
        var fail = true
        fake.on("GET", PRICES) { if (fail) Answer.problem(500, "INTERNAL") else SalesFixtures.priceList() }
        show(SalesFixtures.chainAdmin(fake))
        rule.waitUntil(5_000) { exists("price-error") && exists("price-retry") }
        assertFalse("no Add before the list has been read", exists("price-add"))
        fail = false
        rule.onNodeWithTag("price-retry").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("price-empty") }
        assertFalse(exists("price-error"))
        assertTrue(exists("price-add"))
    }

    // ---- change ----

    private fun openChange(id: String = "p1") {
        rule.waitUntil(5_000) { exists("price-row-$id") }
        inRow(id, "price-change").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("price-dialog") }
    }

    @Test fun `Continue shows old and new, Confirm sends the body, announces the change and reads the list again`() {
        fake.on("GET", PRICES, three)
        fake.on("PATCH", "$PRICES/p1", Answer.ok(SalesFixtures.entry("p1", "personal", 12, 2, 120000, 2)))
        show(SalesFixtures.chainAdmin(fake))
        openChange()
        assertTrue("the item is named", shown(item(personal, 12, 2)))
        type("price-price", "1,200")
        type("price-reason", "  Annual review ")
        tap("price-next")
        rule.waitUntil(5_000) { exists("price-summary") }
        val summary = hebrew(K.PRICES_CONFIRM_CHANGE, "item" to item(personal, 12, 2), "old" to formatNis(108000, Lang.he), "new" to formatNis(120000, Lang.he))
        rule.onNodeWithTag("price-summary").assertTextContains(summary)
        assertEquals(0, fake.requestsTo("PATCH", "$PRICES/p1").size)
        tap("price-confirm")
        rule.waitUntil(5_000) { !exists("price-dialog") }
        assertTrue(fake.requestsTo("PATCH", "$PRICES/p1").single().body.contains("\"reason\":\"Annual review\""))
        assertEquals(K.FEEDBACK_PRICE_CHANGED, Feedback.message.value)
        rule.waitUntil(5_000) { fake.requestsTo("GET", PRICES).size == 2 }
    }

    @Test fun `abc and a blank reason are refused on the form with their lines and nothing is sent`() {
        fake.on("GET", PRICES, three)
        show(SalesFixtures.chainAdmin(fake))
        openChange()
        type("price-price", "abc")
        type("price-reason", "Annual review")
        tap("price-next")
        rule.waitUntil(5_000) { shown(hebrew(K.PRICES_PRICE_INVALID)) }
        assertFalse(exists("price-summary"))
        assertEquals(0, fake.requestsTo("PATCH", "$PRICES/p1").size)
    }

    @Test fun `a blank reason shows its line`() {
        fake.on("GET", PRICES, three)
        show(SalesFixtures.chainAdmin(fake))
        openChange()
        type("price-price", "1200")
        tap("price-next")
        rule.waitUntil(5_000) { shown(hebrew(K.PRICES_REASON_REQUIRED)) }
        assertFalse(exists("price-summary"))
    }

    @Test fun `on VERSION_CONFLICT the window shows the winner as old and Confirm stays on`() {
        fake.on("GET", PRICES, three, SalesFixtures.priceList(SalesFixtures.entry("p1", "personal", 12, 2, 110000, 2)))
        fake.on("PATCH", "$PRICES/p1", Answer.problem(409, "VERSION_CONFLICT"))
        show(SalesFixtures.chainAdmin(fake))
        openChange()
        type("price-price", "1200")
        type("price-reason", "Annual review")
        tap("price-next")
        rule.waitUntil(5_000) { exists("price-summary") }
        tap("price-confirm")
        rule.waitUntil(5_000) { exists("price-error") }
        rule.waitUntil(5_000) { shown(formatNis(110000, Lang.he)) }
        assertFalse("the loser no longer sees the old price", shown(formatNis(108000, Lang.he)))
        rule.onNodeWithTag("price-confirm").assertIsEnabled()
    }

    @Test fun `on VERSION_CONFLICT with the entry gone Confirm turns off`() {
        fake.on("GET", PRICES, three, SalesFixtures.priceList(SalesFixtures.entry("p2", "couples", 6, 1, 70000, 3)))
        fake.on("PATCH", "$PRICES/p1", Answer.problem(409, "VERSION_CONFLICT"))
        show(SalesFixtures.chainAdmin(fake))
        openChange()
        type("price-price", "1200")
        type("price-reason", "Annual review")
        tap("price-next")
        tap("price-confirm")
        rule.waitUntil(5_000) { shown(retiredText) && !isEnabled("price-confirm") }
        rule.onNodeWithTag("price-confirm").assertIsNotEnabled()
        assertEquals(1, fake.requestsTo("PATCH", "$PRICES/p1").size)
    }

    private val retiredText = Strings.errorMessage("PRICE_RETIRED", StringContext(Lang.he, Form.slash))!!

    private fun isEnabled(tag: String) = runCatching { rule.onNodeWithTag(tag).assertIsEnabled() }.isSuccess

    // ---- retire ----

    @Test fun `retire asks for a reason, then names the entry and sends reason and version`() {
        fake.on("GET", PRICES, three)
        fake.on("POST", "$PRICES/p1/retire", Answer.ok(SalesFixtures.entry("p1", "personal", 12, 2, 108000, 2)))
        show(SalesFixtures.chainAdmin(fake))
        rule.waitUntil(5_000) { exists("price-row-p1") }
        inRow("p1", "price-retire").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("price-dialog") }
        assertFalse("retire has no price field", exists("price-price"))
        tap("price-next")
        rule.waitUntil(5_000) { shown(hebrew(K.PRICES_REASON_REQUIRED)) }
        type("price-reason", "Discontinued")
        tap("price-next")
        rule.waitUntil(5_000) { exists("price-summary") }
        rule.onNodeWithTag("price-summary").assertTextContains(hebrew(K.PRICES_CONFIRM_RETIRE, "item" to item(personal, 12, 2)))
        tap("price-confirm")
        rule.waitUntil(5_000) { !exists("price-dialog") }
        val sent = fake.requestsTo("POST", "$PRICES/p1/retire").single().body
        assertTrue(sent.contains("\"reason\":\"Discontinued\"") && sent.contains("\"expected_version\":1"))
        assertEquals(K.FEEDBACK_PRICE_RETIRED, Feedback.message.value)
    }

    // ---- add ----

    @Test fun `add offers kind, sizes 1 6 12 24 48 and levels 1 to 9, defaulting to personal, 1, 1`() {
        fake.on("GET", PRICES, three)
        show(SalesFixtures.chainAdmin(fake))
        rule.waitUntil(5_000) { exists("price-add") }
        tap("price-add")
        rule.waitUntil(5_000) { exists("price-dialog") }
        for (k in listOf("personal", "couples")) assertTrue(exists("price-kind-$k"))
        for (s in listOf(1, 6, 12, 24, 48)) assertTrue(exists("price-size-$s"))
        assertFalse(exists("price-size-7"))
        for (l in 1..9) assertTrue(exists("price-level-$l"))
        assertFalse(exists("price-level-10"))
        assertTrue(exists("price-price"))
        rule.onNodeWithTag("price-kind-personal").assertIsSelected()
        rule.onNodeWithTag("price-size-1").assertIsSelected()
        rule.onNodeWithTag("price-level-1").assertIsSelected()
    }

    @Test fun `a live triple shows the hint and keeps Continue off, a free one clears it`() {
        fake.on("GET", PRICES, three)
        show(SalesFixtures.chainAdmin(fake))
        rule.waitUntil(5_000) { exists("price-add") }
        tap("price-add")
        rule.waitUntil(5_000) { exists("price-dialog") }
        tap("price-size-12")
        tap("price-level-2") // p1 is live: personal, 12, level 2
        rule.waitUntil(5_000) { shown(hebrew(K.PRICES_TAKEN_HINT)) }
        rule.onNodeWithTag("price-next").assertIsNotEnabled()
        tap("price-level-3")
        rule.waitUntil(5_000) { !shown(hebrew(K.PRICES_TAKEN_HINT)) }
        rule.onNodeWithTag("price-next").assertIsEnabled()
    }

    @Test fun `Continue shows the new entry and Confirm sends it`() {
        fake.on("GET", PRICES, three)
        fake.on("POST", PRICES, Answer.ok(SalesFixtures.entry("p9", "couples", 12, 3, 250000)))
        show(SalesFixtures.chainAdmin(fake))
        rule.waitUntil(5_000) { exists("price-add") }
        tap("price-add")
        rule.waitUntil(5_000) { exists("price-dialog") }
        tap("price-kind-couples")
        tap("price-size-12")
        tap("price-level-3")
        type("price-price", "2500")
        type("price-reason", "New offer")
        tap("price-next")
        rule.waitUntil(5_000) { exists("price-summary") }
        rule.onNodeWithTag("price-summary").assertTextContains(hebrew(K.PRICES_CONFIRM_ADD, "item" to item(couples, 12, 3), "price" to formatNis(250000, Lang.he)))
        tap("price-confirm")
        rule.waitUntil(5_000) { !exists("price-dialog") }
        assertEquals(K.FEEDBACK_PRICE_ADDED, Feedback.message.value)
        assertTrue(fake.requestsTo("POST", PRICES).single().body.contains("\"price_minor\":250000"))
    }

    @Test fun `PRICE_TAKEN returns to the form with the error and the hint`() {
        val taken = SalesFixtures.priceList(
            SalesFixtures.entry("p1", "personal", 12, 2, 108000),
            SalesFixtures.entry("p9", "couples", 12, 3, 250000),
        )
        fake.on("GET", PRICES, three, taken)
        fake.on("POST", PRICES, Answer.problem(409, "PRICE_TAKEN"))
        show(SalesFixtures.chainAdmin(fake))
        rule.waitUntil(5_000) { exists("price-add") }
        tap("price-add")
        rule.waitUntil(5_000) { exists("price-dialog") }
        tap("price-kind-couples")
        tap("price-size-12")
        tap("price-level-3")
        type("price-price", "2500")
        type("price-reason", "New offer")
        tap("price-next")
        tap("price-confirm")
        rule.waitUntil(5_000) { exists("price-error") && exists("price-reason") }
        rule.waitUntil(5_000) { shown(hebrew(K.PRICES_TAKEN_HINT)) }
        assertFalse(exists("price-confirm"))
        rule.onNodeWithTag("price-next").assertIsNotEnabled()
    }

    @Test fun `a dropped connection and a second press send the same key and the same body`() {
        fake.on("GET", PRICES, three)
        fake.on("POST", PRICES, Answer.NetworkFailure, Answer.ok(SalesFixtures.entry("p9", "couples", 12, 3, 250000)))
        show(SalesFixtures.chainAdmin(fake))
        rule.waitUntil(5_000) { exists("price-add") }
        tap("price-add")
        rule.waitUntil(5_000) { exists("price-dialog") }
        tap("price-kind-couples")
        tap("price-size-12")
        tap("price-level-3")
        type("price-price", "2500")
        type("price-reason", "New offer")
        tap("price-next")
        tap("price-confirm")
        rule.waitUntil(5_000) { exists("price-error") }
        tap("price-confirm")
        rule.waitUntil(5_000) { !exists("price-dialog") }
        val sent = fake.requestsTo("POST", PRICES)
        assertEquals(2, sent.size)
        assertEquals(sent[0].body, sent[1].body)
        assertEquals(sent[0].headers["idempotency-key"], sent[1].headers["idempotency-key"])
    }

    @Test fun `a change stars the price and the reason, not the fixed entry`() {
        fake.on("GET", PRICES, three)
        show(SalesFixtures.chainAdmin(fake))
        openChange()
        rule.onNodeWithTag("price-price", useUnmergedTree = true).assertStarred()
        rule.onNodeWithTag("price-reason", useUnmergedTree = true).assertStarred()
        rule.onNodeWithTag("price-item", useUnmergedTree = true).assertNotStarred()
    }

    @Test fun `a retire stars the reason only`() {
        fake.on("GET", PRICES, three)
        show(SalesFixtures.chainAdmin(fake))
        rule.waitUntil(5_000) { exists("price-row-p1") }
        inRow("p1", "price-retire").performScrollTo().performClick()
        rule.waitUntil(5_000) { exists("price-dialog") }
        rule.onNodeWithTag("price-reason", useUnmergedTree = true).assertStarred()
        assertFalse(exists("price-price"))
    }

    @Test fun `an add stars the price and the reason, and not the kind with its default`() {
        fake.on("GET", PRICES, three)
        show(SalesFixtures.chainAdmin(fake))
        rule.waitUntil(5_000) { exists("price-add") }
        tap("price-add")
        rule.waitUntil(5_000) { exists("price-dialog") }
        rule.onNodeWithTag("price-price", useUnmergedTree = true).assertStarred()
        rule.onNodeWithTag("price-reason", useUnmergedTree = true).assertStarred()
        rule.onNodeWithTag("price-kind-personal", useUnmergedTree = true).assertNotStarred()
    }
}
