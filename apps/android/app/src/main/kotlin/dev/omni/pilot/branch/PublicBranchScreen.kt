package dev.omni.pilot.branch

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Box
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
import dev.omni.pilot.ui.Screen
import dev.omni.pilot.ui.TitleIcons

/**
 * The branch page before sign-in (D208, D232), opened from the sign-in and pending screens: the same page as the tab but
 * without the team, and it reads with no credentials. Android's back (button or gesture) calls [onBack]; the page has no Back button of its own.
 * Tag `branch-public`.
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
        // While the popup is open the page behind it is out of the accessibility tree, so TalkBack lands on the popup.
        Screen(title = str(K.BRANCH_TITLE), icon = TitleIcons.Place, modifier = if (gallery != null) Modifier.clearAndSetSemantics {} else Modifier) {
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
            GalleryPopup(state, i, images, onClose = { gallery = null }, onExpired = { model.onMediaExpired() })
        }
    }
}
