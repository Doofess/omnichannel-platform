package dev.omni.pilot.ui

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.LayoutDirection
import dev.omni.pilot.ui.theme.LocalOmniColors
import kotlinx.coroutines.delay

/** How long the field waits for its model before it takes the model's text (see [OmniTextField]). */
private const val SETTLE_MS = 300L

/** What the field remembers between recompositions and does not draw: the last `value` it saw and the texts it sent that the model has not echoed yet. */
private class FieldSync(initial: String) {
    var seen = initial
    val sent = ArrayDeque<String>()
}

/**
 * A single-line text field, or a multi-line one with [multiline] (at least three lines tall; the reason fields, as Expo's).
 * [maxLength] stops input at that many characters. [ltr] forces `LocalLayoutDirection = Ltr` and `textDirection = Ltr` for phone numbers,
 * emails and codes inside a right-to-left screen. The label and [error] (shown under the field) keep the screen's own direction.
 *
 * The field shows its own [TextFieldValue] (so the cursor, the selection and the IME composition survive) and sends every change to [onValueChange].
 * A model that answers a frame or more late (a `StateFlow`) still holds an older text while the person types, so the field does not take `value`
 * back on every recomposition. It looks at `value` only when `value` changes:
 * - equal to the typed text: nothing to do;
 * - a text the field sent and has not seen echoed: a stale echo, the typed text stays;
 * - any other text: the model changed the text itself (a reset, a filter, a load), so the field adopts it at once, the cursor at its end.
 * A model that filters a key out never changes `value`, so after [SETTLE_MS] without a key or a new `value` the field adopts `value`.
 * Known limit: an echo slower than that window drops the keys typed meanwhile.
 */
@Composable
fun OmniTextField(
    value: String,
    onValueChange: (String) -> Unit,
    label: String,
    modifier: Modifier = Modifier,
    keyboard: KeyboardType = KeyboardType.Text,
    ltr: Boolean = false,
    secure: Boolean = false,
    error: String? = null,
    enabled: Boolean = true,
    multiline: Boolean = false,
    maxLength: Int? = null,
) {
    val c = LocalOmniColors.current
    val outer = LocalLayoutDirection.current
    val direction = if (ltr) LayoutDirection.Ltr else outer
    val sync = remember { FieldSync(value) }
    var local by remember { mutableStateOf(TextFieldValue(value)) }
    if (value != sync.seen) {
        sync.seen = value
        val echoed = sync.sent.indexOf(value)
        when {
            value == local.text -> sync.sent.clear()
            echoed >= 0 -> repeat(echoed + 1) { sync.sent.removeFirst() }
            else -> {
                local = TextFieldValue(value, TextRange(value.length))
                sync.sent.clear()
            }
        }
    }
    LaunchedEffect(local.text, value) {
        if (local.text != value) {
            delay(SETTLE_MS)
            local = TextFieldValue(value, TextRange(value.length))
            sync.sent.clear()
        }
    }
    CompositionLocalProvider(LocalLayoutDirection provides direction) {
        OutlinedTextField(
            value = local,
            onValueChange = { next ->
                val limited = if (maxLength != null && next.text.length > maxLength) TextFieldValue(next.text.take(maxLength), next.selection) else next
                val changed = limited.text != local.text
                local = limited
                if (changed) {
                    sync.sent.addLast(limited.text)
                    onValueChange(limited.text)
                }
            },
            modifier = modifier.fillMaxWidth(),
            enabled = enabled,
            singleLine = !multiline,
            minLines = if (multiline) 3 else 1,
            // The label keeps the screen's direction too, so "הדבקת קישור של Google Maps" reads in order; it still sits where the input starts.
            label = { CompositionLocalProvider(LocalLayoutDirection provides outer) { Text(label) } },
            isError = error != null,
            // The error keeps the screen's direction, so a Hebrew message under a left-to-right field reads and aligns right to left.
            supportingText = error?.let {
                { CompositionLocalProvider(LocalLayoutDirection provides outer) { Text(it, Modifier.fillMaxWidth()) } }
            },
            textStyle = LocalTextStyle.current.copy(textDirection = if (ltr) TextDirection.Ltr else TextDirection.Content),
            keyboardOptions = KeyboardOptions(keyboardType = if (secure) KeyboardType.Password else keyboard),
            visualTransformation = if (secure) PasswordVisualTransformation() else VisualTransformation.None,
            colors = OutlinedTextFieldDefaults.colors(
                focusedTextColor = c.text,
                unfocusedTextColor = c.text,
                focusedBorderColor = c.text,
                unfocusedBorderColor = c.border,
                focusedLabelColor = c.text,
                unfocusedLabelColor = c.muted,
                cursorColor = c.text,
                errorBorderColor = c.danger,
                errorLabelColor = c.danger,
                errorSupportingTextColor = c.danger,
            ),
        )
    }
}
