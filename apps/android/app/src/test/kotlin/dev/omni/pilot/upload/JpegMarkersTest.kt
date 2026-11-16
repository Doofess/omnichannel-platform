package dev.omni.pilot.upload

import org.junit.Assert.assertEquals
import org.junit.Test

class JpegMarkersTest {
    private fun b(vararg v: Int) = ByteArray(v.size) { v[it].toByte() }

    private fun seg(marker: Int, payload: ByteArray): ByteArray {
        val len = payload.size + 2
        return b(0xff, marker, len shr 8, len and 0xff) + payload
    }

    private val jfif = seg(0xe0, "JFIF\u0000".toByteArray() + b(1, 1, 0, 0, 1, 0, 1, 0, 0))
    private val sof = seg(0xc0, b(8, 0, 2, 0, 3, 1, 1, 0x11, 0))
    private val sos = seg(0xda, b(1, 1, 0, 0, 63, 0)) + b(0x12, 0xff, 0x00, 0x34)
    private val soi = b(0xff, 0xd8)
    private val eoi = b(0xff, 0xd9)

    private fun file(vararg parts: ByteArray) = parts.fold(soi) { a, p -> a + p } + eoi

    @Test
    fun `a clean file is ok and a file with a comment, APP1, a thumbnail, trailing bytes or a cut end is not`() {
        assertEquals("ok", scanJpeg(file(jfif, sof, sos)))
        assertEquals("metadata:APP1", scanJpeg(file(jfif, seg(0xe1, "Exif\u0000\u0000".toByteArray()), sof, sos)))
        assertEquals("metadata:COM", scanJpeg(file(jfif, seg(0xfe, "hi".toByteArray()), sof, sos)))
        val thumb = seg(0xe0, "JFIF\u0000".toByteArray() + b(1, 1, 0, 0, 1, 0, 1, 1, 1, 9, 9, 9))
        assertEquals("metadata:APP0", scanJpeg(file(thumb, sof, sos)))
        assertEquals("metadata:TRAILING", scanJpeg(file(jfif, sof, sos) + b(0)))
        assertEquals("malformed", scanJpeg(file(jfif, sof, sos).copyOf(20)))
        assertEquals("malformed", scanJpeg(b(1, 2, 3)))
    }

    @Test
    fun `the marker list stops at the scan`() {
        assertEquals(listOf(0xe0, 0xc0, 0xda), jpegMarkersBeforeScan(file(jfif, sof, sos)))
    }
}
