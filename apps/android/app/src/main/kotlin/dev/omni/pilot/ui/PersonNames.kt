package dev.omni.pilot.ui

import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang

/**
 * The two-name rule (L16), the Kotlin port of `packages/client-core/src/names.ts`; the shared cases are in
 * `packages/client-core/test/name-vectors.json`. The error strings are the `names.*` catalog keys.
 */
data class NameCheck(
    val nameHe: String?,
    val nameEn: String?,
    val heError: String?,
    val enError: String?,
    val missing: Boolean,
) {
    val ok: Boolean get() = !missing && heError == null && enError == null
}

/** The longest name a field takes, as `NAME_MAX` in `packages/api-contract/src/names.ts`. */
const val NAME_MAX = 120

private fun isHebrewLetter(cp: Int) = cp in 0x05D0..0x05EA

private fun isLatinLetter(cp: Int) = Character.isLetter(cp) && Character.UnicodeScript.of(cp) == Character.UnicodeScript.LATIN

private fun isHebrewName(s: String): Boolean {
    val cps = s.codePoints().toArray()
    return cps.any(::isHebrewLetter) && cps.none(::isLatinLetter)
}

private fun isEnglishName(s: String): Boolean {
    val cps = s.codePoints().toArray()
    return cps.any(::isLatinLetter) && cps.none(::isHebrewLetter)
}

/**
 * Both fields are trimmed and an empty one is null. A field is checked by its letters only when its trimmed value
 * differs from the stored one. Both empty is `missing`. There is no length error: the form cuts each field to 120.
 */
fun checkNames(he: String, en: String, storedHe: String? = null, storedEn: String? = null): NameCheck {
    val h = he.trim()
    val e = en.trim()
    val heError = if (h.isNotEmpty() && h != (storedHe ?: "").trim() && !isHebrewName(h)) K.NAMES_HE_LETTERS else null
    val enError = if (e.isNotEmpty() && e != (storedEn ?: "").trim() && !isEnglishName(e)) K.NAMES_EN_LETTERS else null
    return NameCheck(h.ifEmpty { null }, e.ifEmpty { null }, heError, enError, h.isEmpty() && e.isEmpty())
}

/** The name in the viewer's language, the other one when that is missing, empty when both are. */
fun shownName(he: String?, en: String?, lang: Lang): String {
    val h = (he ?: "").trim()
    val e = (en ?: "").trim()
    return if (lang == Lang.he) h.ifEmpty { e } else e.ifEmpty { h }
}
