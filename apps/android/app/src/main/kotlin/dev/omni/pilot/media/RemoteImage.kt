package dev.omni.pilot.media

import androidx.compose.foundation.Image
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.layout.ContentScale

/** The app's picture loader, provided by the root. Without one every [RemoteImage] shows its fallback. */
val LocalRemoteImages = staticCompositionLocalOf<RemoteImages?> { null }

/**
 * A stored picture. [fallback] shows while it loads, when it fails and when [mediaId] is null. When the fetch fails
 * (usually an expired signed link), [onExpired] fires once per `mediaId + url` pair, so the owning screen can read its
 * data again; a new link for the same file then loads. The same pair never reports twice, so there is no loop.
 * When [failure] is given, it replaces [fallback] once the load for the current link has failed.
 */
@Composable
fun RemoteImage(
    mediaId: String?,
    url: String?,
    contentDescription: String?,
    modifier: Modifier,
    targetPx: Int,
    fallback: @Composable () -> Unit = {},
    failure: (@Composable () -> Unit)? = null,
    onExpired: () -> Unit = {},
    contentScale: ContentScale = ContentScale.Crop,
) {
    val images = LocalRemoteImages.current
    val latestExpired by rememberUpdatedState(onExpired)
    val reported = remember { HashSet<String>() }
    var shown by remember(mediaId, url, targetPx, images) {
        mutableStateOf<ImageBitmap?>(if (mediaId != null) images?.cached(mediaId, targetPx) else null)
    }
    var failed by remember(mediaId, url, targetPx, images) { mutableStateOf(false) }
    if (mediaId != null && url != null && images != null) {
        LaunchedEffect(mediaId, url, targetPx, images) {
            if (shown != null) return@LaunchedEffect
            val loaded = images.load(mediaId, url, targetPx)
            if (loaded != null) {
                shown = loaded
            } else {
                failed = true
                if (reported.add("$mediaId\n$url")) {
                    latestExpired()
                }
            }
        }
    }
    val bitmap = shown
    if (bitmap == null) {
        if (failed && failure != null) failure() else fallback()
    } else {
        Image(bitmap, contentDescription, modifier, contentScale = contentScale)
    }
}
