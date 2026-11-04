package dev.omni.pilot.branch.edit

import java.math.BigDecimal
import java.math.BigInteger
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction

/** What a pasted Google Maps link or "lat, lng" text means: a pin ([Ok], with the Google place it names, if any) or why it cannot be read. */
sealed interface MapsParse {
    /** [placeRef] names the Google place the link points at: `cid:<decimal>` or a place id; null for a bare pin. */
    data class Ok(val lat: Double, val lng: Double, val placeRef: String?) : MapsParse

    /** [reason] is `short`, `range` or `unrecognised`. */
    data class Failed(val reason: String) : MapsParse
}

private const val NUMBER = """-?\d{1,3}(?:\.\d+)?"""

private val PATTERNS = listOf(
    // The place's own coordinates; a place URL's `@` is only the map's viewport centre, so this comes first.
    Regex("""!3d($NUMBER)!4d($NUMBER)"""),
    Regex("""@($NUMBER),($NUMBER)"""),
    Regex("""[?&](?:q|query|ll|center)=\s*($NUMBER)\s*,\s*($NUMBER)"""),
    Regex("""^\s*($NUMBER)\s*,\s*($NUMBER)\s*$"""),
)

private val SHORT_LINK = Regex("""(?:maps\.app\.goo\.gl|goo\.gl/maps)""", RegexOption.IGNORE_CASE)
private val CID = Regex("""!1s0x[0-9a-f]+:0x([0-9a-f]+)""", RegexOption.IGNORE_CASE)
private val PLACE_ID = Regex("""(?:query_place_id=|place_id:)([A-Za-z0-9_-]+)""")

/** The place a Google link names: the CID in `!1s0x<hex>:0x<hex>`, else a `query_place_id=` / `place_id:` id. */
private fun readPlaceRef(text: String): String? {
    CID.find(text)?.let { return "cid:" + BigInteger(it.groupValues[1], 16).toString() }
    return PLACE_ID.find(text)?.groupValues?.get(1)
}

/**
 * JavaScript's `decodeURIComponent`: `%XX` runs are UTF-8, a `+` stays a plus, and a stray `%` or invalid UTF-8 is an error
 * (null here), where the caller keeps the raw text.
 */
private fun decodeUriComponent(text: String): String? {
    if ('%' !in text) return text
    val out = StringBuilder()
    var i = 0
    while (i < text.length) {
        if (text[i] != '%') {
            out.append(text[i++])
            continue
        }
        val bytes = java.io.ByteArrayOutputStream()
        while (i < text.length && text[i] == '%') {
            val hex = text.substring(i + 1, minOf(i + 3, text.length))
            if (hex.length != 2 || !hex.all { it in '0'..'9' || it in 'a'..'f' || it in 'A'..'F' }) return null
            bytes.write(hex.toInt(16))
            i += 3
        }
        val decoder = Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT)
        out.append(runCatching { decoder.decode(ByteBuffer.wrap(bytes.toByteArray())).toString() }.getOrNull() ?: return null)
    }
    return out.toString()
}

/** Reads coordinates from a Google Maps link or plain "lat, lng" text. Short links need a network hop and are refused. */
fun parseMapsLink(text: String): MapsParse {
    val trimmed = text.trim()
    if (SHORT_LINK.containsMatchIn(trimmed)) return MapsParse.Failed("short")
    val decoded = decodeUriComponent(trimmed) ?: trimmed // A stray % keeps the raw text.
    for (pattern in PATTERNS) {
        val m = pattern.find(decoded) ?: continue
        val lat = m.groupValues[1].toDouble()
        val lng = m.groupValues[2].toDouble()
        if (!lat.isFinite() || !lng.isFinite() || Math.abs(lat) > 90 || Math.abs(lng) > 180) return MapsParse.Failed("range")
        return MapsParse.Ok(lat, lng, readPlaceRef(decoded))
    }
    return MapsParse.Failed("unrecognised")
}

/** A number as JavaScript writes it in a template (`1`, not `1.0`; `0.000001`, not `1.0E-6`). */
internal fun jsNumber(d: Double): String = BigDecimal(d.toString()).stripTrailingZeros().toPlainString()

/** JavaScript's `encodeURIComponent`: everything but letters, digits and `-_.!~*'()` as UTF-8 percent escapes. */
private fun encodeUriComponent(text: String): String {
    val out = StringBuilder()
    for (b in text.toByteArray(Charsets.UTF_8)) {
        val c = (b.toInt() and 0xff).toChar()
        if (c in 'A'..'Z' || c in 'a'..'z' || c in '0'..'9' || c in "-_.!~*'()") out.append(c) else out.append('%').append("%02X".format(b.toInt() and 0xff))
    }
    return out.toString()
}

private val CID_REF = Regex("""^cid:\d+$""")

/** The Google Maps address for the "Check in Maps" button: the place when [placeRef] is known, else the pin (port of `mapLinks().google`). */
fun googleMapsCheckHref(lat: Double, lng: Double, placeRef: String?): String {
    val search = "https://www.google.com/maps/search/?api=1&query=${jsNumber(lat)},${jsNumber(lng)}"
    return when {
        placeRef == null || placeRef.isEmpty() -> search
        // A `cid:<digits>` reference opens the branch's own Google place; anything else after `cid:` is refused.
        placeRef.startsWith("cid:") -> if (CID_REF.matches(placeRef)) "https://maps.google.com/?cid=${placeRef.substring(4)}" else search
        else -> "$search&query_place_id=${encodeUriComponent(placeRef)}"
    }
}
