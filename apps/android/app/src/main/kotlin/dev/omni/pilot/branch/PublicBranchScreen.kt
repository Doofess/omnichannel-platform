package dev.omni.pilot.branch

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import dev.omni.pilot.appointments.detail.ExternalLinks
import dev.omni.pilot.media.RemoteImages
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.Screen
import dev.omni.pilot.ui.theme.LocalOmniColors

/**
 * The branch page before sign-in (D208, D232), opened from the sign-in and pending screens: the same page as the tab but
 * without the team, and it reads with no credentials. Back (the button or the system gesture) calls [onBack]. Tags
 * `branch-public`, `branch-public-back`.
 */
@Composable
fun PublicBranchScreen(
    model: BranchModel,
    lang: Lang,
    today: java.time.LocalDate,
    images: RemoteImages,
    links: ExternalLinks,
    onBack: () -> Unit,
) {
    val state by model.state.collectAsState()
    var gallery by remember { mutableStateOf<Int?>(null) }
    LaunchedEffect(model) { model.load() }
    BackHandler(onBack = onBack)
    Box(Modifier.fillMaxSize().testTag("branch-public")) {
        // While a viewer is open the page behind it is out of the accessibility tree, so TalkBack lands on the viewer.
        Screen(title = str(K.BRANCH_TITLE), modifier = if (gallery != null) Modifier.clearAndSetSemantics {} else Modifier) {
            OmniButton(str(K.COMMON_BACK), onClick = onBack, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("branch-public-back"))
            BranchPage(
                state = state,
                lang = lang,
                today = today,
                images = images,
                links = links,
                onRetry = { model.load() },
                onExpired = { model.onMediaExpired() },
                onOpenGallery = { gallery = it },
            )
        }
        gallery?.let { i ->
            // This page is outside the tab Scaffold, so the viewer clears the system bars itself and paints the status-bar strip.
            Box(Modifier.fillMaxSize().background(LocalOmniColors.current.bg).windowInsetsPadding(WindowInsets.safeDrawing)) {
                GalleryViewer(state, i, images, onClose = { gallery = null }, onExpired = { model.onMediaExpired() })
            }
        }
    }
}
