package dev.omni.pilot.ui

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.OffsetMapping
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.input.TransformedText
import androidx.compose.ui.text.input.VisualTransformation

/**
 * Cursor positions between the characters the field holds (original, 0..held length) and the text it draws with the dashes and the
 * space after `+972` (transformed). An original position `i` is just after the `i`-th held character in [shown] (0 for 0); a shown
 * position `j` is the number of held characters in [shown] before `j`, so a position right after a dash is the position after the
 * digit before it, and Backspace there deletes that digit. Both are total: any offset is clamped into range, so Compose never gets one
 * outside the text.
 */
internal class PhoneOffsets(private val shown: String) : OffsetMapping {
    /** Shown index just after each held character: `after[i]` for `i` held characters (`after[0] == 0`). */
    private val after: IntArray = run {
        val ends = mutableListOf(0)
        shown.forEachIndexed { index, ch -> if (ch in '0'..'9' || ch == '+') ends.add(index + 1) }
        ends.toIntArray()
    }

    override fun originalToTransformed(offset: Int): Int = after[offset.coerceIn(0, after.size - 1)]

    override fun transformedToOriginal(offset: Int): Int {
        val t = offset.coerceIn(0, shown.length)
        var held = 0
        for (index in 0 until t) if (shown[index] in '0'..'9' || shown[index] == '+') held++
        return held
    }
}

/** Draws the dashes over the characters the field holds; the held text is always a [phoneChars] text, so the mapping is total for it. */
internal val PhoneTransformation = VisualTransformation { text ->
    TransformedText(AnnotatedString(formatPhoneTyping(text.text)), PhoneOffsets(formatPhoneTyping(text.text)))
}

/**
 * The field's input rule: whatever the keyboard or a paste produced becomes its [phoneChars]. The selection moves with the characters
 * that stay (a rejected key leaves the cursor where it was) and an IME composition is dropped, so a pasted `050-123 4567` with invisible marks lands as `0501234567`.
 */
internal fun filterPhoneInput(next: TextFieldValue): TextFieldValue {
    val text = next.text
    fun kept(n: Int) = phoneChars(text.take(n.coerceIn(0, text.length))).length
    return TextFieldValue(phoneChars(text), TextRange(kept(next.selection.start), kept(next.selection.end)))
}

/**
 * The phone number field (S16): holds the digits and an optional leading `+` as typed, draws the dashes (`050-123-4567`,
 * `+972 50-123-4567`) with a [VisualTransformation], on a phone keyboard, always left to right even inside the right-to-left screen,
 * with [PHONE_EXAMPLE] as the grey example in the empty, focused field. A typed dash, space or letter is dropped as it is typed.
 * The field is given [phoneChars] of [value], so a seed that carries dashes or spaces never reaches the transformation.
 */
@Composable
fun OmniPhoneField(
    value: String,
    onValueChange: (String) -> Unit,
    label: String,
    modifier: Modifier = Modifier,
    error: String? = null,
    enabled: Boolean = true,
    required: Boolean = false,
) {
    OmniTextField(
        value = phoneChars(value),
        onValueChange = onValueChange,
        label = label,
        modifier = modifier,
        keyboard = KeyboardType.Phone,
        ltr = true,
        error = error,
        enabled = enabled,
        required = required,
        placeholder = PHONE_EXAMPLE,
        inputFilter = ::filterPhoneInput,
        transformation = PhoneTransformation,
    )
}
