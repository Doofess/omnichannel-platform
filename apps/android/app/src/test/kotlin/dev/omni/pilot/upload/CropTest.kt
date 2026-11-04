package dev.omni.pilot.upload

import org.junit.Assert.assertEquals
import org.junit.Test

class CropTest {
    private val eps = 1e-5f

    private fun assertRect(l: Float, t: Float, r: Float, b: Float, got: CropRect) {
        assertEquals(l, got.left, eps)
        assertEquals(t, got.top, eps)
        assertEquals(r, got.right, eps)
        assertEquals(b, got.bottom, eps)
    }

    @Test fun `a square at zoom 1 is the largest centred square of a landscape picture`() =
        assertRect(0.125f, 0f, 0.875f, 1f, cropFor(4000, 3000, 1f, 1f, 0.5f, 0.5f))

    @Test fun `a wide frame at zoom 1 takes the full width and a centred strip of height`() {
        val h = (4000f / 2.4f) / 3000f
        assertRect(0f, (1f - h) / 2f, 1f, (1f + h) / 2f, cropFor(4000, 3000, 12f / 5f, 1f, 0.5f, 0.5f))
    }

    @Test fun `zoom 2 halves both spans`() {
        val r = cropFor(4000, 3000, 1f, 2f, 0.5f, 0.5f)
        assertEquals(0.375f, r.right - r.left, eps)
        assertEquals(0.5f, r.bottom - r.top, eps)
    }

    @Test fun `a centre at the corner clamps the rect to the top-left`() =
        assertRect(0f, 0f, 0.75f, 1f, cropFor(4000, 3000, 1f, 1f, 0f, 0f))

    @Test fun `a centre past the far corner clamps the rect to the bottom-right`() {
        val r = cropFor(4000, 3000, 1f, 2f, 5f, 5f)
        assertRect(1f - 0.375f, 0.5f, 1f, 1f, r)
    }

    @Test fun `zoom below 1 is 1 and zoom above 8 is 8`() {
        assertRect(0.125f, 0f, 0.875f, 1f, cropFor(4000, 3000, 1f, 0.5f, 0.5f, 0.5f))
        val r = cropFor(4000, 3000, 1f, 100f, 0.5f, 0.5f)
        assertEquals(0.75f / 8f, r.right - r.left, eps)
    }

    @Test fun `a portrait picture with a square frame keeps the full width`() {
        val r = cropFor(3000, 4000, 1f, 1f, 0.5f, 0.5f)
        assertRect(0f, 0.125f, 1f, 0.875f, r)
    }

    @Test fun `purposes map to a crop shape`() {
        assertEquals(CropShape.Square, PhotoPurpose.StaffPhoto.cropShape)
        assertEquals(CropShape.Square, PhotoPurpose.Gallery.cropShape)
        assertEquals(CropShape.Wide, PhotoPurpose.StaffBackground.cropShape)
        assertEquals(CropShape.Wide, PhotoPurpose.BranchBackground.cropShape)
        assertEquals(12f / 5f, CropShape.Wide.aspect, 0f)
    }
}
