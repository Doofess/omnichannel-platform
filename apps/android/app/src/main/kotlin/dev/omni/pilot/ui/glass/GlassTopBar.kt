package dev.omni.pilot.ui.glass

import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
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
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsPropertyKey
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.omni.pilot.ui.theme.LocalOmniColors
import kotlin.math.roundToInt

val TopBarHeight = 56.dp

/** The name of the icon a title bar draws, so this module's tests can tell which one is on show; nothing reads it aloud. */
internal val TitleIconName = SemanticsPropertyKey<String>("TitleIconName")

/**
 * A floating glass title bar: optional navigation icon first, the title (with a [subtitle] under it), then actions at the end.
 * Text uses `text` on the tint. A bar with a subtitle lets the title and the subtitle wrap without a line limit, because the
 * screen that puts them there (the branch's name and address) shows them nowhere else; the bar grows with them, up to the
 * height its screen allows (40% of the screen, see `Screen`); when the text is taller than that the screen sets [scrollText]
 * and the text scrolls inside the bar, so nothing is cut and the page under the bar always shows. The icons and the actions
 * stay put while the text scrolls, and in a bar with a subtitle they sit at the top, each centred on the title's first line
 * (the height of the title's first line, measured in composition with the title's own style, so it holds at any font
 * scale and is right in the first frame), while every other bar keeps them centred. [scrollText] is off
 * by default and only the screen knows when the text overflows: a bar whose text fits has no scroll modifier, so a drag that
 * starts on its title reaches the page. Without a subtitle the title keeps one line, with an ellipsis.
 */
@Composable
fun GlassTopBar(
    title: String,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    subtitle: String? = null,
    scrollText: Boolean = false,
    navigationIcon: (@Composable () -> Unit)? = null,
    actions: @Composable RowScope.() -> Unit = {},
) {
    val c = LocalOmniColors.current
    val textPadding = if (subtitle != null) 8.dp else 0.dp
    // The title's first line height in px, worked out in composition from its text style, so the icons are placed right in the first
    // frame (a value read back from the title's layout arrives after the icons are measured). The style's lineHeight alone is not
    // it: the first line is as tall as the font needs when that is more than the style's line height (at the Large font a 28 sp
    // line comes out at 33 px), so the title is measured once on one line, with the same style and density as the text itself.
    // That follows the font scale (nonlinear included) and the font the title's own glyphs use (Hebrew falls back to another),
    // and it does not depend on the width the column gets later. Only a bar with a subtitle needs it.
    val titleStyle = MaterialTheme.typography.titleLarge
    val measurer = rememberTextMeasurer()
    val firstLineHeight = if (subtitle == null) 0f else remember(title, titleStyle, measurer) {
        measurer.measure(title, titleStyle, softWrap = false, maxLines = 1).let { it.getLineBottom(0) - it.getLineTop(0) }
    }
    val onFirstLine: Modifier = if (subtitle == null) Modifier else Modifier.onFirstLine(textPadding, firstLineHeight)
    Row(
        modifier.fillMaxWidth().glassSurface(RoundedCornerShape(bottomStart = 16.dp, bottomEnd = 16.dp))
            .windowInsetsPadding(WindowInsets.statusBars).heightIn(min = TopBarHeight).padding(horizontal = 8.dp),
        verticalAlignment = if (subtitle != null) Alignment.Top else Alignment.CenterVertically,
    ) {
        if (navigationIcon != null) {
            if (subtitle == null) navigationIcon() else Box(onFirstLine) { navigationIcon() }
        }
        if (icon != null) {
            // Decoration (D437): the title says it. Fixed 24 dp, so a long title's ellipsis never squeezes it.
            Icon(
                icon,
                contentDescription = null,
                tint = c.text,
                modifier = onFirstLine.padding(start = 8.dp).size(24.dp).testTag("title-icon").semantics { this[TitleIconName] = icon.name },
            )
        }
        // One column after the icon, so the subtitle lines up with the title's first letter, not with the icon. With [scrollText] it
        // scrolls, and the padding scrolls with it. The scroll modifier is absent otherwise, not disabled: even a disabled one
        // takes every drag that starts on the text, so on a title that fits, a drag would no longer reach the page under the bar.
        val textScroll = rememberScrollState()
        val textColumn = when {
            subtitle == null -> Modifier.weight(1f)
            scrollText -> Modifier.weight(1f).testTag("top-bar-text").verticalScroll(textScroll)
            else -> Modifier.weight(1f).testTag("top-bar-text")
        }
        Column(textColumn.padding(horizontal = 8.dp, vertical = textPadding)) {
            Text(
                title,
                style = titleStyle,
                color = c.text,
                maxLines = if (subtitle != null) Int.MAX_VALUE else 1,
                overflow = if (subtitle != null) TextOverflow.Clip else TextOverflow.Ellipsis,
                modifier = Modifier.testTag("top-bar-title").semantics { heading() },
            )
            if (subtitle != null) {
                Text(
                    subtitle,
                    style = MaterialTheme.typography.bodyMedium,
                    color = c.muted,
                    modifier = Modifier.testTag("top-bar-subtitle"),
                )
            }
        }
        // The actions move as one group, each centred in it, so the badge and the pencil share one centre line. The 8 dp between
        // them is the group's, so it exists only between two actions that are both shown (the badge is absent under GymBro).
        if (subtitle == null) actions() else Row(
            onFirstLine,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) { actions() }
    }
}

/**
 * Puts the child's vertical centre on the centre of the title's first line, in a bar whose text column has [topPadding] above
 * the title: the child sits [topPadding] + half the line height - half its own height from the top, never above the top.
 * [firstLineHeight] is in px and known before layout, so the child is placed right in the first pass.
 */
private fun Modifier.onFirstLine(topPadding: Dp, firstLineHeight: Float): Modifier = layout { measurable, constraints ->
    val placeable = measurable.measure(constraints)
    val offset = (topPadding.toPx() + firstLineHeight / 2f - placeable.height / 2f).coerceAtLeast(0f).roundToInt()
    layout(placeable.width, placeable.height + offset) { placeable.placeRelative(0, offset) }
}
