package dev.omni.pilot.ui.glass

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsPropertyKey
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import dev.omni.pilot.ui.theme.LocalOmniColors

val TopBarHeight = 56.dp

/** The name of the icon a title bar draws, so this module's tests can tell which one is on show; nothing reads it aloud. */
internal val TitleIconName = SemanticsPropertyKey<String>("TitleIconName")

/**
 * A floating glass title bar: optional navigation icon first, the title (with a [subtitle] under it), then actions at the end.
 * Text uses `text` on the tint. A bar with a subtitle lets the title take two lines, so a long name wraps rather than being cut
 * (Material discourages truncated titles); the subtitle may take two as well, because a screen that puts something in the bar
 * (the branch's address) may show it nowhere else. Without a subtitle the title keeps one line.
 */
@Composable
fun GlassTopBar(
    title: String,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    subtitle: String? = null,
    navigationIcon: (@Composable () -> Unit)? = null,
    actions: @Composable RowScope.() -> Unit = {},
) {
    val c = LocalOmniColors.current
    Row(
        modifier.fillMaxWidth().glassSurface(RoundedCornerShape(bottomStart = 16.dp, bottomEnd = 16.dp))
            .windowInsetsPadding(WindowInsets.statusBars).heightIn(min = TopBarHeight).padding(horizontal = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        navigationIcon?.invoke()
        if (icon != null) {
            // Decoration (D437): the title says it. Fixed 24 dp, so a long title's ellipsis never squeezes it.
            Icon(
                icon,
                contentDescription = null,
                tint = c.text,
                modifier = Modifier.padding(start = 8.dp).size(24.dp).testTag("title-icon").semantics { this[TitleIconName] = icon.name },
            )
        }
        // One column after the icon, so the subtitle lines up with the title's first letter, not with the icon.
        Column(Modifier.weight(1f).padding(horizontal = 8.dp, vertical = if (subtitle != null) 8.dp else 0.dp)) {
            Text(
                title,
                style = MaterialTheme.typography.titleLarge,
                color = c.text,
                maxLines = if (subtitle != null) 2 else 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.testTag("top-bar-title").semantics { heading() },
            )
            if (subtitle != null) {
                Text(
                    subtitle,
                    style = MaterialTheme.typography.bodyMedium,
                    color = c.muted,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.testTag("top-bar-subtitle"),
                )
            }
        }
        actions()
    }
}
