package dev.omni.pilot.media

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChanged
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.LocalBottomInset
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.theme.LocalOmniColors
import kotlinx.coroutines.launch

/** One picture to show. The caller builds the list from its model's current state on every composition (ruling 7). */
data class ViewerImage(val mediaId: String, val url: String, val description: String)

private const val MAX_ZOOM = 4f
private const val VIEWER_TARGET_PX = 2048

/**
 * The gallery or certificate pictures full screen over the tab (plan 37 ruling 6): swipe or Previous/Next, pinch from
 * 1x to 4x, Back or Close to leave. Only the page index is kept here; the pictures come from [images], so a re-read of
 * the owning screen reaches a viewer that is already open. Swiping is off while zoomed in, and zoom resets on a new page.
 */
@Composable
fun ImageViewer(
    images: List<ViewerImage>,
    start: Int,
    imagesLoader: RemoteImages,
    onClose: () -> Unit,
    onExpired: () -> Unit,
) {
    val latest by rememberUpdatedState(images)
    val pager = rememberPagerState(initialPage = start.coerceIn(0, (images.size - 1).coerceAtLeast(0))) { latest.size }
    val scope = rememberCoroutineScope()
    var scale by remember { mutableFloatStateOf(1f) }
    var offset by remember { mutableStateOf(Offset.Zero) }
    LaunchedEffect(pager.currentPage) {
        scale = 1f
        offset = Offset.Zero
    }
    BackHandler(onBack = onClose)
    val c = LocalOmniColors.current
    CompositionLocalProvider(LocalRemoteImages provides imagesLoader) {
        Box(Modifier.fillMaxSize().background(c.bg).testTag("image-viewer")) {
            // The viewer covers the tab, so touches must not reach it. The blocker is a sibling behind the
            // content: consuming in a parent would cancel button taps that include a move event.
            // The padding is on the content, so the blocker covers the whole viewer, edges included.
            Spacer(
                Modifier.fillMaxSize().pointerInput(Unit) {
                    awaitEachGesture {
                        awaitFirstDown(requireUnconsumed = false)
                        do {
                            val event = awaitPointerEvent()
                            event.changes.forEach { it.consume() }
                        } while (event.changes.any { it.pressed })
                    }
                },
            )
        Column(Modifier.fillMaxSize().padding(bottom = LocalBottomInset.current).padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            val total = images.size
            if (total > 0) {
                Text(
                    str(K.VIEWER_PICTURE_OF, "n" to pager.currentPage + 1, "total" to total),
                    color = c.text,
                    modifier = Modifier.fillMaxWidth().testTag("viewer-title"),
                )
            }
            HorizontalPager(
                pager,
                // A zoomed picture is cut at the pager, so it does not cover the title or the buttons.
                Modifier.weight(1f).fillMaxWidth().clipToBounds().testTag("viewer-pager"),
                userScrollEnabled = scale <= 1f,
            ) { index ->
                val image = latest.getOrNull(index)
                if (image != null) {
                    ZoomablePage(
                        image = image,
                        current = index == pager.currentPage,
                        scale = scale,
                        offset = offset,
                        onTransform = { s, o -> scale = s; offset = o },
                        onExpired = onExpired,
                    )
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                OmniButton(
                    str(K.VIEWER_PREVIOUS),
                    { scope.launch { pager.animateScrollToPage(pager.currentPage - 1) } },
                    Modifier.weight(1f).testTag("viewer-previous"),
                    variant = ButtonVariant.Secondary,
                    enabled = pager.currentPage > 0,
                )
                OmniButton(
                    str(K.VIEWER_NEXT),
                    { scope.launch { pager.animateScrollToPage(pager.currentPage + 1) } },
                    Modifier.weight(1f).testTag("viewer-next"),
                    variant = ButtonVariant.Secondary,
                    enabled = pager.currentPage < total - 1,
                )
            }
            OmniButton(str(K.VIEWER_CLOSE), onClose, Modifier.testTag("viewer-close"))
        }
        }
    }
}

@Composable
private fun ZoomablePage(
    image: ViewerImage,
    current: Boolean,
    scale: Float,
    offset: Offset,
    onTransform: (Float, Offset) -> Unit,
    onExpired: () -> Unit,
) {
    var size by remember { mutableStateOf(IntSize.Zero) }
    val liveScale by rememberUpdatedState(scale)
    val liveOffset by rememberUpdatedState(offset)
    val liveTransform by rememberUpdatedState(onTransform)
    val shownScale = if (current) scale else 1f
    val shownOffset = if (current) offset else Offset.Zero
    Box(
        Modifier
            .fillMaxSize()
            .onSizeChanged { size = it }
            .pointerInput(current) {
                if (!current) return@pointerInput
                // A pinch, or a drag while zoomed in, is taken here; a one-finger drag at 1x is left to the pager.
                awaitEachGesture {
                    awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                    do {
                        val event = awaitPointerEvent(PointerEventPass.Main)
                        val cancelled = event.changes.any { it.isConsumed }
                        if (!cancelled && (event.changes.size >= 2 || liveScale > 1f)) {
                            val zoom = event.calculateZoom()
                            val pan = event.calculatePan()
                            val next = (liveScale * zoom).coerceIn(1f, MAX_ZOOM)
                            val limitX = (size.width * (next - 1f) / 2f).coerceAtLeast(0f)
                            val limitY = (size.height * (next - 1f) / 2f).coerceAtLeast(0f)
                            val moved = Offset(
                                (liveOffset.x + pan.x).coerceIn(-limitX, limitX),
                                (liveOffset.y + pan.y).coerceIn(-limitY, limitY),
                            )
                            liveTransform(next, if (next <= 1f) Offset.Zero else moved)
                            event.changes.forEach { if (it.positionChanged()) it.consume() }
                        }
                    } while (!cancelled && event.changes.any { it.pressed })
                }
            }
            .graphicsLayer {
                scaleX = shownScale
                scaleY = shownScale
                translationX = shownOffset.x
                translationY = shownOffset.y
            },
        contentAlignment = Alignment.Center,
    ) {
        RemoteImage(
            mediaId = image.mediaId,
            url = image.url,
            contentDescription = image.description,
            modifier = Modifier.fillMaxSize(),
            targetPx = VIEWER_TARGET_PX,
            fallback = { CircularProgressIndicator() },
            failure = {
                Banner(str(K.VIEWER_LOAD_FAILED), Modifier.testTag("viewer-load-failed"), tone = BannerTone.Danger)
            },
            onExpired = onExpired,
            contentScale = ContentScale.Fit,
        )
    }
}
