package dev.omni.pilot.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import dev.chrisbanes.haze.hazeSource
import dev.chrisbanes.haze.rememberHazeState
import dev.omni.pilot.ui.glass.GlassTopBar
import dev.omni.pilot.ui.glass.LocalHazeState
import dev.omni.pilot.ui.glass.TopBarHeight
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import dev.omni.pilot.ui.theme.LocalOmniColors

/**
 * A full-screen page: themed background, safe-area padding, a 16 dp gutter and a scrolling column. A title is a floating
 * glass bar over the scrolling content, which is the bar's blur backdrop (D211).
 */
@Composable
fun Screen(title: String?, modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    val c = LocalOmniColors.current
    val haze = rememberHazeState()
    val insets = if (title == null) WindowInsets.safeDrawing else WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal + WindowInsetsSides.Bottom)
    val top = if (title == null) 24.dp else TopBarHeight + WindowInsets.statusBars.asPaddingValues().calculateTopPadding() + 8.dp
    Box(modifier.fillMaxSize().background(c.bg).windowInsetsPadding(insets)) {
        Column(
            Modifier.fillMaxSize().hazeSource(haze).verticalScroll(rememberScrollState())
                .padding(start = 16.dp, end = 16.dp, top = top, bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            content()
        }
        if (title != null) {
            CompositionLocalProvider(LocalHazeState provides haze) { GlassTopBar(title, Modifier.align(Alignment.TopCenter)) }
        }
    }
}

/** Secondary copy under a title. */
@Composable
fun MutedText(text: String, modifier: Modifier = Modifier) {
    Text(text, modifier = modifier, color = LocalOmniColors.current.muted, style = MaterialTheme.typography.bodyMedium)
}
