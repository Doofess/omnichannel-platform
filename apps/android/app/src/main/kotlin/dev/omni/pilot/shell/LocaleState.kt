package dev.omni.pilot.shell

import androidx.compose.ui.unit.LayoutDirection
import dev.omni.pilot.api.model.Language
import dev.omni.pilot.api.model.Me
import dev.omni.pilot.strings.Form
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.strings.formFor

data class LocaleState(val lang: Lang, val form: Form, val direction: LayoutDirection)

/** Signed in: the account's language. Signed out: Hebrew on a Hebrew device (`he`, or the old code `iw`), else English. */
fun directionLang(me: Me?, deviceLang: String): Lang = when {
    me != null -> if (me.language == Language.he) Lang.he else Lang.en
    deviceLang == "he" || deviceLang == "iw" -> Lang.he
    else -> Lang.en
}

fun localeFor(me: Me?, deviceLang: String): LocaleState {
    val lang = directionLang(me, deviceLang)
    return LocaleState(
        lang = lang,
        form = formFor(me?.form_of_address?.name),
        direction = if (lang == Lang.he) LayoutDirection.Rtl else LayoutDirection.Ltr,
    )
}
