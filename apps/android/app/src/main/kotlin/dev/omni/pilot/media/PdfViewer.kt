package dev.omni.pilot.media

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.LocalBottomInset
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.theme.LocalOmniColors
import java.io.File
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.withContext

/** Zoom steps; 1 is fit to width. */
private val ZOOM_STEPS = listOf(0.5f, 0.75f, 1f, 1.25f, 1.5f, 2f, 3f, 4f)
private const val FIT_STEP = 2

/** Ends the render collection so the effect's `finally` frees the document at once. */
private class RenderFailed : Exception()

private sealed interface PdfState {
    data object Loading : PdfState
    data object Failed : PdfState
    class Ready(val pages: PdfPages) : PdfState
}

/**
 * A PDF certificate, full screen over the tab (plan 37 rulings 2 and 6). The file is fetched and opened here and is
 * gone when this leaves the composition, whichever way: the pages close first, then the file is deleted.
 * The first failed fetch asks the owner to re-read ([onExpired], the link has probably expired); a later failure or a
 * file that cannot be opened only shows the message. A new [url] fetches again.
 */
@Composable
fun PdfViewer(
    url: String,
    title: String,
    fetch: suspend (String) -> File?,
    open: (File) -> PdfPages? = ::openPdfPages,
    onClose: () -> Unit,
    onExpired: () -> Unit,
) {
    val latestFetch by rememberUpdatedState(fetch)
    val latestOpen by rememberUpdatedState(open)
    val latestExpired by rememberUpdatedState(onExpired)
    val reported = remember { booleanArrayOf(false) }
    var state by remember { mutableStateOf<PdfState>(PdfState.Loading) }
    var page by remember(url) { mutableIntStateOf(0) }
    var zoomStep by remember(url) { mutableIntStateOf(FIT_STEP) }
    var viewWidth by remember { mutableIntStateOf(0) }
    var bitmap by remember(url) { mutableStateOf<ImageBitmap?>(null) }

    // One coroutine owns the file, the pages and every render, so on leaving the order is fixed: the render in progress
    // ends, the pages close, then the file is deleted.
    LaunchedEffect(url) {
        state = PdfState.Loading
        var file: File? = null
        var pages: PdfPages? = null
        try {
            file = latestFetch(url)
            if (file == null) {
                if (!reported[0]) {
                    reported[0] = true
                    latestExpired()
                }
                state = PdfState.Failed
                return@LaunchedEffect
            }
            // Not cancellable, and kept in [pages] inside the block: resuming into an already-cancelled effect can throw
            // before the result is returned, and a document opened just as the viewer leaves must still be closed below.
            val opened = withContext(NonCancellable + Dispatchers.IO) { latestOpen(file).also { pages = it } }
            if (opened == null) {
                state = PdfState.Failed
                return@LaunchedEffect
            }
            state = PdfState.Ready(opened)
            try {
                snapshotFlow { Triple(page, ZOOM_STEPS[zoomStep], viewWidth) }.collectLatest { (index, zoom, width) ->
                    if (width <= 0) return@collectLatest
                    try {
                        bitmap = opened.render(index, (width * zoom).toInt()).asImageBitmap()
                    } catch (e: CancellationException) {
                        throw e
                    } catch (_: Exception) {
                        state = PdfState.Failed
                        throw RenderFailed()
                    } catch (_: OutOfMemoryError) {
                        // A page bitmap that does not fit is an Error, not an Exception; treat it like any render failure.
                        state = PdfState.Failed
                        throw RenderFailed()
                    }
                }
            } catch (_: RenderFailed) {
                // The viewer shows the message; the `finally` below closes the pages and deletes the file now.
            }
        } finally {
            withContext(NonCancellable + Dispatchers.IO) {
                runCatching { pages?.close() }
                file?.delete()
            }
        }
    }

    BackHandler(onBack = onClose)
    val c = LocalOmniColors.current
    Box(Modifier.fillMaxSize().background(c.bg).testTag("pdf-viewer")) {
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
        Text(title, color = c.text, fontWeight = FontWeight.SemiBold, modifier = Modifier.fillMaxWidth())
        when (val current = state) {
            PdfState.Loading -> Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) {
                Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    CircularProgressIndicator()
                    MutedText(str(K.CERTIFICATE_LOADING))
                }
            }

            PdfState.Failed -> Column(Modifier.weight(1f).fillMaxWidth()) {
                Banner(str(K.CERTIFICATE_PDF_UNREADABLE), tone = BannerTone.Danger)
            }

            is PdfState.Ready -> {
                MutedText(str(K.VIEWER_PAGE_OF, "page" to page + 1, "total" to current.pages.count))
                BoxWithConstraints(Modifier.weight(1f).fillMaxWidth().testTag("pdf-page-area")) {
                    val areaWidth = maxWidth
                    val widthPx = with(LocalDensity.current) { areaWidth.roundToPx() }
                    LaunchedEffect(widthPx) { viewWidth = widthPx }
                    val shown = bitmap
                    val zoom = ZOOM_STEPS[zoomStep]
                    Box(
                        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).horizontalScroll(rememberScrollState()),
                        contentAlignment = Alignment.TopCenter,
                    ) {
                        if (shown == null) {
                            CircularProgressIndicator(Modifier.padding(24.dp))
                        } else {
                            Image(
                                shown,
                                title,
                                Modifier.width(areaWidth * zoom),
                                contentScale = ContentScale.FillWidth,
                            )
                        }
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    OmniButton(
                        str(K.VIEWER_PREVIOUS_PAGE), { page -= 1 }, Modifier.weight(1f).testTag("viewer-previous-page"),
                        variant = ButtonVariant.Secondary, enabled = page > 0,
                    )
                    OmniButton(
                        str(K.VIEWER_NEXT_PAGE), { page += 1 }, Modifier.weight(1f).testTag("viewer-next-page"),
                        variant = ButtonVariant.Secondary, enabled = page < current.pages.count - 1,
                    )
                }
                Row(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    OmniButton(
                        str(K.VIEWER_ZOOM_OUT), { zoomStep -= 1 }, Modifier.weight(1f).testTag("viewer-zoom-out"),
                        variant = ButtonVariant.Secondary, enabled = zoomStep > 0,
                    )
                    Text(
                        "${(ZOOM_STEPS[zoomStep] * 100).toInt()}%",
                        color = c.text,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.width(64.dp).testTag("pdf-zoom"),
                    )
                    OmniButton(
                        str(K.VIEWER_ZOOM_IN), { zoomStep += 1 }, Modifier.weight(1f).testTag("viewer-zoom-in"),
                        variant = ButtonVariant.Secondary, enabled = zoomStep < ZOOM_STEPS.lastIndex,
                    )
                }
                OmniButton(
                    str(K.VIEWER_FIT), { zoomStep = FIT_STEP }, Modifier.testTag("viewer-fit"),
                    variant = ButtonVariant.Secondary, enabled = zoomStep != FIT_STEP,
                )
            }
        }
        OmniButton(str(K.VIEWER_CLOSE), onClose, Modifier.testTag("viewer-close"))
    }
    }
}
