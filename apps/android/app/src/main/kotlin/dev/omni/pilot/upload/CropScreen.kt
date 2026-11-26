package dev.omni.pilot.upload

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.platform.LocalLayoutDirection
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.LocalBottomInset
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.theme.LocalOmniColors
import kotlin.math.roundToInt

private const val ZOOM_STEP = 1.25f
private val DIM = Color.Black.copy(alpha = 0.62f)

/**
 * The optional crop step (D342), a full-screen overlay. The frame stays fixed on screen and the picture moves under it:
 * drag pans, pinch or the zoom buttons zoom (1x to 8x). Everything is in picture coordinates through [cropFor], so a
 * right-to-left layout never mirrors the maths; the picture area is laid out left-to-right for the same reason.
 * Apply gives the rectangle, Skip means the whole picture (no such button when [onSkip] is null: a picture being cropped
 * again is already what it is), Back leaves without choosing.
 */
@Composable
fun CropScreen(
    image: ImageBitmap,
    shape: CropShape,
    onApply: (CropRect) -> Unit,
    onSkip: (() -> Unit)?,
    onBack: () -> Unit,
) {
    BackHandler(onBack = onBack)
    val c = LocalOmniColors.current
    var zoom by remember { mutableFloatStateOf(1f) }
    var cx by remember { mutableFloatStateOf(0.5f) }
    var cy by remember { mutableFloatStateOf(0.5f) }
    var area by remember { mutableStateOf(IntSize.Zero) }
    val margin = with(LocalDensity.current) { 16.dp.toPx() }

    fun rect() = cropFor(image.width, image.height, shape.aspect, zoom, cx, cy)

    // The frame on screen: the largest of the shape's aspect that fits the area inside the margin.
    val frameW = minOf(area.width - 2 * margin, (area.height - 2 * margin) * shape.aspect).coerceAtLeast(1f)
    val frameH = frameW / shape.aspect

    fun set(nextZoom: Float, nextCx: Float, nextCy: Float) {
        val r = cropFor(image.width, image.height, shape.aspect, nextZoom, nextCx, nextCy)
        zoom = nextZoom.coerceIn(1f, MAX_CROP_ZOOM)
        cx = (r.left + r.right) / 2f
        cy = (r.top + r.bottom) / 2f
    }

    Box(Modifier.fillMaxSize().background(Color.Black).testTag("crop-screen")) {
    // The overlay covers the editor, so touches must not reach it. The blocker is a sibling behind
    // the content: consuming in a parent would cancel button taps that include a move event.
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
    Column(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(str(K.CROP_TITLE), color = Color.White, modifier = Modifier.fillMaxWidth(), textAlign = TextAlign.Start)
            Text(str(K.CROP_HINT), color = Color(0xFFD0D0D0), modifier = Modifier.fillMaxWidth(), textAlign = TextAlign.Start)
        }
        CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
            Box(
                Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .clipToBounds()
                    .onSizeChanged { area = it }
                    .pointerInput(shape, image) {
                        detectTransformGestures { _, pan, gesture, _ ->
                            val r = rect()
                            val scale = frameW / ((r.right - r.left) * image.width)
                            set(
                                zoom * gesture,
                                cx - pan.x / (scale * image.width),
                                cy - pan.y / (scale * image.height),
                            )
                        }
                    },
                contentAlignment = Alignment.Center,
            ) {
                Canvas(Modifier.fillMaxSize()) {
                    val r = rect()
                    val scale = frameW / ((r.right - r.left) * image.width)
                    val left = (size.width - frameW) / 2f
                    val top = (size.height - frameH) / 2f
                    drawImage(
                        image,
                        dstOffset = IntOffset((left - r.left * image.width * scale).roundToInt(), (top - r.top * image.height * scale).roundToInt()),
                        dstSize = IntSize((image.width * scale).roundToInt(), (image.height * scale).roundToInt()),
                    )
                    // Dim everything outside the frame.
                    drawRect(DIM, Offset.Zero, Size(size.width, top))
                    drawRect(DIM, Offset(0f, top + frameH), Size(size.width, size.height - top - frameH))
                    drawRect(DIM, Offset(0f, top), Size(left, frameH))
                    drawRect(DIM, Offset(left + frameW, top), Size(size.width - left - frameW, frameH))
                }
                val density = LocalDensity.current
                Box(
                    Modifier
                        .size(with(density) { frameW.toDp() }, with(density) { frameH.toDp() })
                        .border(2.dp, c.accent)
                        .testTag("crop-frame"),
                )
            }
        }
        Column(
            Modifier.fillMaxWidth().background(c.bg).padding(bottom = LocalBottomInset.current).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                OmniButton(
                    str(K.VIEWER_ZOOM_OUT),
                    { set(zoom / ZOOM_STEP, cx, cy) },
                    Modifier.weight(1f).testTag("crop-zoom-out"),
                    variant = ButtonVariant.Secondary,
                )
                OmniButton(
                    str(K.VIEWER_ZOOM_IN),
                    { set(zoom * ZOOM_STEP, cx, cy) },
                    Modifier.weight(1f).testTag("crop-zoom-in"),
                    variant = ButtonVariant.Secondary,
                )
            }
            OmniButton(str(K.CROP_APPLY), { onApply(rect()) }, Modifier.testTag("crop-apply"))
            if (onSkip != null) OmniButton(str(K.CROP_SKIP), onSkip, Modifier.testTag("crop-skip"), variant = ButtonVariant.Secondary)
        }
    }
    }
}
