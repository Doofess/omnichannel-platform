package dev.omni.pilot.requests

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assertWidthIsEqualTo
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.style.ResolvedTextDirection
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.OmniJson
import dev.omni.pilot.api.model.CreditRequest
import dev.omni.pilot.api.model.Me
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.requests.RequestFixtures.BASE
import dev.omni.pilot.requests.RequestFixtures.json
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import java.time.Instant
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class RequestViewsTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()
    private val now = Instant.parse("2026-11-03T08:00:00Z")
    private val managerMe = RequestFixtures.me(
        ActingRole.manager, "s1",
        "requests.decide_free_workout", "requests.decide_no_charge", "credits.grant_free_workout", "credits.cancel_no_charge",
    )
    private val viceMe = RequestFixtures.me(ActingRole.vice_manager, "s2", "requests.decide_free_workout", "credits.grant_free_workout", "credits.request_no_charge")
    private val trainerMe = RequestFixtures.me(ActingRole.trainer, "s3", "credits.request_free_workout", "credits.request_no_charge")

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()
    private fun shown(text: String) = rule.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()

    private fun show(role: ActingRole, me: Me, open: List<String>, recent: List<String> = emptyList()): RequestsModel {
        fake.on("GET", BASE) { r ->
            when (r.query) {
                "state=open" -> RequestFixtures.list(*open.toTypedArray())
                "state=approved" -> RequestFixtures.list(*recent.toTypedArray())
                else -> RequestFixtures.list()
            }
        }
        val model = RequestsModel(fake.api, ActingContext(fake.api, "b1", role, me)) { now }
        runBlocking { model.refresh() }
        rule.setOmni { RequestsSection(model, appScope()) }
        rule.waitUntil(5_000) { exists("requests-section") }
        return model
    }

    @Test fun `the header shows the open count of rows this role can decide`() {
        show(ActingRole.manager, managerMe, listOf(json(id = "r1"), json(id = "r2", by = "s1", role = "manager")))
        assertTrue(shown(hebrew(K.REQUESTS_TITLE)))
        assertTrue(shown(hebrew(K.REQUESTS_OPEN_COUNT, "n" to 1)))
    }

    @Test fun `each card shows kind, member, who asked, age and reason`() {
        show(ActingRole.manager, managerMe, listOf(json(id = "r1", member = "Dana", byName = "Noa", reason = "birthday", createdAt = "2026-11-01T08:00:00Z")))
        assertTrue(shown(hebrew(K.REQUESTS_KIND_FREE)))
        assertTrue(shown("Dana"))
        assertTrue(shown(hebrew(K.REQUESTS_BY, "name" to "Noa")))
        assertTrue(shown(hebrew(K.REQUESTS_AGE_DAYS, "n" to 2)))
        assertTrue(shown("birthday"))
    }

    @Test fun `an empty open list says so`() {
        show(ActingRole.manager, managerMe, emptyList())
        assertTrue(shown(hebrew(K.REQUESTS_EMPTY)))
    }

    @Test fun `an own card shows Your request and no approve or reject`() {
        // Review Focus 2: a manager who filed it (as manager) can decide other rows but never this one.
        show(ActingRole.manager, managerMe, listOf(json(id = "r1", by = "s1", role = "manager")))
        assertTrue(shown(hebrew(K.REQUESTS_MINE)))
        assertFalse(exists("request-approve"))
        assertFalse(exists("request-reject"))
        assertFalse("manager lacks request power for its own filed kind", exists("request-withdraw"))
    }

    @Test fun `an own card in the filing role shows withdraw`() {
        show(ActingRole.trainer, trainerMe, listOf(json(id = "r1", by = "s3", role = "trainer")))
        assertTrue(shown(hebrew(K.REQUESTS_MINE)))
        assertTrue(exists("request-withdraw"))
        assertFalse(exists("request-approve"))
    }

    @Test fun `an own card filed in another role has no withdraw`() {
        show(ActingRole.trainer, trainerMe, listOf(json(id = "r1", by = "s3", role = "manager")))
        assertTrue(shown(hebrew(K.REQUESTS_MINE)))
        assertFalse(exists("request-withdraw"))
    }

    @Test fun `a vice manager's no-charge card shows no decision buttons`() {
        show(ActingRole.vice_manager, viceMe, listOf(json(id = "r1", kind = "no_charge_cancel")))
        assertTrue(shown(hebrew(K.REQUESTS_KIND_NO_CHARGE)))
        assertFalse(exists("request-approve"))
        assertFalse(exists("request-reject"))
    }

    @Test fun `recent decisions show read-only below the open ones`() {
        show(
            ActingRole.manager, managerMe, listOf(json(id = "r1")),
            listOf(json(id = "r9", state = "approved", decidedBy = "Maya", note = "fine", decidedAt = "2026-11-02T08:00:00Z")),
        )
        assertTrue(shown(hebrew(K.REQUESTS_RECENT)))
        assertTrue(shown(hebrew(K.REQUESTS_STATE_APPROVED)))
        assertTrue(shown(hebrew(K.REQUESTS_DECIDED_BY, "name" to "Maya")))
        assertTrue(shown("fine"))
        assertEquals("only the open card has buttons", 1, rule.onAllNodesWithTag("request-approve").fetchSemanticsNodes().size)
    }

    @Test fun `pressing approve opens the centred decision window naming the member`() {
        show(ActingRole.manager, managerMe, listOf(json(id = "r1", member = "Dana")))
        rule.onNodeWithTag("request-approve").performClick()
        rule.waitUntil(5_000) { exists("decide-dialog") }
        assertTrue(shown(hebrew(K.REQUESTS_APPROVE_FREE, "name" to "Dana")))
        assertTrue(exists("decide-confirm"))
        assertTrue("a free workout approval offers an expiry", exists("decide-expiry-no-expiry"))
    }

    @Test fun `confirming approve sends the decision and closes the window`() {
        fake.on("POST", "$BASE/r1/approve", Answer.ok(json(state = "approved", version = 2)))
        show(ActingRole.manager, managerMe, listOf(json(id = "r1", member = "Dana")))
        rule.onNodeWithTag("request-approve").performClick()
        rule.waitUntil(5_000) { exists("decide-dialog") }
        rule.onNodeWithTag("decide-confirm").performClick()
        rule.waitUntil(5_000) { !exists("decide-dialog") }
        assertEquals(1, fake.requestsTo("POST", "$BASE/r1/approve").size)
    }

    @Test fun `a window whose request closed shows the error and Confirm does nothing`() {
        fake.on("POST", "$BASE/r1/approve", Answer.problem(409, "REQUEST_CLOSED"))
        show(ActingRole.manager, managerMe, listOf(json(id = "r1", member = "Dana")))
        rule.onNodeWithTag("request-approve").performClick()
        rule.waitUntil(5_000) { exists("decide-dialog") }
        rule.onNodeWithTag("decide-confirm").performClick()
        rule.waitUntil(5_000) { exists("decide-error") }
        rule.onNodeWithTag("decide-confirm").performClick()
        rule.waitForIdle()
        assertEquals(1, fake.requestsTo("POST", "$BASE/r1/approve").size)
    }

    // The request opened from its notice.
    private fun screen(me: Me = managerMe, role: ActingRole = ActingRole.manager): RequestDetailModel {
        val vm = RequestDetailModel(fake.api, ActingContext(fake.api, "b1", role, me), "r1")
        rule.setOmni { RequestScreen(vm, appScope()) }
        return vm
    }

    @Test fun `a decided request opens read-only with its state, decider and note`() {
        // Review Focus 3.
        fake.on("GET", "$BASE/r1", Answer.ok(json(state = "approved", decidedBy = "Maya", note = "fine", decidedAt = "2026-11-02T08:00:00Z")))
        screen()
        rule.waitUntil(5_000) { shown(hebrew(K.REQUESTS_STATE_APPROVED)) }
        assertTrue(shown(hebrew(K.REQUESTS_DECIDED_BY, "name" to "Maya")))
        assertTrue(shown("fine"))
        assertFalse(exists("request-approve"))
        assertFalse(exists("request-reject"))
        assertFalse(exists("request-withdraw"))
    }

    @Test fun `an open request opened from its notice has the buttons its rules allow`() {
        fake.on("GET", "$BASE/r1", Answer.ok(json()))
        screen()
        rule.waitUntil(5_000) { exists("request-approve") }
        assertTrue(exists("request-reject"))
    }

    @Test fun `NOT_FOUND shows the request is not available and nothing else`() {
        fake.on("GET", "$BASE/r1", Answer.problem(404, "NOT_FOUND"))
        screen()
        rule.waitUntil(5_000) { shown(hebrew(K.REQUESTS_GONE)) }
        assertFalse(exists("request-card"))
    }

    @Test fun `there is no Back button, Android back is left to the host`() {
        fake.on("GET", "$BASE/r1", Answer.ok(json(state = "approved", decidedBy = "Maya", note = "fine", decidedAt = "2026-11-02T08:00:00Z")))
        screen()
        rule.waitUntil(5_000) { shown(hebrew(K.REQUESTS_STATE_APPROVED)) }
        rule.onNodeWithTag("request-back").assertDoesNotExist()
    }

    private fun SemanticsNodeInteraction.textLayout(): TextLayoutResult {
        val results = mutableListOf<TextLayoutResult>()
        fetchSemanticsNode().config[SemanticsActions.GetTextLayoutResult].action!!.invoke(results)
        return results.first()
    }

    /** The typed line under [tag], after checking that it is as wide as the card's inside (the card pads 12 dp a side). */
    private fun typedLine(tag: String): TextLayoutResult {
        val card = rule.onNodeWithTag("request-card", useUnmergedTree = true).getUnclippedBoundsInRoot()
        return rule.onNodeWithTag(tag, useUnmergedTree = true).assertWidthIsEqualTo(card.right - card.left - 24.dp).textLayout()
    }

    private fun decided(reason: String, note: String): CreditRequest =
        OmniJson.json.decodeFromString(
            CreditRequest.serializer(),
            json(id = "d3", state = "rejected", reason = reason, decidedBy = "Maya", note = note, decidedAt = "2026-11-02T08:00:00Z"),
        )

    private fun showCard(lang: Lang, request: CreditRequest) {
        val none = RequestPowers(decideFree = false, decideNoCharge = false, requestFree = false, requestNoCharge = false, giveFree = false, cancelNoCharge = false)
        rule.setOmni(lang) { RequestCard(request, ActingRole.manager, none, "s1", now, onAct = {}) }
    }

    // Typed text stays as written (S11, D519): its lines read in the direction of their own text, whatever the app's language,
    // and start at that direction's edge of the card, as on Windows. Compose's Text takes the direction from the text unasked;
    // the edge needs the line to be as wide as the card.
    @Test fun `a Hebrew reason and note in the English app read right to left from the right edge`() {
        showCard(Lang.en, decided(reason = "חידוש מנוי.", note = "לא בתקופה זו."))
        for (tag in listOf("request-reason", "request-note")) {
            val line = typedLine(tag)
            assertEquals(tag, ResolvedTextDirection.Rtl, line.getParagraphDirection(0))
            assertEquals(tag, line.size.width.toFloat(), line.getLineRight(0))
        }
    }

    // The direction comes from the first letter, not the first character: a number or a mark before it does not count,
    // as with `dir="auto"` on Windows.
    @Test fun `a Hebrew reason that starts with a number still reads right to left in the English app`() {
        showCard(Lang.en, decided(reason = "2 אימונים נוספים", note = "(לא בתקופה זו)"))
        for (tag in listOf("request-reason", "request-note")) {
            assertEquals(tag, ResolvedTextDirection.Rtl, typedLine(tag).getParagraphDirection(0))
        }
    }

    @Test fun `an English reason and note in the Hebrew app read left to right from the left edge`() {
        showCard(Lang.he, decided(reason = "Renewal offer.", note = "Not this month."))
        for (tag in listOf("request-reason", "request-note")) {
            val line = typedLine(tag)
            assertEquals(tag, ResolvedTextDirection.Ltr, line.getParagraphDirection(0))
            assertEquals(tag, 0f, line.getLineLeft(0))
        }
    }
}
