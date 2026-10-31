package dev.omni.pilot.ui

import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.Strings
import java.util.concurrent.atomic.AtomicLong
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/**
 * A short success note that outlives the screen that raised it (the booking screen pops, the note shows over the tab
 * it returns to). Holds a string key, so the words follow the language when shown.
 */
object Feedback {
    // A note equal to the one on show must still be a new value, or a StateFlow drops it and the timer does not restart.
    private val seq = AtomicLong()
    private val _note = MutableStateFlow<FeedbackNote?>(null)

    /** The note on show, with its arguments and lines. */
    val note: StateFlow<FeedbackNote?> = _note

    private val _message = MutableStateFlow<String?>(null)

    /** The string key of the note on show. */
    val message: StateFlow<String?> = _message

    /**
     * Shows [key] with its [args], then one [lines] row per extra line. Words are resolved when shown, so they follow
     * the language at that moment.
     */
    fun show(key: String, args: Map<String, Any> = emptyMap(), lines: List<FeedbackLine> = emptyList()) {
        _note.value = FeedbackNote(key, args, lines, seq.incrementAndGet())
        _message.value = key
    }

    fun clear() {
        _note.value = null
        _message.value = null
    }
}

/** One extra line under the note: a string key and its arguments. */
data class FeedbackLine(val key: String, val args: Map<String, Any> = emptyMap())

/** [seq] is different for every [Feedback.show], so two equal notes in a row are two events. */
data class FeedbackNote(val key: String, val args: Map<String, Any>, val lines: List<FeedbackLine>, val seq: Long = 0)

private const val SHOWN_MS = 4_000L

/** Shows the current [Feedback] as a success banner for four seconds. Sits in the Scaffold's snackbar slot. */
@Composable
fun FeedbackHost(modifier: Modifier = Modifier) {
    val note by Feedback.note.collectAsState()
    val ctx = LocalStrings.current
    LaunchedEffect(note) {
        if (note != null) {
            delay(SHOWN_MS)
            Feedback.clear()
        }
    }
    note?.let { n ->
        val text = (listOf(Strings.t(n.key, ctx, n.args)) + n.lines.map { Strings.t(it.key, ctx, it.args) }).joinToString("\n")
        Banner(text, tone = BannerTone.Success, modifier = modifier.padding(horizontal = 16.dp, vertical = 8.dp).testTag("feedback"))
    }
}
