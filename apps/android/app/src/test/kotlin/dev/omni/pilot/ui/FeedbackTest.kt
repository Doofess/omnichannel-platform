package dev.omni.pilot.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.dp
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class FeedbackTest {
    @get:Rule val rule = createComposeRule()

    @After fun clean() = Feedback.clear()

    @Test fun `args and lines are shown in the current language`() {
        Feedback.show(K.MEMBER_COUPLES_LEFT, mapOf("n" to 4), listOf(FeedbackLine(K.APPOINTMENTS_WORKOUTS_LEFT, mapOf("n" to 7))))
        rule.setOmni(Lang.he) { FeedbackHost() }
        rule.onNodeWithTag("feedback").assertTextContains(hebrew(K.MEMBER_COUPLES_LEFT, "n" to 4), substring = true)
        rule.onNodeWithTag("feedback").assertTextContains(hebrew(K.APPOINTMENTS_WORKOUTS_LEFT, "n" to 7), substring = true)
    }

    @Test fun `the same note follows English`() {
        Feedback.show(K.MEMBER_COUPLES_LEFT, mapOf("n" to 4))
        rule.setOmni(Lang.en) { FeedbackHost() }
        rule.onNodeWithTag("feedback").assertTextContains("Couples sessions left: 4", substring = true)
    }

    @Test fun `the same note again within four seconds restarts the timer`() {
        rule.mainClock.autoAdvance = false
        rule.setOmni(Lang.en) { FeedbackHost() }
        Feedback.show(K.MEMBER_COUPLES_LEFT, mapOf("n" to 4))
        rule.mainClock.advanceTimeBy(3_000)
        rule.waitForIdle()
        Feedback.show(K.MEMBER_COUPLES_LEFT, mapOf("n" to 4))
        rule.mainClock.advanceTimeBy(3_000)
        rule.waitForIdle()
        rule.onNodeWithTag("feedback").assertExists()
        rule.mainClock.advanceTimeBy(1_500)
        rule.waitForIdle()
        rule.onNodeWithTag("feedback").assertDoesNotExist()
    }

    @Test fun `a note hosted at the bottom of a box sits at its bottom`() {
        Feedback.show(K.COMMON_LINK_UNAVAILABLE)
        rule.setOmni(Lang.en) {
            Box(Modifier.fillMaxSize().testTag("feedback-root")) { FeedbackHost(Modifier.align(Alignment.BottomCenter)) }
        }
        val root = rule.onNodeWithTag("feedback-root").fetchSemanticsNode().boundsInRoot
        val note = rule.onNodeWithTag("feedback").fetchSemanticsNode().boundsInRoot
        val eightDp = 8f * rule.density.density
        assertTrue("note bottom ${note.bottom} root bottom ${root.bottom}", note.bottom >= root.bottom - eightDp - 1f && note.bottom <= root.bottom + 1f)
        assertTrue("note top ${note.top} root top ${root.top}", note.top > root.top + root.height / 2)
    }

    @Test fun `a note at the bottom of an edge to edge box keeps clear of the system bars`() = keepsClearOfTheBars(Lang.en)

    // The bars are on the same physical sides in Hebrew: left stays left, right stays right.
    @Test fun `a note keeps clear of the system bars on their own sides in Hebrew`() = keepsClearOfTheBars(Lang.he)

    private fun keepsClearOfTheBars(lang: Lang) {
        Feedback.show(K.COMMON_LINK_UNAVAILABLE)
        rule.setOmni(lang) {
            Box(Modifier.fillMaxSize().testTag("feedback-root")) { BottomFeedbackHost(WindowInsets(left = 12.dp, right = 20.dp, bottom = 48.dp)) }
        }
        val root = rule.onNodeWithTag("feedback-root").fetchSemanticsNode().boundsInRoot
        val note = rule.onNodeWithTag("feedback").fetchSemanticsNode().boundsInRoot
        val dp = rule.density.density
        // The banner keeps its own 8 dp under it and 16 dp beside it, inside the bars' insets.
        assertTrue("note bottom ${note.bottom} root bottom ${root.bottom}", note.bottom <= root.bottom - 48f * dp + 1f && note.bottom >= root.bottom - 56f * dp - 1f)
        assertEquals("note left", root.left + (12f + 16f) * dp, note.left, 1f)
        assertEquals("note right", root.right - (20f + 16f) * dp, note.right, 1f)
    }
}
