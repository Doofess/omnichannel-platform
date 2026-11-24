package dev.omni.pilot.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.model.HomeAddress
import dev.omni.pilot.api.model.HomeAddressInput
import dev.omni.pilot.api.model.Locality
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.theme.LocalOmniColors

/**
 * What the address fields hold while a staff member edits them (D507): the picked city's code, the text shown in the city field
 * (a picked city's name, or text typed and not picked yet), the street and the house number. The country is always Israel and
 * is not held.
 */
data class AddressDraft(val cityCode: Int?, val cityText: String, val street: String, val houseNumber: String) {
    /** The three values as the shared rules read them: trimmed, a blank one is null. */
    fun values(): PersonDetails.Address = PersonDetails.Address(cityCode, blankToNull(street), blankToNull(houseNumber))

    /** The request object, or null when the whole address is empty (the address is cleared). */
    fun body(): HomeAddressInput? {
        val v = values()
        if (v.cityCode == null && v.street == null && v.houseNumber == null) return null
        return HomeAddressInput(city_code = v.cityCode, street = v.street, house_number = v.houseNumber)
    }

    /** City text that was typed and not picked (typing after a pick clears the code). */
    val cityUnpicked: Boolean get() = cityCode == null && cityText.isNotBlank()

    /**
     * Text that was typed and not picked becomes the one locality it names exactly (by search key); anything else stays unpicked,
     * and [addressErrors] then says so. A failed or missing [list] picks nothing.
     */
    fun withExactCity(list: List<Locality>?): AddressDraft {
        if (!cityUnpicked || list == null) return this
        val found = LocalityMatch.exact(list, cityText) ?: return this
        return copy(cityCode = found.code)
    }

    companion object {
        val Empty = AddressDraft(null, "", "", "")
    }
}

/** For `rememberSaveable`: the city code (-1 for none) and the three texts. */
val AddressDraftSaver: Saver<AddressDraft, Any> = listSaver(
    save = { listOf(it.cityCode ?: -1, it.cityText, it.street, it.houseNumber) },
    restore = { AddressDraft((it[0] as Int).takeIf { c -> c >= 0 }, it[1] as String, it[2] as String, it[3] as String) },
)

private fun blankToNull(s: String): String? = s.trim().ifEmpty { null }

/** The address the server holds, as the three shared values (null: none). */
fun HomeAddress?.toValues(): PersonDetails.Address? =
    this?.let { PersonDetails.Address(it.city_code, it.street?.let(::blankToNull), it.house_number?.let(::blankToNull)) }

/** The draft a stored address starts from: the city shows its name in [lang] (the English name in English when there is one). */
fun HomeAddress?.toDraft(lang: Lang): AddressDraft {
    if (this == null) return AddressDraft.Empty
    val city = if (city_code == null) "" else (if (lang == Lang.en && city_en != null) city_en else city_he).orEmpty()
    return AddressDraft(city_code, city, street.orEmpty(), house_number.orEmpty())
}

/**
 * The field errors of [d], keyed by the wire name (`city_code`, `street`, `house_number`); each is [K.DETAILS_REQUIRED]. An address
 * equal to [stored] is left as it is (it may be a street with no city from before the city existed). Empty: nothing to fix.
 */
fun addressErrors(d: AddressDraft, stored: PersonDetails.Address?): Map<String, String> {
    val out = linkedMapOf<String, String>()
    for (f in PersonDetails.missingAddressFields(d.values(), stored)) out[f] = K.DETAILS_REQUIRED
    if (d.cityUnpicked) out["city_code"] = K.DETAILS_REQUIRED
    val v = d.values()
    if (v.street != null && !PersonDetails.isStreet(v.street)) out["street"] = K.DETAILS_REQUIRED
    if (v.houseNumber != null && !PersonDetails.isHouseNumber(v.houseNumber)) out["house_number"] = K.DETAILS_REQUIRED
    return out
}

/** True when saving [d] would write something: the values differ from [stored], or city text waits to be picked. */
fun addressChanged(d: AddressDraft, stored: PersonDetails.Address?): Boolean =
    d.values() != (stored ?: PersonDetails.Address(null, null, null)) || d.cityUnpicked

/**
 * A staff member's home address (D507): the heading, the country (always Israel, not editable, never starred), the city (a field
 * that searches the government's list as the person types), the street and the house number. The stars follow the tree (D503):
 * the city while the street or the house number holds text, the street while the house number does. [localities] is the list
 * (null while it loads or when loading failed: the fields stay usable and the address can still be cleared). [errors] is
 * [addressErrors]. Tags: [tag] (the whole block), `<tag>-country`, `<tag>-city`, `<tag>-city-option-<code>`, `<tag>-city-none`,
 * `<tag>-street`, `<tag>-house`.
 */
@Composable
fun HomeAddressFields(
    draft: AddressDraft,
    localities: List<Locality>?,
    onChange: (AddressDraft) -> Unit,
    errors: Map<String, String>,
    enabled: Boolean,
    tag: String,
    modifier: Modifier = Modifier,
) {
    val lang = LocalStrings.current.lang
    val required = PersonDetails.requiredAddressFields(draft.values())
    Column(modifier.fillMaxWidth().testTag(tag), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(str(K.DETAILS_HOME_ADDRESS), style = MaterialTheme.typography.titleMedium, color = LocalOmniColors.current.text)
        OmniTextField(
            value = str(K.DETAILS_COUNTRY_ISRAEL),
            onValueChange = {},
            label = str(K.DETAILS_COUNTRY),
            modifier = Modifier.testTag("$tag-country"),
            enabled = false,
        )
        CityField(
            text = draft.cityText,
            cityCode = draft.cityCode,
            localities = localities,
            onText = { onChange(draft.copy(cityText = it, cityCode = null)) },
            onPick = { onChange(draft.copy(cityText = LocalityMatch.name(it, lang), cityCode = it.code)) },
            required = "city_code" in required,
            error = errors["city_code"]?.let { str(it) },
            enabled = enabled,
            tag = "$tag-city",
        )
        OmniTextField(
            value = draft.street,
            onValueChange = { onChange(draft.copy(street = it)) },
            label = str(K.DETAILS_STREET),
            modifier = Modifier.testTag("$tag-street"),
            maxLength = PersonDetails.STREET_MAX + 1,
            error = errors["street"]?.let { str(it) },
            enabled = enabled,
            required = "street" in required,
        )
        OmniTextField(
            value = draft.houseNumber,
            onValueChange = { onChange(draft.copy(houseNumber = it)) },
            label = str(K.DETAILS_HOUSE_NUMBER),
            modifier = Modifier.testTag("$tag-house"),
            inputFilter = ::houseNumberFilter,
            error = errors["house_number"]?.let { str(it) },
            enabled = enabled,
        )
    }
}

/** Keeps the allowed characters only, the first ten; the cursor stays after the characters that were before it. */
private fun houseNumberFilter(v: TextFieldValue): TextFieldValue {
    val kept = PersonDetails.houseNumberInput(v.text)
    if (kept == v.text) return v
    val cursor = PersonDetails.houseNumberInput(v.text.take(v.selection.end)).length
    return TextFieldValue(kept, TextRange(cursor))
}

/**
 * The city: one text field with the search placeholder. While it has focus, holds text and no city is picked, the matches
 * (at most [LocalityMatch.ROWS_SHOWN]) are listed right under it in a plain column, each row a button at least 48 dp tall; the
 * line [K.DETAILS_CITY_NONE] when nothing matches. A pick fills the shown name and sets the code; typing after a pick clears the
 * code; emptying the text clears the city. Tags: [tag], `<tag>-option-<code>`, `<tag>-none`.
 */
@Composable
fun CityField(
    text: String,
    cityCode: Int?,
    localities: List<Locality>?,
    onText: (String) -> Unit,
    onPick: (Locality) -> Unit,
    required: Boolean,
    error: String?,
    enabled: Boolean,
    tag: String,
) {
    val lang = LocalStrings.current.lang
    var focused by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        OmniTextField(
            value = text,
            onValueChange = onText,
            label = str(K.DETAILS_CITY),
            modifier = Modifier.testTag(tag).onFocusChanged { focused = it.hasFocus },
            placeholder = str(K.DETAILS_CITY_SEARCH),
            error = error,
            enabled = enabled,
            required = required,
        )
        if (enabled && focused && cityCode == null && text.isNotBlank() && localities != null) {
            val found = LocalityMatch.match(localities, text, lang, LocalityMatch.ROWS_SHOWN)
            if (found.isEmpty()) {
                MutedText(str(K.DETAILS_CITY_NONE), Modifier.testTag("$tag-none"))
            } else {
                for (l in found) CityOption(LocalityMatch.name(l, lang), { onPick(l) }, Modifier.testTag("$tag-option-${l.code}"))
            }
        }
    }
}

/** One match under the city field: a button for a screen reader, at least 48 dp tall. */
@Composable
private fun CityOption(name: String, onClick: () -> Unit, modifier: Modifier) {
    val c = LocalOmniColors.current
    Surface(
        modifier = modifier.fillMaxWidth().defaultMinSize(minHeight = 48.dp).clickable(role = Role.Button, onClick = onClick),
        shape = RoundedCornerShape(12.dp),
        color = c.surface,
        border = BorderStroke(1.dp, c.border),
    ) {
        Column(Modifier.padding(horizontal = 12.dp, vertical = 12.dp), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.Start) {
            Text(name, color = c.text)
        }
    }
}
