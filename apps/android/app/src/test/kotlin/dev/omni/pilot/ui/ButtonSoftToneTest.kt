package dev.omni.pilot.ui

import android.graphics.Bitmap
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.setOmni
import dev.omni.pilot.ui.theme.LocalOmniColors
import dev.omni.pilot.ui.theme.Tokens
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The primary buttons and the round yellow pencil are filled with the soft tone; the bright accent is for marks (D533). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ButtonSoftToneTest {
    @get:Rule val rule = createComposeRule()

    private fun share(bitmap: Bitmap, colour: Int): Float {
        var hits = 0
        for (x in 0 until bitmap.width) for (y in 0 until bitmap.height) {
            val p = bitmap.getPixel(x, y)
            if (listOf(16, 8, 0).all { s -> kotlin.math.abs(((p shr s) and 0xFF) - ((colour shr s) and 0xFF)) <= 12 }) hits++
        }
        return hits.toFloat() / (bitmap.width * bitmap.height)
    }

    private fun softShare(tag: String, content: @androidx.compose.runtime.Composable () -> Unit): Float {
        var soft = Color.Unspecified
        rule.setOmni(Lang.he) {
            soft = LocalOmniColors.current.accentSoft
            content()
        }
        rule.waitForIdle()
        return share(rule.onNodeWithTag(tag).captureToImage().asAndroidBitmap(), soft.toArgb())
    }

    @Test fun `the primary button is filled with the soft tone`() {
        val s = softShare("b") { OmniButton("Save", onClick = {}, modifier = Modifier.testTag("b")) }
        assertTrue("share $s", s > 0.4f)
    }

    @Test fun `the round yellow pencil is filled with the soft tone`() {
        val s = softShare("e") { EditButton("Edit", onClick = {}, modifier = Modifier.testTag("e")) }
        assertTrue("share $s", s > 0.4f)
    }

    @Test fun `the add button is filled with the soft tone`() {
        val s = softShare("f") { AddFab(onClick = {}, contentDescription = "Add", modifier = Modifier.testTag("f")) }
        assertTrue("share $s", s > 0.3f)
    }

    @Test fun `the calendar's round Today button is filled with the soft tone, like its arrows`() {
        val s = softShare("calendar-today") {
            dev.omni.pilot.calendar.CalendarTopBar(
                view = dev.omni.pilot.appointments.CalendarView.month, selected = java.time.LocalDate.of(2026, 10, 1),
                onView = {}, onToday = {},
            )
        }
        assertTrue("share $s", s > 0.4f)
    }

    @Test fun `a disabled primary button keeps the disabled fill, clearly apart from the soft tone in all four themes`() {
        val themes = listOf(Tokens.light, Tokens.dark, Tokens.gymbroLight, Tokens.gymbroDark)
        rule.setOmni(Lang.he) {
            androidx.compose.foundation.layout.Column {
                themes.forEachIndexed { i, palette ->
                    androidx.compose.runtime.CompositionLocalProvider(LocalOmniColors provides palette) {
                        OmniButton("Save", onClick = {}, enabled = false, modifier = Modifier.testTag("d$i"))
                    }
                }
            }
        }
        rule.waitForIdle()
        themes.forEachIndexed { i, palette ->
            val s = share(rule.onNodeWithTag("d$i").captureToImage().asAndroidBitmap(), palette.accentSoft.toArgb())
            assertTrue("theme $i: share $s", s < 0.05f)
        }
    }
}
