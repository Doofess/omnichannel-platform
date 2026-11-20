package dev.omni.pilot.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.onSizeChanged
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

    private val _heightPx = MutableStateFlow(0)

    /**
     * The height in px of the note on show, with its margins; 0 when none. A page with its own bottom action reads it
     * (see `Screen(clearNote = true)`) and pads its bottom by it, so the note, which is drawn over the bottom of the
     * page, never covers that action.
     */
    val heightPx: StateFlow<Int> = _heightPx

    internal fun setHeight(px: Int) {
        _heightPx.value = px
    }

    /**
     * Shows [key] with its [args], then one [lines] row per extra line. Words are resolved when shown, so they follow
     * the language at that moment.
     */
    fun show(key: String, args: Map<String, Any> = emptyMap(), lines: List<FeedbackLine> = emptyList(), tone: BannerTone = BannerTone.Success) {
        _note.value = FeedbackNote(key, args, lines, seq.incrementAndGet(), tone)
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
data class FeedbackNote(val key: String, val args: Map<String, Any>, val lines: List<FeedbackLine>, val seq: Long = 0, val tone: BannerTone = BannerTone.Success)

private const val SHOWN_MS = 4_000L

/**
 * Shows the current [Feedback] as a banner (success unless the note says otherwise) for four seconds. Sits in the Scaffold's snackbar slot, drawn over the
 * bottom of the page; a page with its own bottom action keeps clear of it with `Screen(clearNote = true)`.
 */
@Composable
fun FeedbackHost(modifier: Modifier = Modifier) {
    val note by Feedback.note.collectAsState()
    val ctx = LocalStrings.current
    LaunchedEffect(note) {
        if (note != null) {
            delay(SHOWN_MS)
            Feedback.clear()
        } else {
            // No note: nothing is drawn, so nothing is to be kept clear of (an effect, not composition, writes the height).
            Feedback.setHeight(0)
        }
    }
    DisposableEffect(Unit) { onDispose { Feedback.setHeight(0) } }
    note?.let { n ->
        val text = (listOf(Strings.t(n.key, ctx, n.args)) + n.lines.map { Strings.t(it.key, ctx, it.args) }).joinToString("\n")
        Box(modifier.onSizeChanged { Feedback.setHeight(it.height) }) {
            Banner(text, tone = n.tone, modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp).testTag("feedback"))
        }
    }
}

/**
 * [FeedbackHost] at the bottom of a full-screen box that has no Scaffold (the sign-in routes): the activity is edge to
 * edge, so the note keeps clear of the system bars by [insets] (bottom and sides).
 */
@Composable
fun BoxScope.BottomFeedbackHost(insets: WindowInsets = WindowInsets.safeDrawing) {
    FeedbackHost(Modifier.align(Alignment.BottomCenter).windowInsetsPadding(insets.only(WindowInsetsSides.Bottom + WindowInsetsSides.Horizontal)))
}
