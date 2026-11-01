package dev.omni.pilot.members

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import kotlinx.coroutines.CancellationException

/**
 * A field (or its red line) that a press with something missing can bring into view and focus (constraint 18). The windows
 * and the form scroll, so the first field in error can be out of sight; [reveal] scrolls to it, and focuses it when it is
 * an input.
 */
@OptIn(ExperimentalFoundationApi::class)
class FieldTarget {
    internal val view = BringIntoViewRequester()
    internal val focus = FocusRequester()

    suspend fun reveal(focusIt: Boolean = false) {
        try {
            view.bringIntoView()
            if (focusIt) focus.requestFocus()
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // Not placed yet, or nothing to focus: the field stays where it is.
        }
    }
}

@Composable
fun rememberFieldTarget(): FieldTarget = remember { FieldTarget() }

/** Makes the node [target]: it can be brought into view, and focused when [focusable]. */
@OptIn(ExperimentalFoundationApi::class)
fun Modifier.fieldTarget(target: FieldTarget, focusable: Boolean = false): Modifier =
    bringIntoViewRequester(target.view).let { if (focusable) it.focusRequester(target.focus) else it }
