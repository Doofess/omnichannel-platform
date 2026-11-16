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

/** The widest target at which the small version (at most 480 px) is used; bigger views load the full picture. */
const val SMALL_TARGET_MAX_PX = 360

/**
 * A stored picture. [fallback] shows while it loads, when it fails and when [mediaId] is null. When the fetch fails
 * (usually an expired signed link), [onExpired] fires once per `mediaId + url` pair, so the owning screen can read its
 * data again; a new link for the same file then loads. The same pair never reports twice, so there is no loop.
 * When [smallUrl] is given and [targetPx] is at most [SMALL_TARGET_MAX_PX], that link is loaded instead of [url].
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
    smallUrl: String? = null,
) {
    val small = smallUrl != null && targetPx <= SMALL_TARGET_MAX_PX
    val variant = if (small) ImageVariant.Small else ImageVariant.Full
    val link = if (small) smallUrl else url
    val images = LocalRemoteImages.current
    val latestExpired by rememberUpdatedState(onExpired)
    val reported = remember { HashSet<String>() }
    var shown by remember(mediaId, link, variant, targetPx, images) {
        mutableStateOf<ImageBitmap?>(if (mediaId != null) images?.cached(mediaId, variant, targetPx) else null)
    }
    var failed by remember(mediaId, link, variant, targetPx, images) { mutableStateOf(false) }
    if (mediaId != null && link != null && images != null) {
        LaunchedEffect(mediaId, link, variant, targetPx, images) {
            if (shown != null) return@LaunchedEffect
            val loaded = images.load(mediaId, variant, link, targetPx)
            if (loaded != null) {
                shown = loaded
            } else {
                failed = true
                if (reported.add("$mediaId\n$link")) {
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
