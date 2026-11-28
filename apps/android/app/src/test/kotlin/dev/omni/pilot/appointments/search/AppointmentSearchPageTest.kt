package dev.omni.pilot.appointments.search

import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.search.SearchFixtures.PATH
import dev.omni.pilot.appointments.search.SearchFixtures.appointmentHit
import dev.omni.pilot.appointments.search.SearchFixtures.page
import dev.omni.pilot.appointments.search.SearchFixtures.tourHit
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h2000dp")
class AppointmentSearchPageTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    private fun vm() =
        AppointmentSearchViewModel(fake.api, ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meStaff(ActingRole.manager)), debounceMs = 0)

    private fun show(
        v: AppointmentSearchViewModel,
        opened: MutableList<String> = mutableListOf(),
        closed: MutableList<Boolean> = mutableListOf(),
        bar: androidx.compose.ui.unit.Dp = 0.dp,
    ) {
        rule.setOmni {
            androidx.compose.runtime.CompositionLocalProvider(dev.omni.pilot.ui.LocalBottomInset provides bar) {
                AppointmentSearchPage(v, ActingRole.manager, onOpen = { opened += "a:$it" }, onOpenTour = { opened += "t:$it" }, onClose = { closed += true })
            }
        }
    }

    @Test @Config(sdk = [35], qualifiers = "w400dp-h600dp")
    fun `the last results and Load more end above the floating bottom bar`() {
        fake.on(
            "GET", PATH,
            page(List(14) { appointmentHit("r$it", true, "2026-11-02T07:00:00Z", "2026-11-02T08:00:00Z") }, "c2"),
        )
        val v = vm()
        runBlocking { v.setQuery("da") }
        show(v, bar = 80.dp)
        rule.waitUntil(5_000) { exists("appt-row-r0") }
        rule.onNodeWithTag("search-results").performScrollToNode(hasTestTag("search-load-more"))
        // The scroll above stops when Load more shows at the edge; swipe on to the very end of the list.
        repeat(3) { rule.onNodeWithTag("search-results").performTouchInput { swipeUp() } }
        rule.waitForIdle()
        val rootBottom = rule.onRoot().getBoundsInRoot().bottom
        val loadMoreBottom = rule.onNodeWithTag("search-load-more").getBoundsInRoot().bottom
        assertTrue("Load more ends at $loadMoreBottom, the bar starts at ${rootBottom - 80.dp}", loadMoreBottom <= rootBottom - 80.dp)
    }

    @Test fun `a recreated page with a typed term shows its results`() {
        fake.on("GET", PATH, page(listOf(appointmentHit("a1"))))
        val first = vm()
        val current = androidx.compose.runtime.mutableStateOf(first)
        val tester = androidx.compose.ui.test.junit4.StateRestorationTester(rule)
        tester.setContent {
            dev.omni.pilot.ui.theme.OmniTheme(dev.omni.pilot.ui.theme.ThemePreference.light, androidx.compose.ui.unit.LayoutDirection.Ltr) {
                AppointmentSearchPage(current.value, ActingRole.manager, onOpen = {}, onOpenTour = {}, onClose = {})
            }
        }
        rule.onNodeWithTag("search-field").performTextInput("da")
        rule.waitUntil(5_000) { exists("appt-row-a1") }
        // The activity is recreated: the field's text comes back, but the model is a new one that has answered nothing.
        val fresh = vm()
        current.value = fresh
        tester.emulateSavedInstanceStateRestore()
        rule.waitUntil(5_000) { exists("appt-row-a1") }
        assertEquals("da", fresh.state.value.query)
        assertTrue(fresh.state.value.searched)
    }

    @Test fun `the field is focused when the page opens`() {
        show(vm())
        rule.waitForIdle()
        rule.onNodeWithTag("search-field").assertIsFocused()
    }

    @Test fun `results show the Upcoming heading, then day headings, then rows, and the History heading where the past part starts`() {
        fake.on(
            "GET", PATH,
            page(
                listOf(
                    appointmentHit("a1", true, "2026-11-02T07:00:00Z", "2026-11-02T08:00:00Z"),
                    tourHit("t1", true, "2026-11-03T08:00:00Z", "2026-11-03T08:10:00Z"),
                    appointmentHit("a2", false, "2026-10-30T07:00:00Z", "2026-10-30T08:00:00Z"),
                    appointmentHit("a3", false, "2026-10-20T07:00:00Z", "2026-10-20T08:00:00Z"),
                ),
            ),
        )
        val v = vm()
        runBlocking { v.setQuery("da") }
        show(v)
        rule.waitUntil(5_000) { exists("appt-row-a1") }
        val order = listOf(
            "search-part-upcoming", "search-day-2026-11-02", "appt-row-a1", "search-day-2026-11-03", "tour-row-t1",
            "search-part-past", "search-day-2026-10-30", "appt-row-a2", "search-day-2026-10-20", "appt-row-a3",
        )
        val tops = order.map { tag -> tag to rule.onNodeWithTag(tag).fetchSemanticsNode().positionInRoot.y }
        assertEquals("top to bottom: " + tops, tops.sortedBy { it.second }.map { it.first }, order)
        rule.onNodeWithTag("search-part-upcoming").assertTextEquals(hebrew(K.APPOINTMENTS_UPCOMING))
        rule.onNodeWithTag("search-part-past").assertTextEquals(hebrew(K.APPOINTMENTS_HISTORY))
    }

    @Test fun `no results shows the empty line`() {
        fake.on("GET", PATH, page(emptyList()))
        val v = vm()
        runBlocking { v.setQuery("zz") }
        show(v)
        rule.waitUntil(5_000) { exists("search-empty") }
        rule.onNodeWithTag("search-empty").assertTextEquals(hebrew(K.APPOINTMENTS_SEARCH_EMPTY))
    }

    @Test fun `the clear button empties the field and shows only when there is text`() {
        fake.on("GET", PATH, page(listOf(appointmentHit("a1"))))
        val v = vm()
        show(v)
        rule.waitForIdle()
        assertTrue(!exists("search-clear"))
        rule.onNodeWithTag("search-field").performTextInput("da")
        rule.waitUntil(5_000) { exists("search-clear") && exists("appt-row-a1") }
        rule.onNodeWithTag("search-clear").performClick()
        rule.waitUntil(5_000) { !exists("search-clear") && !exists("appt-row-a1") }
        assertEquals("", v.state.value.query)
    }

    @Test fun `load more shows while a cursor remains and fetches the next page`() {
        fake.on("GET", PATH) { r -> if (dev.omni.pilot.appointments.member.MemberFixtures.query(r.query).containsKey("cursor")) page(listOf(appointmentHit("a2")), null) else page(listOf(appointmentHit("a1")), "c2") }
        val v = vm()
        runBlocking { v.setQuery("da") }
        show(v)
        rule.waitUntil(5_000) { exists("search-load-more") }
        rule.onNodeWithTag("search-load-more").performClick()
        rule.waitUntil(5_000) { exists("appt-row-a2") && !exists("search-load-more") }
    }

    @Test fun `tapping an appointment calls onOpen with its id, and a tour calls onOpenTour`() {
        fake.on("GET", PATH, page(listOf(appointmentHit("a1"), tourHit("t1"))))
        val v = vm()
        runBlocking { v.setQuery("da") }
        val opened = mutableListOf<String>()
        show(v, opened)
        rule.waitUntil(5_000) { exists("appt-row-a1") }
        rule.onNodeWithTag("appt-row-a1").performClick()
        rule.onNodeWithTag("tour-row-t1").performClick()
        assertEquals(listOf("a:a1", "t:t1"), opened)
    }

    @Test fun `the back arrow closes the page`() {
        val closed = mutableListOf<Boolean>()
        show(vm(), closed = closed)
        rule.onNodeWithTag("search-close").performClick()
        assertEquals(1, closed.size)
    }
}
