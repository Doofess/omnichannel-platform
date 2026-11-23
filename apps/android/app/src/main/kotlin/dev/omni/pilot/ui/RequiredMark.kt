package dev.omni.pilot.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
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
 * [label] alone when not [required]; otherwise `label + " *"` (the space is a no-break space), the `*` drawn in [star].
 */
fun requiredLabel(label: String, required: Boolean, star: Color): AnnotatedString {
    if (!required) return AnnotatedString(label)
    return buildAnnotatedString {
        append(label)
        append(NBSP)
        withStyle(SpanStyle(color = star)) { append("*") }
    }
}

/** The label of a field with the star when [required], in the theme's danger colour. */
@Composable
internal fun requiredLabel(label: String, required: Boolean): AnnotatedString =
    requiredLabel(label, required, LocalOmniColors.current.danger)

/**
 * When [required], the node reads "[label], Required field" aloud. A screen reader reads a text node's content description instead of
 * its text, so it says the label and "Required field" rather than "star".
 */
@Composable
internal fun Modifier.requiredSpoken(label: String, required: Boolean): Modifier {
    val spoken = "$label, ${str(K.COMMON_REQUIRED_FIELD)}"
    return if (required) this.semantics { contentDescription = spoken } else this
}

/** A heading for a group of chips or a picker row, with the star when [required]. */
@Composable
fun RequiredLabel(
    text: String,
    required: Boolean,
    modifier: Modifier = Modifier,
    style: TextStyle = MaterialTheme.typography.titleMedium,
    color: Color = LocalOmniColors.current.text,
) {
    Text(requiredLabel(text, required), modifier = modifier.requiredSpoken(text, required), style = style, color = color)
}
