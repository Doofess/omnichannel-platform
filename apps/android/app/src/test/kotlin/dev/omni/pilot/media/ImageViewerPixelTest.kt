package dev.omni.pilot.media

import android.graphics.Bitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.geometry.Offset
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.setOmni
import java.awt.image.BufferedImage
import java.io.ByteArrayOutputStream
import javax.imageio.ImageIO
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertFalse
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Native graphics: only real drawing shows whether a zoomed picture spills over the controls around it. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class ImageViewerPixelTest {
    @get:Rule val rule = createComposeRule()

    private fun redPng(): ByteArray {
        val image = BufferedImage(200, 200, BufferedImage.TYPE_INT_RGB)
        for (y in 0 until 200) for (x in 0 until 200) image.setRGB(x, y, 0xFF0000)
        return ByteArrayOutputStream().also { ImageIO.write(image, "png", it) }.toByteArray()
    }

    private fun hasRed(bitmap: Bitmap): Boolean {
        for (y in 0 until bitmap.height) for (x in 0 until bitmap.width) {
            val p = bitmap.getPixel(x, y)
            if (android.graphics.Color.red(p) > 200 && android.graphics.Color.green(p) < 60 && android.graphics.Color.blue(p) < 60) return true
        }
        return false
    }

    @Test fun `a zoomed picture does not draw over the title or the buttons`() {
        val bytes = redPng()
        val loader = RemoteImages(OkHttpClient.Builder().addInterceptor(Interceptor { chain ->
            Response.Builder().request(chain.request()).protocol(Protocol.HTTP_1_1).code(200).message("m")
                .body(bytes.toResponseBody("image/png".toMediaType())).build()
        }).build())
        rule.setOmni(Lang.en) { ImageViewer(listOf(ViewerImage("m1", "https://x/1", "red")), 0, loader, {}, {}) }
        rule.waitUntil(5_000) { loader.cached("m1", 2048) != null }
        rule.waitForIdle()
        rule.onNodeWithTag("viewer-pager").performTouchInput {
            val l = Offset(center.x - 20f, center.y)
            val r = Offset(center.x + 20f, center.y)
            down(0, l)
            down(1, r)
            // One move: events inside one frame see the same scale, so a single big spread reaches the 4x cap.
            updatePointerTo(0, Offset(center.x - width * 0.4f, center.y))
            updatePointerTo(1, Offset(center.x + width * 0.4f, center.y))
            move()
        }
        // The fingers stay down: a lift in the same frame would see the old scale and reset it.
        rule.waitForIdle()
        assertFalse("red over the title", hasRed(rule.onNodeWithTag("viewer-title").captureToImage().asAndroidBitmap()))
        assertFalse("red over Previous", hasRed(rule.onNodeWithTag("viewer-previous").captureToImage().asAndroidBitmap()))
    }
}
