package dev.omni.pilot.inbox

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.setOmni
import dev.omni.pilot.ui.LocalBottomInset
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w360dp-h640dp")
class InboxScreenTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()

    private fun item(i: Int) =
        """{"id":"n$i","kind":"appointment","title":"t$i","body":"b$i","target":{"kind":"appointment","id":"a$i"},""" +
            """"created_at":"2026-10-29T10:00:00Z","read_at":null}"""

    @Test fun `the last inbox item can scroll fully above the bottom bar`() {
        val items = (1..12).joinToString(",") { item(it) }
        fake.on(
            "GET", "/branches/b1/me/notifications",
            Answer.Reply(200, """{"data":[$items],"page":{"next_cursor":null,"has_more":false,"as_of":"2026-10-29T10:00:00Z"},"request_id":"r"}"""),
        )
        val vm = InboxViewModel(fake.api, "b1", ActingRole.member)
        val bar = 80.dp
        rule.setOmni { CompositionLocalProvider(LocalBottomInset provides bar) { InboxScreen(vm, onOpen = {}) } }
        rule.waitUntil(5_000) { rule.onAllNodesWithTagExists("inbox-item-n1") }
        // Bring the last item into the composition, then fling to the end of the list.
        rule.onNodeWithTag("inbox-list").performScrollToNode(hasTestTag("inbox-item-n12"))
        rule.waitForIdle()
        rule.onNodeWithTag("inbox-list").performTouchInput { swipeUp() }
        rule.waitForIdle()
        val root = rule.onNodeWithTag("inbox").getBoundsInRoot()
        val last = rule.onNodeWithTag("inbox-item-n12").getBoundsInRoot()
        assertTrue("last item bottom ${last.bottom} must be above ${root.bottom - bar}", last.bottom <= root.bottom - bar + 0.5.dp)
    }

    @Test fun `the Notices title has the Notices icon beside it`() {
        fake.on(
            "GET", "/branches/b1/me/notifications",
            Answer.Reply(200, """{"data":[],"page":{"next_cursor":null,"has_more":false,"as_of":"2026-10-29T10:00:00Z"},"request_id":"r"}"""),
        )
        rule.setOmni { InboxScreen(InboxViewModel(fake.api, "b1", ActingRole.member), onOpen = {}) }
        rule.waitForIdle()
        rule.onNodeWithTag("title-icon", useUnmergedTree = true).assertExists()
    }

    private fun androidx.compose.ui.test.junit4.ComposeContentTestRule.onAllNodesWithTagExists(tag: String) =
        onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()
}
