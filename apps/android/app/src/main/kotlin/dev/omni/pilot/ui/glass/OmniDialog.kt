package dev.omni.pilot.ui.glass

import android.os.Build
import android.view.WindowManager
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.AppIcons
import dev.omni.pilot.ui.theme.LocalOmniColors

private const val PANEL_BLUR_ALPHA = 0.82f

/** The share of black over the page behind a window (the scrim). */
internal const val SCRIM_ALPHA = 0.4f

/**
 * A pop-up window centred on the screen (D236): a scrim ([SCRIM_ALPHA]) that closes it, a panel at most 480 dp wide
 * and 90% of the height, a title and a close button. While [dismissEnabled] is false, or [canDismiss] (asked at event
 * time) returns false (a write is out), the scrim, system Back and the close cross do nothing. In Blur mode the window
 * blurs what is behind it (API 31+). [actions] (the window's buttons) sit under the scrolling body, inside the panel, and do
 * not scroll with it.
 */
@Composable
fun OmniDialog(
    title: String,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
    showClose: Boolean = true,
    dismissEnabled: Boolean = true,
    canDismiss: () -> Boolean = { true },
    testTag: String = "dialog",
    actions: (@Composable ColumnScope.() -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    val c = LocalOmniColors.current
    val mode = rememberGlassMode()
    // [canDismiss] is asked when Back, the scrim or the cross is pressed, not at the last composition, so a write started a
    // moment ago (before the window recomposed with its busy state) still blocks.
    val dismiss = { if (dismissEnabled && canDismiss()) onDismiss() }
    Dialog(onDismissRequest = dismiss, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        if (mode == GlassMode.Blur && Build.VERSION.SDK_INT >= 31) {
            val window = (LocalView.current.parent as? DialogWindowProvider)?.window
            val radius = with(LocalDensity.current) { 24.dp.roundToPx() }
            SideEffect {
                if (window != null) {
                    window.addFlags(WindowManager.LayoutParams.FLAG_BLUR_BEHIND)
                    window.attributes = window.attributes.also { it.blurBehindRadius = radius }
                    window.setBackgroundBlurRadius(radius)
                }
            }
        }
        BoxWithConstraints(
            Modifier.fillMaxSize(),
            contentAlignment = Alignment.Center,
        ) {
            // The scrim is a sibling of the panel, not its parent, so a tap on the backdrop closes and the panel stays unmerged.
            Box(
                Modifier.fillMaxSize().background(Color.Black.copy(alpha = SCRIM_ALPHA)).testTag("$testTag-scrim")
                    .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null, onClick = dismiss),
            )
            val shape = RoundedCornerShape(16.dp)
            val panelColor = if (mode == GlassMode.Blur) c.raised.copy(alpha = PANEL_BLUR_ALPHA) else c.raised
            Column(
                modifier.windowInsetsPadding(WindowInsets.safeDrawing).padding(16.dp)
                    .testTag(testTag).widthIn(max = 480.dp).fillMaxWidth().heightIn(max = maxHeight * 0.9f)
                    .clip(shape).background(panelColor).border(1.dp, c.border, shape)
                    .pointerInput(Unit) { detectTapGestures { } }
                    .padding(16.dp),
            ) {
                // A long title wraps to two lines and ends in an ellipsis after that; the close cross stays level with its first line.
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Top) {
                    Box(Modifier.weight(1f).heightIn(min = 48.dp), contentAlignment = Alignment.CenterStart) {
                        Text(
                            title,
                            style = MaterialTheme.typography.titleLarge,
                            color = c.text,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.semantics { heading() },
                        )
                    }
                    if (showClose) {
                        val label = str(K.COMMON_CLOSE)
                        Box(
                            Modifier.size(48.dp).testTag("$testTag-close")
                                .clickable(enabled = dismissEnabled, onClick = dismiss)
                                .semantics { contentDescription = label; role = Role.Button },
                            contentAlignment = Alignment.Center,
                        ) { Icon(AppIcons.X, contentDescription = null, tint = c.text) }
                    }
                }
                Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()), content = content)
                if (actions != null) Column(Modifier.fillMaxWidth().padding(top = 12.dp), content = actions)
            }
        }
    }
}
