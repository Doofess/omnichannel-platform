package dev.omni.pilot.ui

import dev.omni.pilot.api.model.Locality
import dev.omni.pilot.strings.Lang

/**
 * The city search (D507): a port of `packages/client-core/src/localities.ts`, checked against every case in
 * `packages/client-core/test/locality-vectors.json`. The list is the government's, fetched once per screen and filtered here.
 */
object LocalityMatch {
    /** The most localities a city search shows at once (the phone lists at most [ROWS_SHOWN] inline). */
    const val MATCH_MAX = 50

    /** The inline list under the city field is short: it sits in the form's own scroll. */
    const val ROWS_SHOWN = 8

    // JavaScript's `\s` also covers the Unicode spaces; Java's is ASCII only, so they are named (as in PersonDetails).
    private val SPACES = Regex("[\\s\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]+")
    private val AROUND_DASH = Regex(" ?- ?")

    // Written as code points, so no editor or tool turns them into invisible characters.
    private val MAQAF = 0x05BE.toChar()
    private val EN_DASH = 0x2013.toChar()
    private val GERESH = 0x05F3.toChar()
    private val GERSHAYIM = 0x05F4.toChar()
    private val BOM = 0xFEFF.toChar()
    private val NO_BREAK_SPACE = 0x00A0.toChar()

    /** The English name in English when there is one, otherwise the Hebrew name. */
    fun name(l: Locality, lang: Lang): String = if (lang == Lang.en && l.name_en != null) l.name_en else l.name_he

    /**
     * What two spellings of a name share: lower case; the maqaf and the en dash are `-`; the geresh and gershayim marks are
     * `'` and `"`; no spaces around a `-`; runs of spaces collapse; no space at either end.
     */
    fun searchKey(s: String): String {
        val spaced = s.lowercase()
            .replace(MAQAF, '-').replace(EN_DASH, '-')
            .replace(GERESH.toString(), "'")
            .replace(GERSHAYIM, '"')
            .replace(SPACES, " ")
            .replace(AROUND_DASH, "-")
        // JavaScript's trim() also drops the Unicode spaces and the byte-order mark.
        return spaced.trim { it.isWhitespace() || it == BOM || it == NO_BREAK_SPACE }
    }

    private fun keys(l: Locality): List<String> = if (l.name_en == null) listOf(searchKey(l.name_he)) else listOf(searchKey(l.name_he), searchKey(l.name_en))

    /**
     * The localities whose Hebrew or English name contains the typed text. Names that start with it come first, then the
     * others; each group is ordered by the name shown in [lang] (UTF-16 order), then by code. An empty key matches nothing.
     */
    fun match(list: List<Locality>, query: String, lang: Lang, limit: Int = MATCH_MAX): List<Locality> {
        val key = searchKey(query)
        if (key.isEmpty()) return emptyList()
        val starts = mutableListOf<Locality>()
        val inside = mutableListOf<Locality>()
        for (l in list) {
            val k = keys(l)
            if (k.any { it.startsWith(key) }) starts.add(l) else if (k.any { it.contains(key) }) inside.add(l)
        }
        val order = Comparator<Locality> { a, b ->
            val byName = name(a, lang).compareTo(name(b, lang))
            if (byName != 0) byName else a.code.compareTo(b.code)
        }
        return (starts.sortedWith(order) + inside.sortedWith(order)).take(limit)
    }

    /**
     * The one locality whose Hebrew or English name equals the typed text by search key, for text that was typed and not picked.
     * Null when the key is empty, when nothing matches, or when two different localities match.
     */
    fun exact(list: List<Locality>, text: String): Locality? {
        val key = searchKey(text)
        if (key.isEmpty()) return null
        var found: Locality? = null
        for (l in list) {
            if (key !in keys(l)) continue
            val f = found
            if (f != null && f.code != l.code) return null
            found = l
        }
        return found
    }
}
