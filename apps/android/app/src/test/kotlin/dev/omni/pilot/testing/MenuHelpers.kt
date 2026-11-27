package dev.omni.pilot.testing

import androidx.compose.ui.test.junit4.ComposeTestRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick

/**
 * Opens the side menu from the button of the screen on show, then chooses [name] (`branch` or `settings`). The button is on a
 * tab's root screen only: when a page is open (no button), the bar tab [via] is chosen first (the page stays saved in its own
 * tab, D283), as a person would, and the menu is opened from there.
 */
fun ComposeTestRule.openMenuTab(name: String, via: String = "tab-appointments") {
    if (onAllNodesWithTag("shell-menu-button").fetchSemanticsNodes().isEmpty()) {
        onNodeWithTag(via).performClick()
        waitUntil(5_000) { onAllNodesWithTag("shell-menu-button").fetchSemanticsNodes().isNotEmpty() }
    }
    onNodeWithTag("shell-menu-button").performClick()
    waitUntil(5_000) { onAllNodesWithTag("shell-menu-$name").fetchSemanticsNodes().isNotEmpty() }
    onNodeWithTag("shell-menu-$name").performClick()
}
