package dev.omni.pilot.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import dev.omni.pilot.R
import dev.omni.pilot.ui.glass.TitleIconName
import dev.omni.pilot.ui.theme.LocalOmniColors

enum class ButtonVariant { Primary, Secondary, Quiet, Danger }

/** Primary and danger buttons have a filled container; an icon on it draws its outline only, as a tone layer would show as a darker patch (D445). */
private fun ButtonVariant.filled() = this == ButtonVariant.Primary || this == ButtonVariant.Danger

/** The icon marked for a test and a screen-reader-free check: which vector is drawn (decoration, no description). */
internal fun Modifier.drawsIcon(tag: String, icon: ImageVector): Modifier = testTag(tag).semantics { this[TitleIconName] = icon.name }

/**
 * A 48 dp button, with an optional [icon] (20 dp, before the text) in the text colour, or a one-colour brand [mark] (20 dp,
 * before the text, tinted in the button's own content colour, never the brand's colour; D495). Give one of them: when both
 * are passed the [mark] wins and the [icon] is not drawn. Neither is drawn while [busy]. Primary is the accent fill with onAccent text (yellow is never text on white); danger is the danger fill under the page colour. */
@Composable
fun OmniButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    variant: ButtonVariant = ButtonVariant.Primary,
    busy: Boolean = false,
    enabled: Boolean = true,
    icon: ImageVector? = null,
    mark: Painter? = null,
) {
    val c = LocalOmniColors.current
    val source = remember { MutableInteractionSource() }
    val sized = modifier.fillMaxWidth().heightIn(min = 48.dp).pressDepth(source)
    val active = enabled && !busy
    val content: @Composable () -> Unit = {
        if (busy) {
            CircularProgressIndicator(
                modifier = Modifier.size(20.dp),
                strokeWidth = 2.dp,
                color = when (variant) {
                    ButtonVariant.Primary -> c.onAccent
                    ButtonVariant.Danger -> c.bg
                    else -> c.text
                },
            )
        } else {
            // The icon is decoration (no description: a screen reader reads the text) in the button's own content colour.
            if (mark != null) {
                Icon(mark, contentDescription = null, modifier = Modifier.size(20.dp).testTag("button-mark"))
                Spacer(Modifier.width(8.dp))
            } else if (icon != null) {
                val shown = if (variant.filled()) AppIcons.outline(icon) else icon
                Icon(shown, contentDescription = null, modifier = Modifier.size(20.dp).drawsIcon("button-icon", shown))
                Spacer(Modifier.width(8.dp))
            }
            Text(text, textAlign = TextAlign.Center)
        }
    }
    when (variant) {
        ButtonVariant.Primary -> Button(
            onClick = onClick,
            modifier = sized,
            enabled = active,
            interactionSource = source,
            elevation = ButtonDefaults.buttonElevation(defaultElevation = 2.dp, pressedElevation = 1.dp, disabledElevation = 0.dp),
            border = if (active) BorderStroke(1.dp, Color.White.copy(alpha = 0.4f)) else null,
            colors = ButtonDefaults.buttonColors(
                containerColor = c.accent,
                contentColor = c.onAccent,
                disabledContainerColor = c.border,
                disabledContentColor = c.muted,
            ),
        ) { content() }

        ButtonVariant.Danger -> Button(
            onClick = onClick,
            modifier = sized,
            enabled = active,
            interactionSource = source,
            elevation = ButtonDefaults.buttonElevation(defaultElevation = 2.dp, pressedElevation = 1.dp, disabledElevation = 0.dp),
            colors = ButtonDefaults.buttonColors(
                containerColor = c.danger,
                contentColor = c.bg,
                disabledContainerColor = c.border,
                disabledContentColor = c.muted,
            ),
        ) { content() }

        ButtonVariant.Secondary -> OutlinedButton(
            onClick = onClick,
            modifier = sized,
            enabled = active,
            interactionSource = source,
            border = BorderStroke(1.dp, if (active) c.text else c.border),
            colors = ButtonDefaults.outlinedButtonColors(contentColor = c.text, disabledContentColor = c.muted),
        ) { content() }

        ButtonVariant.Quiet -> TextButton(
            onClick = onClick,
            modifier = sized,
            enabled = active,
            interactionSource = source,
            colors = ButtonDefaults.textButtonColors(contentColor = c.text, disabledContentColor = c.muted),
        ) { content() }
    }
}

/**
 * A 48 dp round button holding one 24 dp [icon]: the [OmniButton] look of its [variant] (Secondary: outline; Primary: the
 * accent fill with onAccent icon) with its press depth and disabled colours, at its smallest. [contentDescription] is its
 * label for a screen reader; it never fills the width.
 */
@Composable
fun OmniIconButton(
    icon: ImageVector,
    contentDescription: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    variant: ButtonVariant = ButtonVariant.Secondary,
) {
    // Only the primary round button has a filled container, so only it draws the outline alone: one value for both.
    val filled = variant == ButtonVariant.Primary
    RoundButton(contentDescription, onClick, modifier, enabled, primary = filled) {
        val shown = if (filled) AppIcons.outline(icon) else icon
        Icon(shown, contentDescription = null, modifier = Modifier.size(24.dp).drawsIcon("button-icon", shown))
    }
}

/** The round yellow pencil for editing a page, a card or one value (D496): no visible text, [contentDescription] is the old button's words. */
@Composable
fun EditButton(contentDescription: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true) =
    OmniIconButton(AppIcons.PencilSimple, contentDescription, onClick, modifier, enabled, variant = ButtonVariant.Primary)

/**
 * The same round button holding another app's own [mark] (28 dp) in the mark's own colours, never tinted: a brand's mark is
 * shown as the brand supplies it (D416). [contentDescription] is the app's name.
 */
@Composable
fun OmniMarkButton(
    mark: Painter,
    contentDescription: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) = RoundButton(contentDescription, onClick, modifier, enabled = true) { Image(mark, contentDescription = null, modifier = Modifier.size(28.dp)) }

@Composable
private fun RoundButton(
    contentDescription: String,
    onClick: () -> Unit,
    modifier: Modifier,
    enabled: Boolean,
    primary: Boolean = false,
    content: @Composable () -> Unit,
) {
    val c = LocalOmniColors.current
    val source = remember { MutableInteractionSource() }
    val sized = modifier.size(48.dp).pressDepth(source).semantics { role = Role.Button; this.contentDescription = contentDescription }
    if (primary) {
        Button(
            onClick = onClick,
            modifier = sized,
            enabled = enabled,
            interactionSource = source,
            shape = CircleShape,
            contentPadding = PaddingValues(0.dp),
            elevation = ButtonDefaults.buttonElevation(defaultElevation = 2.dp, pressedElevation = 1.dp, disabledElevation = 0.dp),
            border = if (enabled) BorderStroke(1.dp, Color.White.copy(alpha = 0.4f)) else null,
            colors = ButtonDefaults.buttonColors(
                containerColor = c.accent,
                contentColor = c.onAccent,
                disabledContainerColor = c.border,
                disabledContentColor = c.muted,
            ),
        ) { content() }
    } else {
        OutlinedButton(
            onClick = onClick,
            modifier = sized,
            enabled = enabled,
            interactionSource = source,
            shape = CircleShape,
            contentPadding = PaddingValues(0.dp),
            border = BorderStroke(1.dp, if (enabled) c.text else c.border),
            colors = ButtonDefaults.outlinedButtonColors(contentColor = c.text, disabledContentColor = c.muted),
        ) { content() }
    }
}

/** WhatsApp's brand colours (D460): its green container and the ink of the words on it. They never follow the organisation's theme. */
object WhatsAppColors {
    val Green = Color(0xFF25D366)
    val Ink = Color(0xFF111111)
}

/**
 * Every button that opens WhatsApp (D460): WhatsApp green with WhatsApp's logo (20 dp, never tinted, no description, so a
 * screen reader reads only the words) before the words, in ink. Sized, elevated and pressed like the primary [OmniButton].
 * Disabled keeps the same green and ink and fades the whole button instead (a brand logo may not be recoloured).
 */
@Composable
fun WhatsAppButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    busy: Boolean = false,
    enabled: Boolean = true,
) {
    val source = remember { MutableInteractionSource() }
    val active = enabled && !busy
    Button(
        onClick = onClick,
        modifier = modifier.fillMaxWidth().heightIn(min = 48.dp).pressDepth(source).alpha(if (enabled) 1f else 0.55f),
        enabled = active,
        interactionSource = source,
        elevation = ButtonDefaults.buttonElevation(defaultElevation = 2.dp, pressedElevation = 1.dp, disabledElevation = 0.dp),
        border = if (active) BorderStroke(1.dp, Color.White.copy(alpha = 0.4f)) else null,
        colors = ButtonDefaults.buttonColors(
            containerColor = WhatsAppColors.Green,
            contentColor = WhatsAppColors.Ink,
            disabledContainerColor = WhatsAppColors.Green,
            disabledContentColor = WhatsAppColors.Ink,
        ),
    ) {
        if (busy) {
            CircularProgressIndicator(modifier = Modifier.size(20.dp), strokeWidth = 2.dp, color = WhatsAppColors.Ink)
        } else {
            Image(painterResource(R.drawable.brand_whatsapp), contentDescription = null, modifier = Modifier.size(20.dp).testTag("button-logo"))
            Spacer(Modifier.width(8.dp))
            Text(text, textAlign = TextAlign.Center)
        }
    }
}
