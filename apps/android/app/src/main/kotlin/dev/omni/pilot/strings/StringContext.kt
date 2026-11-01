package dev.omni.pilot.strings

import androidx.compose.runtime.Composable
import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.compositionLocalOf

enum class Lang(val wire: String) { he("he"), en("en") }

enum class Form { masculine, feminine, slash }

/** prefer_not_to_say, null and anything unknown give the slash form (D152). */
fun formFor(formOfAddress: String?): Form = when (formOfAddress) {
    "masculine" -> Form.masculine
    "feminine" -> Form.feminine
    else -> Form.slash
}

data class StringContext(val lang: Lang, val form: Form)

val LocalStrings: ProvidableCompositionLocal<StringContext> =
    compositionLocalOf { StringContext(Lang.he, Form.slash) }

@Composable
fun str(key: String, vararg args: Pair<String, Any>): String =
    Strings.t(key, LocalStrings.current, mapOf(*args))
