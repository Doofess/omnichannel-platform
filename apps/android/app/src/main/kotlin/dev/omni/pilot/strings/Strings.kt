package dev.omni.pilot.strings

import dev.omni.pilot.BuildInfo

object Strings {
    private const val LRI = "\u2066"
    private const val PDI = "\u2069"
    private val placeholder = Regex("\\{(\\w+)\\}")

    /** Debug builds and tests fail loudly on a missing argument or key; release shows the placeholder or key. */
    @Volatile
    var strictArgs: Boolean = BuildInfo.debug

    private fun pick(key: String, ctx: StringContext): String? =
        if (ctx.lang == Lang.he) CatalogHe.entries[key]?.let { pickHe(it, ctx.form) } else CatalogEn.entries[key]

    private fun pickHe(entry: HeEntry, form: Form): String = when (entry) {
        is HeEntry.Plain -> entry.text
        is HeEntry.Forms -> when (form) {
            Form.masculine -> entry.masculine
            Form.feminine -> entry.feminine
            Form.slash -> entry.slash
        }
    }

    private const val HE_PREFIXES = "בהוכלמש"
    private fun isHebrewLetter(c: Char) = c in 'א'..'ת'

    /** Hebrew only: a one-letter prefix glued to a placeholder gets a hyphen when the value is not Hebrew. */
    private fun needsHyphen(template: String, offset: Int, raw: String): Boolean {
        if (offset < 1 || template[offset - 1] !in HE_PREFIXES) return false
        if (offset >= 2 && isHebrewLetter(template[offset - 2])) return false
        return raw.isEmpty() || !isHebrewLetter(raw[0])
    }

    fun t(key: String, ctx: StringContext, args: Map<String, Any> = emptyMap()): String {
        val template = pick(key, ctx) ?: run {
            if (strictArgs) error("Unknown string key $key")
            return key
        }
        return fillTemplate(template, ctx.lang == Lang.he, args)
    }

    internal fun fillTemplate(template: String, hebrew: Boolean, args: Map<String, Any>): String =
        placeholder.replace(template) { m ->
            val name = m.groupValues[1]
            val value = args[name]
            when {
                value == null -> if (strictArgs) error("Missing string argument \"$name\"") else "{$name}"
                else -> {
                    val hyphen = if (hebrew && needsHyphen(template, m.range.first, value.toString())) "-" else ""
                    hyphen + if (name in ISOLATED_ARGS) "$LRI$value$PDI" else value.toString()
                }
            }
        }

    /** Hebrew copy about another person uses that person's form; English has no forms. */
    fun tAbout(subjectForm: Form, key: String, ctx: StringContext, args: Map<String, Any> = emptyMap()): String =
        if (ctx.lang == Lang.he) t(key, ctx.copy(form = subjectForm), args) else t(key, ctx, args)

    fun errorMessage(code: String, ctx: StringContext): String? =
        if (ctx.lang == Lang.he) ErrorsHe.entries[code]?.let { pickHe(it, ctx.form) } else ErrorsEn.entries[code]
}
