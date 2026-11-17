package dev.omni.pilot.ui.glass

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.omni.pilot.ui.AppIcons
import dev.omni.pilot.ui.pressable
import dev.omni.pilot.ui.theme.LocalOmniColors

/** The floating add button: a 56 dp glass ring around an accent disc with an onAccent plus (outline only, D445). */
@Composable
fun GlassFab(onClick: () -> Unit, contentDescription: String, modifier: Modifier = Modifier) {
    val c = LocalOmniColors.current
    Box(
        modifier.size(56.dp).pressable(onClick).glassSurface(CircleShape).semantics { this.contentDescription = contentDescription },
        contentAlignment = Alignment.Center,
    ) {
        Box(Modifier.size(44.dp).clip(CircleShape).background(c.accent), contentAlignment = Alignment.Center) {
            // On its own accent disc the plus draws its outline only: the tone layer would show as a darker square (D445).
            val plus = AppIcons.outline(AppIcons.Plus)
            Icon(plus, contentDescription = null, modifier = Modifier.testTag("fab-icon").semantics { this[TitleIconName] = plus.name }, tint = c.onAccent)
        }
    }
}
