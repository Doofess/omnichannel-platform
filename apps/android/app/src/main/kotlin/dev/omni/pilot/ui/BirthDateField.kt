package dev.omni.pilot.ui

import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.OffsetMapping
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.input.TransformedText
import androidx.compose.ui.text.input.VisualTransformation
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import java.time.DateTimeException
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.ui.theme.LocalOmniColors
import java.time.LocalDate

private val TYPED = Regex("^(\\d{2})/(\\d{2})/(\\d{4})$")
private val ISO = Regex("^(\\d{4})-(\\d{2})-(\\d{2})$")
private val PASTED_ISO = Regex("^\\s*(\\d{4})-(\\d{2})-(\\d{2})\\s*$")
private val PASTED_DMY = Regex("^\\s*(\\d{2})[/.-](\\d{2})[/.-](\\d{4})\\s*$")

private fun isDigit(c: Char) = c in '0'..'9'

/** The digits of a whole pasted date (`YYYY-MM-DD`, or `DD/MM/YYYY` with `/`, `.` or `-`) in day-month-year order; null for any other text. */
private fun pastedDate(raw: String): String? {
    PASTED_ISO.matchEntire(raw)?.destructured?.let { (y, m, d) -> return d + m + y }
    PASTED_DMY.matchEntire(raw)?.destructured?.let { (d, m, y) -> return d + m + y }
    return null
}

/**
 * What the field keeps of typed or pasted text: only digits, at most eight, in day-month-year order. A pasted text that is a whole
 * date (`1990-04-12`, `12/04/1990`, `12.04.1990`, `12-04-1990`) is that date; anything else keeps its digits.
 */
fun birthDateDigits(raw: String): String = pastedDate(raw) ?: raw.filter(::isDigit).take(8)

/** The digits as shown: a slash after the day and after the month (only once a digit follows it). */
internal fun showBirthDate(digits: String): String = buildString {
    digits.forEachIndexed { i, ch ->
        if (i == 2 || i == 4) append('/')
        append(ch)
    }
}

/** What the field shows for what was typed or pasted: its digits with the slashes inserted. */
fun shapeBirthDate(raw: String): String = showBirthDate(birthDateDigits(raw))

/**
 * Cursor positions between the digits the field keeps (original, 0..[length]) and the text it draws with two slashes (transformed).
 * A position right after a slash is the position after the digit before it, so Backspace there deletes that digit.
 */
internal class BirthDateOffsets(private val length: Int) : OffsetMapping {
    override fun originalToTransformed(offset: Int): Int {
        val o = offset.coerceIn(0, length)
        return when {
            o <= 2 -> o
            o <= 4 -> o + 1
            else -> o + 2
        }
    }

    override fun transformedToOriginal(offset: Int): Int {
        val t = offset.coerceAtLeast(0)
        val o = when {
            t <= 2 -> t
            t <= 5 -> t - 1
            else -> t - 2
        }
        return o.coerceAtMost(length)
    }
}

/** Draws the slashes over the digits the field holds. */
internal val BirthDateTransformation = VisualTransformation { text ->
    TransformedText(AnnotatedString(showBirthDate(text.text)), BirthDateOffsets(text.text.length))
}

/**
 * The field's input rule: whatever the keyboard or a paste produced becomes the digits (see [birthDateDigits]). The selection moves
 * with the digits that stay: a rejected key leaves the cursor where it was, and a pasted whole date puts it at the end.
 */
internal fun filterBirthDateInput(next: TextFieldValue): TextFieldValue {
    val text = next.text
    pastedDate(text)?.let { return TextFieldValue(it, TextRange(it.length)) }
    fun kept(n: Int) = text.take(n.coerceIn(0, text.length)).filter(::isDigit).take(8).length
    return TextFieldValue(text.filter(::isDigit).take(8), TextRange(kept(next.selection.start), kept(next.selection.end)))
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
 * The birth date field: digits only on a number keyboard, drawn as `DD/MM/YYYY`, always left to right even inside the right-to-left
 * screen. The text field holds only the digits and a [VisualTransformation] draws the slashes, so a digit deleted in the middle
 * leaves the cursor where it was. [value] and [onValueChange] carry the shaped text (see [shapeBirthDate], [birthDateFromIso] for a
 * stored date); the model turns it into ISO with [birthDateToIso]. The placeholder shows in the empty, focused field.
 *
 * The start date field in the chain is this same field with another range: [minYear] is the first year the picker offers, [latest]
 * maps today to the last day it offers (the default: today), [pickerTitle] is the picker's title and [pickTag] the picker button's tag.
 * [opensOnToday] makes the picker open on today (Asia/Jerusalem) when the field holds no usable date, instead of 01/01/2000.
 */
@Composable
fun BirthDateField(
    value: String,
    onValueChange: (String) -> Unit,
    label: String,
    modifier: Modifier = Modifier,
    error: String? = null,
    enabled: Boolean = true,
    required: Boolean = false,
    minYear: Int = BIRTH_MIN_YEAR,
    latest: (LocalDate) -> LocalDate = { it },
    pickerTitle: String = str(K.DETAILS_BIRTH_DATE),
    pickTag: String = "birth-date-pick",
    opensOnToday: Boolean = false,
) {
    val c = LocalOmniColors.current
    val focus = LocalFocusManager.current
    var picking by rememberSaveable { mutableStateOf(false) }
    val today = latest(JerusalemTime.today())
    val choose = str(K.COMMON_CHOOSE_DATE)
    if (picking) {
        BirthDatePickerDialog(
            start = pickerStart(value, today, minYear, if (opensOnToday) JerusalemTime.today() else BIRTH_PICKER_START), today = today, minYear = minYear, title = pickerTitle,
            // The same text typing the eight digits would produce, so the models see no new kind of edit.
            onChoose = { date ->
                picking = false
                onValueChange(shapeBirthDate(date.dayOfMonth.toString().padStart(2, '0') + date.monthValue.toString().padStart(2, '0') + date.year.toString().padStart(4, '0')))
            },
            onDismiss = { picking = false },
        )
    }
    OmniTextField(
        value = birthDateDigits(value),
        onValueChange = { onValueChange(shapeBirthDate(it)) },
        label = label,
        modifier = modifier,
        keyboard = KeyboardType.Number,
        ltr = true,
        error = error,
        enabled = enabled,
        required = required,
        placeholder = str(K.DETAILS_BIRTH_DATE_SAMPLE),
        inputFilter = ::filterBirthDateInput,
        transformation = BirthDateTransformation,
        trailing = {
            IconButton(onClick = { focus.clearFocus(); picking = true }, enabled = enabled, modifier = Modifier.testTag(pickTag)) {
                Icon(AppIcons.CalendarBlank, contentDescription = choose, tint = if (enabled) c.text else c.muted)
            }
        },
    )
}
