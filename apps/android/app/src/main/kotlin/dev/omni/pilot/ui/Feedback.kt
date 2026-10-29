package dev.omni.pilot.ui

import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import dev.omni.pilot.strings.str
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/**
 * A short success note that outlives the screen that raised it (the booking screen pops, the note shows over the tab
 * it returns to). Holds a string key, so the words follow the language when shown.
 */
object Feedback {
    private val _message = MutableStateFlow<String?>(null)
    val message: StateFlow<String?> = _message

    fun show(key: String) {
        _message.value = key
    }

    fun clear() {
        _message.value = null
    }
}

private const val SHOWN_MS = 4_000L

/** Shows the current [Feedback] as a success banner for four seconds. Sits in the Scaffold's snackbar slot. */
@Composable
fun FeedbackHost(modifier: Modifier = Modifier) {
    val key by Feedback.message.collectAsState()
    LaunchedEffect(key) {
        if (key != null) {
            delay(SHOWN_MS)
            Feedback.clear()
        }
    }
    key?.let { Banner(str(it), tone = BannerTone.Success, modifier = modifier.padding(horizontal = 16.dp, vertical = 8.dp).testTag("feedback")) }
}
