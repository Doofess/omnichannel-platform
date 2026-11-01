package dev.omni.pilot.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import dev.omni.pilot.ui.theme.LocalOmniColors

enum class ButtonVariant { Primary, Secondary, Quiet, Danger }

/** A 48 dp button; primary is the accent fill with onAccent text (yellow is never text on white); danger is the danger fill under the page colour. */
@Composable
fun OmniButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    variant: ButtonVariant = ButtonVariant.Primary,
    busy: Boolean = false,
    enabled: Boolean = true,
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
