package dev.omni.pilot.shell

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.Screen

/** A tab whose content arrives in a later plan: its title and "coming soon". */
@Composable
fun PlaceholderScreen(titleKey: String, modifier: Modifier = Modifier, icon: ImageVector? = null) {
    Screen(title = str(titleKey), icon = icon, modifier = modifier.testTag("placeholder")) {
        MutedText(str(K.TABS_COMING_SOON))
    }
}
