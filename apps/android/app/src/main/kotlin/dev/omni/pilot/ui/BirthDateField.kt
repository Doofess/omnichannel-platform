package dev.omni.pilot.ui

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import java.time.DateTimeException
import java.time.LocalDate

/**
 * The format token shown in the empty field. It is a format sample, not catalog copy, and awaits the user's copy approval
 * (like every new string of this plan); change it here only.
 */
const val BIRTH_DATE_PLACEHOLDER = "DD/MM/YYYY"

private val TYPED = Regex("^(\\d{2})/(\\d{2})/(\\d{4})$")
private val ISO = Regex("^(\\d{4})-(\\d{2})-(\\d{2})$")

/** What the field shows for what was typed: digits only (at most eight), a slash after the day and after the month. */
fun shapeBirthDate(raw: String): String {
    val digits = raw.filter { it in '0'..'9' }.take(8)
    return buildString {
        digits.forEachIndexed { i, ch ->
            if (i == 2 || i == 4) append('/')
            append(ch)
        }
    }
}

/** Typed `DD/MM/YYYY` to the ISO `YYYY-MM-DD` the model and the API keep; null while the date is incomplete or does not exist (31/02/1990). */
fun birthDateToIso(typed: String): String? {
    val m = TYPED.matchEntire(typed) ?: return null
    val (d, mo, y) = m.destructured
    return try {
        LocalDate.of(y.toInt(), mo.toInt(), d.toInt())
        "$y-$mo-$d"
    } catch (_: DateTimeException) {
        null
    }
}

/** An ISO `YYYY-MM-DD` (a prefilled or locked value from `me.details`) as the typed `DD/MM/YYYY`; empty for null or anything else. */
fun birthDateFromIso(iso: String?): String {
    val m = ISO.matchEntire(iso.orEmpty()) ?: return ""
    val (y, mo, d) = m.destructured
    return "$d/$mo/$y"
}

/**
 * The birth date field: digits only on a number keyboard, shown as `DD/MM/YYYY` with the slashes inserted, always left to right
 * even inside the right-to-left screen. [value] is the typed text (see [birthDateFromIso] for a stored one); the model turns it
 * into ISO with [birthDateToIso]. The placeholder shows in the empty, focused field.
 */
@Composable
fun BirthDateField(
    value: String,
    onValueChange: (String) -> Unit,
    label: String,
    modifier: Modifier = Modifier,
    error: String? = null,
    enabled: Boolean = true,
) {
    OmniTextField(
        value = value,
        onValueChange = { onValueChange(shapeBirthDate(it)) },
        label = label,
        modifier = modifier,
        keyboard = KeyboardType.Number,
        ltr = true,
        error = error,
        enabled = enabled,
        placeholder = BIRTH_DATE_PLACEHOLDER,
    )
}
