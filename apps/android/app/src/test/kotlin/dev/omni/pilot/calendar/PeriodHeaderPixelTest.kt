package dev.omni.pilot.calendar

import android.graphics.Bitmap
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.setOmni
import dev.omni.pilot.ui.theme.LocalOmniColors
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The stepper's arrows and Today wear the theme's soft tone, as every button does (D418, revised by D533). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PeriodHeaderPixelTest {
    @get:Rule val rule = createComposeRule()

    private fun share(bitmap: Bitmap, colour: Int): Float {
        var hits = 0
        for (x in 0 until bitmap.width) for (y in 0 until bitmap.height) {
            val p = bitmap.getPixel(x, y)
            val close = listOf(16, 8, 0).all { s -> kotlin.math.abs(((p shr s) and 0xFF) - ((colour shr s) and 0xFF)) <= 12 }
            if (close) hits++
        }
        return hits.toFloat() / (bitmap.width * bitmap.height)
    }

    @Test fun `previous, next and Today are filled with the soft tone`() {
        var accent = Color.Unspecified
        rule.setOmni(Lang.he) {
            accent = LocalOmniColors.current.accentSoft
            PeriodHeader("Week 3", "Earlier", "Later", {}, {}, "ph", onToday = {})
        }
        rule.waitForIdle()
        for (tag in listOf("ph-prev", "ph-next", "ph-today")) {
            val s = share(rule.onNodeWithTag(tag).captureToImage().asAndroidBitmap(), accent.toArgb())
            assertTrue("$tag is $s accent", s > 0.4f)
        }
    }
}
