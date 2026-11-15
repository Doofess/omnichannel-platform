package dev.omni.pilot.branch

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import dev.omni.pilot.media.LocalRemoteImages
import dev.omni.pilot.media.RemoteImage
import dev.omni.pilot.media.RemoteImages
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.glass.SCRIM_ALPHA

private const val POPUP_TARGET_PX = 1600

/**
 * A gallery picture popped out over the branch page (D413), opened at [index] of the page's gallery: the picture on a dimmed
 * scrim, with sideways swiping between the pictures. A [HorizontalPager] follows the layout direction, so in Hebrew the next
 * picture comes from the left, the way [dev.omni.pilot.media.ImageViewer] pages. A tap on the scrim or Android's back calls
 * [onClose]; there are no buttons. It is a window over the whole screen, so the scrim covers the system bars and the tab bar. Only the index is kept here: the pictures come from [state] on every composition, so a
 * re-read page reaches a popup that is already open. Tags `gallery-popup`, `gallery-popup-scrim`, `gallery-popup-pager`, `gallery-popup-page-<index>`.
 */
@Composable
internal fun GalleryPopup(
    state: BranchState,
    index: Int,
    images: RemoteImages,
    onClose: () -> Unit,
    onExpired: () -> Unit,
) {
    val ready = state as? BranchState.Ready ?: return
    val pictures = ready.info.gallery.take(GALLERY_MAX)
    if (pictures.isEmpty()) return
    val latest by rememberUpdatedState(pictures)
    val pager = rememberPagerState(initialPage = index.coerceIn(0, pictures.size - 1)) { latest.size }
    // A window of its own, like the app's other pop-ups (ui/glass/OmniDialog.kt): the scrim then covers the status bar and the
    // bottom bar too, the page under it is out of reach, and Android's back reaches the popup first.
    Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
    CompositionLocalProvider(LocalRemoteImages provides images) {
        Box(Modifier.fillMaxSize().testTag("gallery-popup"), contentAlignment = Alignment.Center) {
            // The scrim is a sibling behind the picture, so it takes the touches that miss the picture and the page under it gets none.
            Box(
                Modifier.fillMaxSize()
                    .background(Color.Black.copy(alpha = SCRIM_ALPHA))
                    .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null, onClickLabel = str(K.VIEWER_CLOSE), onClick = onClose)
                    .testTag("gallery-popup-scrim"),
            )
            HorizontalPager(
                pager,
                Modifier.windowInsetsPadding(WindowInsets.safeDrawing).fillMaxWidth().padding(16.dp).aspectRatio(1f).testTag("gallery-popup-pager"),
                pageSpacing = 16.dp,
            ) { page ->
                val pic = latest.getOrNull(page)
                if (pic != null) {
                    Box(Modifier.fillMaxSize().clip(RoundedCornerShape(12.dp)).testTag("gallery-popup-page-$page")) {
                        RemoteImage(
                            mediaId = pic.media_id,
                            url = pic.url,
                            contentDescription = str(K.VIEWER_PICTURE_OF, "n" to (page + 1), "total" to latest.size),
                            modifier = Modifier.fillMaxSize(),
                            targetPx = POPUP_TARGET_PX,
                            fallback = { Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator() } },
                            failure = { Banner(str(K.VIEWER_LOAD_FAILED), Modifier.testTag("gallery-popup-load-failed"), tone = BannerTone.Danger) },
                            onExpired = onExpired,
                            contentScale = ContentScale.Fit,
                        )
                    }
                }
            }
        }
    }
    }
}
