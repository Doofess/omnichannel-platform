package dev.omni.pilot.activity

import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import dev.omni.pilot.activity.ActivityFixtures.COUNT
import dev.omni.pilot.activity.ActivityFixtures.count
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import dev.omni.pilot.ui.theme.Tokens
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class ActivityCountTest {
    @get:Rule val rule = createComposeRule()
    private val fake = FakeApi()

    @Test fun `the count is read per acting role and keeps the last value when a read fails`() = runBlocking {
        fake.on("GET", COUNT, count(3), Answer.problem(500, "INTERNAL"))
        val c = ActivityCount(fake.api, "b1", ActingRole.trainer)
        assertEquals(0, c.count.value)
        c.refresh()
        assertEquals(3, c.count.value)
        assertEquals("trainer", fake.requestsTo("GET", COUNT).single().headers["x-acting-role"])
        c.refresh()
        assertEquals(3, c.count.value)
    }

    @Test fun `the badge text is 1 to 99, then 99+, and nothing at 0`() {
        assertNull(badgeText(0))
        assertNull(badgeText(-1))
        assertEquals("1", badgeText(1))
        assertEquals("99", badgeText(99))
        assertEquals("99+", badgeText(100))
    }

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().isNotEmpty()

    @Test fun `the badge reads 99+ at 100, is hidden at 0, is red and is spoken as unread`() {
        var n by androidx.compose.runtime.mutableStateOf(100)
        rule.setOmni { ActivityTabIcon(n) }
        val node = rule.onNodeWithTag("activity-badge", useUnmergedTree = true).fetchSemanticsNode()
        assertEquals("99+", node.config.getOrNull(SemanticsProperties.Text)?.joinToString("") { it.text })
        val c = Tokens.light
        assertEquals(c.danger, node.config.getOrNull(ActivityBadgeContainer))
        assertEquals(androidx.compose.ui.graphics.Color.White, node.config.getOrNull(ActivityBadgeContent))
        val spoken = rule.onNodeWithTag("tab-icon-activity", useUnmergedTree = true).fetchSemanticsNode().config.getOrNull(SemanticsProperties.ContentDescription)
        assertTrue(spoken.toString(), spoken?.joinToString("")?.contains(hebrew(K.SHELL_UNREAD, "n" to "99+")) == true)
        rule.runOnUiThread { n = 0 }
        rule.waitForIdle()
        assertTrue("hidden at 0", !exists("activity-badge"))
    }
}
