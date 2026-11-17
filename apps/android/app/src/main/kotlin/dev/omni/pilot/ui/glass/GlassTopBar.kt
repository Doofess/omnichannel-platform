package dev.omni.pilot.ui.glass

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

/** A floating glass title bar: optional navigation icon first, the title, then actions. Text uses `text` on the tint. */
@Composable
fun GlassTopBar(
    title: String,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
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
        Text(
            title,
            style = MaterialTheme.typography.titleLarge,
            color = c.text,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f).padding(horizontal = 8.dp).semantics { heading() },
        )
        actions()
    }
}
