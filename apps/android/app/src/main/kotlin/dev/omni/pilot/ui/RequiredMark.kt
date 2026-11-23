package dev.omni.pilot.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.VerbatimTtsAnnotation
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.theme.LocalOmniColors

/** The no-break space that joins a label to its star, so the star never wraps onto a line of its own. */
private const val NBSP = "\u00A0"

/** How the two name fields are required (D503): neither, at least one of the two, or both. */
enum class NameRule { None, OneOf, Both }

/**
 * [label] alone when not [required]; otherwise `label + " *"` (the space is a no-break space), the `*` drawn in [star] and read
 * aloud as [spoken] instead of "star".
 */
fun requiredLabel(label: String, required: Boolean, star: Color, spoken: String): AnnotatedString {
    if (!required) return AnnotatedString(label)
    return buildAnnotatedString {
        append(label)
        append(NBSP)
        pushTtsAnnotation(VerbatimTtsAnnotation(spoken))
        withStyle(SpanStyle(color = star)) { append("*") }
        pop()
    }
}

/** The label of a field with the star when [required], in the theme's danger colour. */
@Composable
internal fun requiredLabel(label: String, required: Boolean): AnnotatedString =
    requiredLabel(label, required, LocalOmniColors.current.danger, if (required) str(K.COMMON_REQUIRED_FIELD) else "")

/** A heading for a group of chips or a picker row, with the star when [required]. */
@Composable
fun RequiredLabel(
    text: String,
    required: Boolean,
    modifier: Modifier = Modifier,
    style: TextStyle = MaterialTheme.typography.titleMedium,
    color: Color = LocalOmniColors.current.text,
) {
    Text(requiredLabel(text, required), modifier = modifier, style = style, color = color)
}
