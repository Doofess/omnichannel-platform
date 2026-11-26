package dev.omni.pilot.upload

import androidx.activity.ComponentActivity
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.center
import androidx.compose.ui.test.down
import androidx.compose.ui.test.moveBy
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.up
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.testing.setOmni
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CropScreenTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private val applied = mutableListOf<CropRect>()
    private var skipped = 0
    private var backed = 0

    private fun show(shape: CropShape = CropShape.Square, skip: (() -> Unit)? = { skipped++ }) = rule.setOmni(Lang.he) {
        CropScreen(ImageBitmap(400, 300), shape, { applied += it }, skip, { backed++ })
    }

    @Test fun `apply with no gesture gives the centred zoom 1 rect`() {
        show()
        rule.onNodeWithTag("crop-apply").performClick()
        val r = applied.single()
        assertEquals(0.125f, r.left, 1e-4f)
        assertEquals(0f, r.top, 1e-4f)
        assertEquals(0.875f, r.right, 1e-4f)
        assertEquals(1f, r.bottom, 1e-4f)
    }

    @Test fun `two zoom in presses divide the spans by 1_5625`() {
        show()
        rule.onNodeWithTag("crop-zoom-in").performClick()
        rule.onNodeWithTag("crop-zoom-in").performClick()
        rule.onNodeWithTag("crop-apply").performClick()
        val r = applied.single()
        assertEquals(0.75f / 1.5625f, r.right - r.left, 1e-4f)
        assertEquals(1f / 1.5625f, r.bottom - r.top, 1e-4f)
        assertEquals(0.5f, (r.left + r.right) / 2f, 1e-4f)
    }

    @Test fun `zoom out at zoom 1 stays at zoom 1`() {
        show()
        rule.onNodeWithTag("crop-zoom-out").performClick()
        rule.onNodeWithTag("crop-apply").performClick()
        assertEquals(0.75f, applied.single().right - applied.single().left, 1e-4f)
    }

    @Test fun `a tap with a small move still applies`() {
        show()
        rule.onNodeWithTag("crop-apply").performTouchInput { down(center); moveBy(Offset(1f, 0f)); up() }
        assertEquals(1, applied.size)
    }

    @Test fun `skip calls onSkip and not onApply`() {
        show()
        rule.onNodeWithTag("crop-skip").performClick()
        assertEquals(1, skipped)
        assertTrue(applied.isEmpty())
    }

    @Test fun `system back calls onBack`() {
        show()
        rule.runOnUiThread { rule.activity.onBackPressedDispatcher.onBackPressed() }
        assertEquals(1, backed)
    }

    @Test fun `the frame and the title and hint are shown`() {
        show(CropShape.Wide)
        rule.onNodeWithTag("crop-frame").assertExists()
        rule.onNodeWithText(hebrew("crop.title")).assertExists()
        rule.onNodeWithText(hebrew("crop.hint")).assertExists()
    }

    @Test fun `with no skip action there is no whole-picture button, and Apply and Back still work`() {
        show(skip = null)
        rule.onNodeWithTag("crop-skip").assertDoesNotExist()
        rule.onNodeWithTag("crop-apply").performClick()
        assertEquals(1, applied.size)
        rule.runOnUiThread { rule.activity.onBackPressedDispatcher.onBackPressed() }
        assertEquals(1, backed)
    }
}
