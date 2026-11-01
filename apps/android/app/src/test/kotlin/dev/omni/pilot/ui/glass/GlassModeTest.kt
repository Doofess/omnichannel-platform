package dev.omni.pilot.ui.glass

import org.junit.Assert.assertEquals
import org.junit.Test

class GlassModeTest {
    @Test fun `api 30 is translucent`() {
        assertEquals(GlassMode.Translucent, resolveGlassMode(sdk = 30, crossWindowBlurEnabled = false, highContrast = false))
        assertEquals(GlassMode.Translucent, resolveGlassMode(sdk = 30, crossWindowBlurEnabled = true, highContrast = false))
    }

    @Test fun `api 31 with blur on is blur`() {
        assertEquals(GlassMode.Blur, resolveGlassMode(sdk = 31, crossWindowBlurEnabled = true, highContrast = false))
    }

    @Test fun `api 31 with blur off (battery saver) is translucent`() {
        assertEquals(GlassMode.Translucent, resolveGlassMode(sdk = 31, crossWindowBlurEnabled = false, highContrast = false))
    }

    @Test fun `high contrast is always solid`() {
        assertEquals(GlassMode.Solid, resolveGlassMode(sdk = 35, crossWindowBlurEnabled = true, highContrast = true))
        assertEquals(GlassMode.Solid, resolveGlassMode(sdk = 26, crossWindowBlurEnabled = false, highContrast = true))
    }
}
