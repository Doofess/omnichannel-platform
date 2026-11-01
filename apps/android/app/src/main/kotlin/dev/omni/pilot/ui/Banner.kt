package dev.omni.pilot.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.omni.pilot.ui.theme.LocalOmniColors

enum class BannerTone { Info, Danger, Success }

/** A boxed message; the tone colours the border and the text stays the normal text colour. Announced when it appears. */
@Composable
fun Banner(text: String, modifier: Modifier = Modifier, tone: BannerTone = BannerTone.Info) {
    val c = LocalOmniColors.current
    val edge = when (tone) {
        BannerTone.Info -> c.border
        BannerTone.Danger -> c.danger
        BannerTone.Success -> c.success
    }
    Surface(
        modifier = modifier.fillMaxWidth().semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
        shape = RoundedCornerShape(8.dp),
        color = c.surface,
        border = BorderStroke(1.dp, edge),
    ) {
        Text(text, modifier = Modifier.padding(12.dp), color = c.text)
    }
}
