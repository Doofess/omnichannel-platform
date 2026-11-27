package dev.omni.pilot.activity

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.unit.dp
import dev.omni.pilot.ui.LocalBottomInset
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import dev.omni.pilot.activity.ActivityFixtures.COUNT
import dev.omni.pilot.activity.ActivityFixtures.NOTICES
import dev.omni.pilot.activity.ActivityFixtures.PATH
import dev.omni.pilot.activity.ActivityFixtures.count
import dev.omni.pilot.activity.ActivityFixtures.notice
import dev.omni.pilot.activity.ActivityFixtures.page
import dev.omni.pilot.activity.ActivityFixtures.request
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.Me
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.requests.RequestFixtures
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.appScope
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import java.time.Instant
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
class ActivityScreenTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()

    // 2026-11-03 10:00 in Jerusalem (UTC+2).
    private val now = Instant.parse("2026-11-03T08:00:00Z")
    private val managerMe = RequestFixtures.me(
        ActingRole.manager, "s1",
        "requests.decide_free_workout", "requests.decide_no_charge", "credits.grant_free_workout", "credits.cancel_no_charge",
    )
    private val opened = mutableListOf<String>()
    private val openedRequests = mutableListOf<String>()

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
    private fun shown(text: String) = rule.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()

    private fun show(items: List<String>, role: ActingRole = ActingRole.manager, me: Me = managerMe): ActivityModel {
        fake.on("GET", PATH, page(items))
        fake.on("GET", COUNT, count(0))
        val model = ActivityModel(fake.api, ActingContext(fake.api, "b1", role, me), ActivityCount(fake.api, "b1", role)) { now }
        rule.setOmni {
            ActivityScreen(model, onOpenNotice = { opened += it }, onOpenRequest = { openedRequests += it }, scope = appScope(), now = { now })
        }
        rule.waitUntil(5_000) { exists("activity-list") && model.state.value.loaded }
        rule.waitForIdle()
        return model
    }

    @Test fun `a manager has All, Unread and Requests chips, All selected first`() {
        show(emptyList())
        assertTrue(exists("activity-chip-all") && exists("activity-chip-unread") && exists("activity-chip-requests"))
        assertTrue(shown(hebrew(K.ACTIVITY_FILTER_ALL)) && shown(hebrew(K.ACTIVITY_FILTER_UNREAD)) && shown(hebrew(K.REQUESTS_TITLE)))
        assertTrue(shown(hebrew(K.ACTIVITY_EMPTY)))
    }

    @Test fun `a member has no Requests chip`() {
        show(emptyList(), ActingRole.member, MemberFixtures.me)
        assertTrue(exists("activity-chip-all") && exists("activity-chip-unread"))
        assertFalse(exists("activity-chip-requests"))
    }

    @Test fun `a role with no request power has no Requests chip`() {
        val me = RequestFixtures.me(ActingRole.receptionist, "s5")
        show(emptyList(), ActingRole.receptionist, me)
        assertFalse(exists("activity-chip-requests"))
    }

    @Test fun `a chip reads the feed again with its filter, and an empty list says why`() {
        val m = show(listOf(notice("n1")))
        fake.on("GET", PATH, page(emptyList()))
        rule.onNodeWithTag("activity-chip-unread").performClick()
        rule.waitUntil(5_000) { m.state.value.filter == ActivityFilter.Unread && m.state.value.loaded }
        rule.waitUntil(5_000) { shown(hebrew(K.ACTIVITY_EMPTY_UNREAD)) }
        assertTrue(fake.requestsTo("GET", PATH).last().query.contains("filter=unread"))
        rule.onNodeWithTag("activity-chip-requests").performClick()
        rule.waitUntil(5_000) { shown(hebrew(K.ACTIVITY_EMPTY_REQUESTS)) }
    }

    @Test fun `rows are grouped by their Jerusalem day with Today, Yesterday and a date`() {
        show(
            listOf(
                // 00:30 in Jerusalem on the 3rd: still today, though the instant is on the 2nd in UTC.
                notice("n1", at = "2026-11-02T22:30:00Z"),
                notice("n2", at = "2026-11-02T10:00:00Z"),
                notice("n3", at = "2026-10-30T10:00:00Z"),
            ),
        )
        assertTrue(exists("activity-day-2026-11-03") && exists("activity-day-2026-11-02") && exists("activity-day-2026-10-30"))
        rule.onNodeWithTag("activity-day-2026-11-03").assertTextEqualsAny(hebrew(K.ACTIVITY_DAY_TODAY))
        rule.onNodeWithTag("activity-day-2026-11-02").assertTextEqualsAny(hebrew(K.ACTIVITY_DAY_YESTERDAY))
        val older = rule.onNodeWithTag("activity-day-2026-10-30").fetchSemanticsNode().config[androidx.compose.ui.semantics.SemanticsProperties.Text].joinToString("") { it.text }
        assertTrue(older, older != hebrew(K.ACTIVITY_DAY_TODAY) && older != hebrew(K.ACTIVITY_DAY_YESTERDAY) && older.isNotBlank())
    }

    private fun androidx.compose.ui.test.SemanticsNodeInteraction.assertTextEqualsAny(expected: String) {
        val text = fetchSemanticsNode().config[androidx.compose.ui.semantics.SemanticsProperties.Text].joinToString("") { it.text }
        assertEquals(expected, text)
    }

    @Test fun `an open request the role may decide shows round approve and reject, a decided one is the compact row`() {
        show(
            listOf(
                request("r1", at = "2026-11-03T07:00:00Z"),
                request("r2", at = "2026-11-03T06:00:00Z", state = "approved"),
            ),
        )
        assertEquals(1, rule.onAllNodes(hasTestTag("request-card")).fetchSemanticsNodes().size)
        assertEquals(1, rule.onAllNodes(hasTestTag("request-approve")).fetchSemanticsNodes().size)
        assertEquals(1, rule.onAllNodes(hasTestTag("request-row")).fetchSemanticsNodes().size)
        rule.onNodeWithTag("request-row").performClick()
        assertEquals(listOf("r2"), openedRequests)
    }

    @Test fun `an open request that is the viewer's own has no round buttons`() {
        show(listOf(request("r1", by = "s1")))
        assertTrue(exists("request-card"))
        assertFalse(exists("request-approve"))
    }

    @Test fun `tapping a notice and an open request card opens them`() {
        show(listOf(notice("n1", at = "2026-11-03T07:30:00Z"), request("r1", at = "2026-11-03T07:00:00Z")))
        rule.onNodeWithTag("inbox-item-n1").performClick()
        assertEquals(listOf("n1"), opened)
        rule.onNodeWithTag("request-card").performClick()
        assertEquals(listOf("r1"), openedRequests)
    }

    @Test fun `the unread marker shows on an unread notice and on a request with unread notices only`() {
        show(
            listOf(
                notice("n1", at = "2026-11-03T07:50:00Z"),
                notice("n2", at = "2026-11-03T07:40:00Z", read = true),
                request("r1", at = "2026-11-03T07:30:00Z", noticeIds = listOf("x1")),
                request("r2", at = "2026-11-03T07:20:00Z", by = "s1"),
            ),
        )
        assertTrue(exists("activity-unread-n1"))
        assertFalse(exists("activity-unread-n2"))
        assertTrue(exists("activity-unread-r1"))
        assertFalse(exists("activity-unread-r2"))
    }

    @Test fun `a request row opened marks its notices read through the model`() {
        fake.on("POST", "$NOTICES/x1/read", dev.omni.pilot.testing.Answer.ok("""{"id":"x1","read_at":"2026-11-03T08:01:00Z"}"""))
        show(listOf(request("r1", noticeIds = listOf("x1"))))
        rule.onNodeWithTag("request-card").performClick()
        rule.waitUntil(5_000) { !exists("activity-unread-r1") }
        assertEquals(1, fake.requestsTo("POST", "$NOTICES/x1/read").size)
        assertEquals(listOf("r1"), openedRequests)
    }

    @Test fun `a request row opened marks its notices read even after the list has left the screen`() {
        fake.on("POST", "$NOTICES/x1/read", dev.omni.pilot.testing.Answer.ok("""{"id":"x1","read_at":"2026-11-03T08:01:00Z"}"""))
        fake.on("GET", PATH, page(listOf(request("r1", noticeIds = listOf("x1")))))
        fake.on("GET", COUNT, count(0))
        val model = ActivityModel(fake.api, ActingContext(fake.api, "b1", ActingRole.manager, managerMe), ActivityCount(fake.api, "b1", ActingRole.manager)) { now }
        var shown by mutableStateOf(true)
        rule.setOmni {
            if (shown) {
                ActivityScreen(model, onOpenNotice = {}, onOpenRequest = { shown = false }, scope = appScope(), now = { now })
            }
        }
        rule.waitUntil(5_000) { exists("activity-list") && model.state.value.loaded }
        rule.waitForIdle()
        val hold = fake.hold("POST", "$NOTICES/x1/read")
        rule.onNodeWithTag("request-card").performClick()
        rule.waitUntil(5_000) { hold.isReached && !exists("activity") }
        val countReads = fake.requestsTo("GET", COUNT).size
        hold.release()
        rule.waitUntil(5_000) { fake.requestsTo("GET", COUNT).size > countReads }
        assertTrue(model.state.value.items.first { it.id == "r1" }.notice_ids.isEmpty())
    }

    @Test fun `showing the list reads the count again`() {
        show(emptyList())
        // The count is read right after the list, so it may land a moment after the list shows.
        rule.waitUntil(5_000) { fake.requestsTo("GET", COUNT).isNotEmpty() }
        assertTrue(fake.requestsTo("GET", COUNT).isNotEmpty())
    }

    @Test fun `the last row can scroll fully above the bottom bar`() {
        fake.on("GET", PATH, page((1..12).map { notice("n$it", at = "2026-11-03T07:${"%02d".format(59 - it)}:00Z") }))
        fake.on("GET", COUNT, count(0))
        val model = ActivityModel(fake.api, ActingContext(fake.api, "b1", ActingRole.member, MemberFixtures.me), ActivityCount(fake.api, "b1", ActingRole.member)) { now }
        val bar = 80.dp
        rule.setOmni { CompositionLocalProvider(LocalBottomInset provides bar) { ActivityScreen(model, onOpenNotice = {}, onOpenRequest = {}, scope = appScope(), now = { now }) } }
        rule.waitUntil(5_000) { exists("inbox-item-n1") }
        rule.onNodeWithTag("activity-list").performScrollToNode(hasTestTag("inbox-item-n12"))
        rule.waitForIdle()
        rule.onNodeWithTag("activity-list").performTouchInput { swipeUp() }
        rule.waitForIdle()
        val root = rule.onNodeWithTag("activity").getBoundsInRoot()
        val last = rule.onNodeWithTag("inbox-item-n12").getBoundsInRoot()
        assertTrue("last row bottom ${last.bottom} must be above ${root.bottom - bar}", last.bottom <= root.bottom - bar + 0.5.dp)
    }

    @Test fun `the title has the bell icon beside it`() {
        show(emptyList())
        rule.onNodeWithTag("title-icon", useUnmergedTree = true).assertExists()
        assertTrue(shown(hebrew(K.ACTIVITY_TITLE)))
    }
}
