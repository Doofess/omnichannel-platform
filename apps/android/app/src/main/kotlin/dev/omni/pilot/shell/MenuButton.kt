package dev.omni.pilot.shell

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.AppIcons
import dev.omni.pilot.ui.drawsIcon
import dev.omni.pilot.ui.glass.glassSurface
import dev.omni.pilot.ui.pressable
import dev.omni.pilot.ui.theme.LocalOmniColors

/**
 * What opens the side menu, given by the shell to a tab's root screen only (S35): a title bar or the calendar's top row that finds
 * it draws the [MenuButton] at its start. Null on every page that is not a tab root, which therefore has no button.
 */
val LocalOpenMenu = compositionLocalOf<(() -> Unit)?> { null }

/**
 * The round 48 dp glass button that opens the side menu: the List icon in the text colour (yellow stays on actions), no visible
 * label or tooltip. A screen reader hears `shell.menu.open`. Tag `shell-menu-button`.
 */
@Composable
fun MenuButton(onClick: () -> Unit, modifier: Modifier = Modifier) {
    val c = LocalOmniColors.current
    val label = str(K.SHELL_MENU_OPEN)
    Box(
        modifier.size(48.dp).pressable(onClick).glassSurface(CircleShape).semantics { contentDescription = label }.testTag("shell-menu-button"),
        contentAlignment = Alignment.Center,
    ) {
        Icon(AppIcons.List, contentDescription = null, tint = c.text, modifier = Modifier.drawsIcon("menu-icon", AppIcons.List))
    }
}
