package dev.omni.pilot.ui

import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang

/**
 * The part rule for a person's name (Q1, D542, D543), the Kotlin port of `packages/api-contract/src/name-parts.ts`; the shared
 * cases are in `packages/api-contract/test/name-part-vectors.json`. In each language a name is a first name and a last name, and
 * a language that has any part needs both. Each part is trimmed and 1 to [NAME_PART_MAX] characters, and the letter rule applies
 * to each part that differs from its stored value. A stored one-word name (a first name with no last name, from the split of an
 * old full name) passes while its language is untouched. The error strings are the `names.*` catalog keys.
 */
const val NAME_PART_MAX = 50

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

/** A language's first and last name, each null when empty. */
data class NameParts(val first: String?, val last: String?)

enum class PartProblem { Missing, Letters, TooLong }

/** One language after the check: the trimmed parts (null when empty) and what is wrong with each. */
data class LanguageCheck(val first: String?, val last: String?, val firstProblem: PartProblem?, val lastProblem: PartProblem?) {
    val hasProblem: Boolean get() = firstProblem != null || lastProblem != null
}

/** What a form needs of the person: nothing, a name in at least one language, or in both. */
enum class NamesNeed { None, One, Both }

/** The four typed parts, in field order (Hebrew group first). */
enum class NamePart { FirstHe, LastHe, FirstEn, LastEn }

data class NamePartsDraft(val firstHe: String = "", val lastHe: String = "", val firstEn: String = "", val lastEn: String = "") {
    operator fun get(p: NamePart): String = when (p) {
        NamePart.FirstHe -> firstHe
        NamePart.LastHe -> lastHe
        NamePart.FirstEn -> firstEn
        NamePart.LastEn -> lastEn
    }

    fun with(p: NamePart, v: String): NamePartsDraft = when (p) {
        NamePart.FirstHe -> copy(firstHe = v)
        NamePart.LastHe -> copy(lastHe = v)
        NamePart.FirstEn -> copy(firstEn = v)
        NamePart.LastEn -> copy(lastEn = v)
    }

    /** The text of a language is empty when both its parts are blank. */
    fun hasHe(): Boolean = firstHe.isNotBlank() || lastHe.isNotBlank()

    fun hasEn(): Boolean = firstEn.isNotBlank() || lastEn.isNotBlank()

    fun has(p: NamePart): Boolean = if (p.isHe) hasHe() else hasEn()

    /** The part with its text cut to [NAME_PART_MAX] (the longest a field takes). */
    fun typed(p: NamePart, v: String): NamePartsDraft = with(p, v.take(NAME_PART_MAX))
}

val NamePart.isHe: Boolean get() = this == NamePart.FirstHe || this == NamePart.LastHe

/** [he] and [en] are the two languages; [missing] says no language has any text where one was needed. */
data class NamePartsCheck(val he: LanguageCheck, val en: LanguageCheck, val missing: Boolean) {
    val ok: Boolean get() = !missing && !he.hasProblem && !en.hasProblem

    /** The catalog key of the error under [p], or null. A part too long cannot be typed (the field cuts at [NAME_PART_MAX]) and has none. */
    fun errorKey(p: NamePart): String? {
        val lang = if (p.isHe) he else en
        val first = p == NamePart.FirstHe || p == NamePart.FirstEn
        return when (if (first) lang.firstProblem else lang.lastProblem) {
            PartProblem.Missing -> if (first) K.NAMES_FIRST_MISSING else K.NAMES_LAST_MISSING
            PartProblem.Letters -> if (p.isHe) K.NAMES_HE_LETTERS else K.NAMES_EN_LETTERS
            PartProblem.TooLong, null -> null
        }
    }
}

/** Splits a full name at its first space: the first word, then the trimmed rest (null when there is none). */
fun splitFullName(s: String?): NameParts {
    val t = (s ?: "").trim()
    if (t.isEmpty()) return NameParts(null, null)
    val at = t.indexOf(' ')
    if (at < 0) return NameParts(t, null)
    return NameParts(t.substring(0, at), t.substring(at + 1).trim())
}

/** The full name "first last": null without a first name, the first alone without a last name. */
fun joinName(first: String?, last: String?): String? {
    val f = (first ?: "").trim()
    val l = (last ?: "").trim()
    if (f.isEmpty()) return null
    return if (l.isEmpty()) f else "$f $l"
}

private fun partProblem(lang: Lang, value: String, stored: String?): PartProblem? {
    if (value.isEmpty()) return PartProblem.Missing
    if (value.codePointCount(0, value.length) > NAME_PART_MAX) return PartProblem.TooLong
    val letters = if (lang == Lang.he) isHebrewName(value) else isEnglishName(value)
    if (value != (stored ?: "").trim() && !letters) return PartProblem.Letters
    return null
}

/** Checks one language's two parts against its stored parts. Both empty is an absent language, with no problem. */
fun checkLanguage(lang: Lang, first: String, last: String, stored: NameParts? = null): LanguageCheck {
    val f = first.trim()
    val l = last.trim()
    if (f.isEmpty() && l.isEmpty()) return LanguageCheck(null, null, null, null)
    val storedFirst = stored?.first?.trim()
    if (storedFirst != null && stored?.last == null && f == storedFirst && l.isEmpty()) return LanguageCheck(f, null, null, null)
    return LanguageCheck(
        f.ifEmpty { null }, l.ifEmpty { null }, partProblem(lang, f, stored?.first), partProblem(lang, l, stored?.last),
    )
}

/**
 * Checks both languages. A language is absent when both its parts are empty. [NamesNeed.One] asks for at least one language that is
 * not absent ([NamePartsCheck.missing] otherwise; a started language with a missing part reports that part instead);
 * [NamesNeed.Both] marks both parts of an absent language [PartProblem.Missing].
 */
fun checkNameParts(
    draft: NamePartsDraft,
    storedHe: NameParts? = null,
    storedEn: NameParts? = null,
    need: NamesNeed = NamesNeed.One,
): NamePartsCheck {
    var he = checkLanguage(Lang.he, draft.firstHe, draft.lastHe, storedHe)
    var en = checkLanguage(Lang.en, draft.firstEn, draft.lastEn, storedEn)
    fun absent(c: LanguageCheck) = c.first == null && c.last == null && !c.hasProblem
    val none = need == NamesNeed.One && absent(he) && absent(en)
    if (need == NamesNeed.Both) {
        if (absent(he)) he = he.copy(firstProblem = PartProblem.Missing, lastProblem = PartProblem.Missing)
        if (absent(en)) en = en.copy(firstProblem = PartProblem.Missing, lastProblem = PartProblem.Missing)
    }
    return NamePartsCheck(he, en, none)
}

/**
 * Whether [part] carries the red star: [NameRule.Both] every part; otherwise a part whose language has any text (the other part must
 * follow); and with [NameRule.OneOf] a part of the language that is blank while the other language is blank too.
 */
fun partRequired(rule: NameRule, draft: NamePartsDraft, part: NamePart): Boolean {
    if (rule == NameRule.Both) return true
    if (draft.has(part)) return true
    val otherHasText = if (part.isHe) draft.hasEn() else draft.hasHe()
    return rule == NameRule.OneOf && !otherHasText
}

/** The name in the viewer's language, the other one when that is missing, empty when both are. */
fun shownName(he: String?, en: String?, lang: Lang): String {
    val h = (he ?: "").trim()
    val e = (en ?: "").trim()
    return if (lang == Lang.he) h.ifEmpty { e } else e.ifEmpty { h }
}
