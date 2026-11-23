package dev.omni.pilot.testing

import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsNodeInteraction

/** Every text and content description the node and its descendants carry. */
private fun texts(node: SemanticsNode): List<String> {
    val own = node.config.getOrNull(SemanticsProperties.Text).orEmpty().map { it.text } +
        node.config.getOrNull(SemanticsProperties.ContentDescription).orEmpty()
    return own + node.children.flatMap { texts(it) }
}

/** True when a text of the node ends with a star after a space or a no-break space. */
private fun SemanticsNodeInteraction.starred(): Boolean =
    texts(fetchSemanticsNode()).any { it.endsWith("\u00A0*") }

/** The node's text or label ends with `" *"`. Find the node with `useUnmergedTree = true` when it is a text field. */
fun SemanticsNodeInteraction.assertStarred(): SemanticsNodeInteraction {
    check(starred()) { "expected a required star but found ${texts(fetchSemanticsNode())}" }
    return this
}

fun SemanticsNodeInteraction.assertNotStarred(): SemanticsNodeInteraction {
    check(!starred()) { "expected no required star but found ${texts(fetchSemanticsNode())}" }
    return this
}
