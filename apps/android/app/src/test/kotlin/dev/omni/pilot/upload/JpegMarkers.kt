package dev.omni.pilot.upload

/** Test-only JPEG walkers. [scanJpeg] is a port of `scanJpeg` in packages/booking-domain/src/image-scan.ts (D428). */

private fun ByteArray.at(i: Int): Int = if (i >= 0 && i < size) this[i].toInt() and 0xff else -1

/** The markers (second byte of each FF xx) found before the first SOS, in order, ending with 0xDA when there is one. */
fun jpegMarkersBeforeScan(bytes: ByteArray): List<Int> {
    val out = ArrayList<Int>()
    if (bytes.at(0) != 0xff || bytes.at(1) != 0xd8) return out
    var at = 2
    while (true) {
        if (bytes.at(at) != 0xff) return out
        var m = at + 1
        while (bytes.at(m) == 0xff) m++
        val marker = bytes.at(m)
        if (marker < 0) return out
        out.add(marker)
        if (marker == 0xda || marker == 0xd9) return out
        at = m + 1
        if (marker == 0x01 || marker in 0xd0..0xd7) continue
        val length = bytes.at(at) * 256 + bytes.at(at + 1)
        if (bytes.at(at) < 0 || bytes.at(at + 1) < 0 || length < 2) return out
        at += length
    }
}

private val ALLOWED_APP = listOf(0xe0 to "JFIF\u0000", 0xe2 to "ICC_PROFILE\u0000", 0xee to "Adobe")

private fun startsWithId(bytes: ByteArray, at: Int, available: Int, id: String): Boolean {
    if (available < id.length) return false
    for (i in id.indices) if (bytes.at(at + i) != id[i].code) return false
    return true
}

private fun allowedApp(bytes: ByteArray, marker: Int, payload: Int, payloadLength: Int): Boolean {
    val entry = ALLOWED_APP.firstOrNull { it.first == marker && startsWithId(bytes, payload, payloadLength, it.second) } ?: return false
    if (marker == 0xe0) return payloadLength == 14 && bytes.at(payload + 12) == 0 && bytes.at(payload + 13) == 0
    if (marker == 0xee) return payloadLength == 12
    return entry.first == 0xe2
}

private fun isFrameHeader(m: Int) = m in 0xc0..0xcf && m != 0xc4 && m != 0xc8 && m != 0xcc

private fun isTableOrScan(m: Int) = m == 0xc4 || m == 0xcc || m == 0xdb || m == 0xdd || m == 0xda

/** "ok", "metadata:<found>" (APPn, COM, TRAILING) or "malformed", by the same rule as the server's scanner. */
fun scanJpeg(bytes: ByteArray): String {
    val n = bytes.size
    if (bytes.at(0) != 0xff || bytes.at(1) != 0xd8) return "malformed"
    var at = 2
    var width = -1
    var sawScan = false
    while (true) {
        if (bytes.at(at) != 0xff) return "malformed"
        var m = at + 1
        while (bytes.at(m) == 0xff) m++
        val marker = bytes.at(m)
        if (marker < 0 || marker == 0x00 || marker == 0xd8) return "malformed"
        if (marker == 0xd9) {
            if (!sawScan || width < 0) return "malformed"
            return if (m + 1 < n) "metadata:TRAILING" else "ok"
        }
        at = m + 1
        if (marker == 0x01 || marker in 0xd0..0xd7) continue

        val length = bytes.at(at) * 256 + bytes.at(at + 1)
        if (bytes.at(at) < 0 || bytes.at(at + 1) < 0 || length < 2 || at + length > n) return "malformed"
        val payload = at + 2
        val payloadLength = length - 2

        if (marker in 0xe0..0xef) {
            if (!allowedApp(bytes, marker, payload, payloadLength)) return "metadata:APP${marker - 0xe0}"
        } else if (marker == 0xfe) {
            return "metadata:COM"
        } else if (isFrameHeader(marker)) {
            if (payloadLength < 5 || width >= 0) return "malformed"
            val height = bytes.at(payload + 1) * 256 + bytes.at(payload + 2)
            width = bytes.at(payload + 3) * 256 + bytes.at(payload + 4)
            if (width == 0 || height == 0) return "malformed"
        } else if (!isTableOrScan(marker)) {
            return "malformed"
        }
        at += length

        if (marker == 0xda) {
            sawScan = true
            while (true) {
                var ff = at
                while (ff < n && bytes.at(ff) != 0xff) ff++
                if (ff >= n) return "malformed"
                var j = ff + 1
                while (bytes.at(j) == 0xff) j++
                val next = bytes.at(j)
                if (next < 0) return "malformed"
                if (next == 0x00 || next in 0xd0..0xd7) {
                    at = j + 1
                    continue
                }
                at = ff
                break
            }
        }
    }
}
