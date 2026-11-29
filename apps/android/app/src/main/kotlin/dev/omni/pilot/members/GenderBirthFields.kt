package dev.omni.pilot.members

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.BirthDateField
import dev.omni.pilot.ui.FieldTarget
import dev.omni.pilot.ui.PersonDetails
import dev.omni.pilot.ui.fieldTarget
import java.time.LocalDate
import dev.omni.pilot.ui.theme.LocalOmniColors

private val GENDER_CHIPS = listOf(
    "male" to K.GENDER_MALE,
    "female" to K.GENDER_FEMALE,
    "other" to K.GENDER_OTHER,
    "prefer_not_to_say" to K.GENDER_PREFER_NOT_TO_SAY,
)

/**
 * Gender as four chips and a birth date field, shared by the register window and the details window (D464, D465; port of the
 * desktop `GenderBirthFields`). [onGender] gets the pressed value, and the model clears it when it is the chosen one.
 * A staff subject also gets the start date in the chain under the birth date ([startedOn] null: no such field; S04, D510), tagged
 * `details-started-on`. [birthTarget] makes the birth date field a reveal target (constraint 18). Tags: `<prefix>-gender-<value>`, `<prefix>-birth-date`.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun GenderBirthFields(
    prefix: String,
    gender: String?,
    birthDate: String,
    birthError: String?,
    onGender: (String) -> Unit,
    onBirthDate: (String) -> Unit,
    enabled: Boolean = true,
    startedOn: String? = null,
    startedError: String? = null,
    onStartedOn: (String) -> Unit = {},
    birthTarget: FieldTarget? = null,
) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        GenderField(prefix, gender, onGender, enabled)
        BirthDateField(
            value = birthDate, onValueChange = onBirthDate, label = str(K.DETAILS_BIRTH_DATE),
            modifier = (if (birthTarget != null) Modifier.fieldTarget(birthTarget, focusable = true) else Modifier).testTag("$prefix-birth-date"),
            error = birthError?.let { str(it) }, enabled = enabled,
        )
        if (startedOn != null) StartedOnField(startedOn, onStartedOn, Modifier.testTag("details-started-on"), startedError?.let { str(it) }, enabled)
    }
}

/** The gender heading over its four chips; the part of [GenderBirthFields] the staff card draws on its own. Tags: `<prefix>-gender-<value>`. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun GenderField(prefix: String, gender: String?, onGender: (String) -> Unit, enabled: Boolean = true) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(str(K.DETAILS_GENDER), style = MaterialTheme.typography.titleMedium, color = LocalOmniColors.current.text)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            for ((value, key) in GENDER_CHIPS) ChoiceChip(str(key), gender == value, "$prefix-gender-$value", enabled) { onGender(value) }
        }
    }
}

/**
 * The start date in the chain (S04, D510): the birth date field with its own label and range, from 1980-01-01 to one year after
 * today. [required] marks the star where the window needs the date (the Add window).
 */
@Composable
fun StartedOnField(value: String, onValueChange: (String) -> Unit, modifier: Modifier, error: String?, enabled: Boolean = true, required: Boolean = false) {
    BirthDateField(
        value = value, onValueChange = onValueChange, label = str(K.STAFF_STARTED_ON), modifier = modifier, error = error, enabled = enabled, required = required,
        minYear = PersonDetails.START_DATE_MIN.take(4).toInt(), latest = { LocalDate.parse(PersonDetails.latestStartDate(it.toString())) },
        pickerTitle = str(K.STAFF_STARTED_ON), pickTag = "started-on-pick", opensOnToday = true,
    )
}
