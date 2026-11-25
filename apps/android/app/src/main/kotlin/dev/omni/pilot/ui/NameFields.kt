package dev.omni.pilot.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.theme.LocalOmniColors

/**
 * The two name fields of a person form (L16): Hebrew first, English second (always left to right), the hint under them, and the
 * "one is required" line when both are empty after Continue. The letter errors are the `names.*Letters` keys the model holds.
 * Tags: `<prefix>-he`, `<prefix>-en`, `names-missing`.
 */
@Composable
fun NameFields(
    prefix: String,
    nameHe: String,
    nameEn: String,
    heError: String?,
    enError: String?,
    missing: Boolean,
    onHe: (String) -> Unit,
    onEn: (String) -> Unit,
    maxLength: Int = NAME_MAX,
    /** A field that cannot be edited (a name the account confirmed once, D467) shows its value disabled. */
    heEnabled: Boolean = true,
    enEnabled: Boolean = true,
    /** The "fill in at least one of the two" line: off where both names are optional (register, staff add). */
    hint: Boolean = true,
    /** Which fields carry the red star: [NameRule.Both] each enabled field, [NameRule.OneOf] an enabled field while the other is blank. */
    rule: NameRule = NameRule.None,
) {
    val heRequired = when (rule) {
        NameRule.None -> false
        NameRule.Both -> true
        NameRule.OneOf -> nameEn.isBlank()
    }
    val enRequired = when (rule) {
        NameRule.None -> false
        NameRule.Both -> true
        NameRule.OneOf -> nameHe.isBlank()
    }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        NameHeField(prefix, nameHe, onHe, heError, maxLength, heEnabled, heRequired)
        NameEnField(prefix, nameEn, onEn, enError, maxLength, enEnabled, enRequired)
        if (missing) NamesMissingLine()
        if (hint) MutedText(str(K.NAMES_HINT))
    }
}

/** The Hebrew name field alone (tag `<prefix>-he`), for a form that places the two names apart; [NameFields] draws it too. */
@Composable
fun NameHeField(prefix: String, value: String, onChange: (String) -> Unit, error: String?, maxLength: Int = NAME_MAX, enabled: Boolean = true, required: Boolean = false) {
    OmniTextField(
        value = value, onValueChange = onChange, label = str(K.NAMES_HE), maxLength = maxLength,
        error = error?.let { str(it) }, modifier = Modifier.testTag("$prefix-he"), enabled = enabled, required = required,
    )
}

/** The English name field alone (always left to right, tag `<prefix>-en`). */
@Composable
fun NameEnField(prefix: String, value: String, onChange: (String) -> Unit, error: String?, maxLength: Int = NAME_MAX, enabled: Boolean = true, required: Boolean = false) {
    OmniTextField(
        value = value, onValueChange = onChange, label = str(K.NAMES_EN), maxLength = maxLength, ltr = true,
        error = error?.let { str(it) }, modifier = Modifier.testTag("$prefix-en"), enabled = enabled, required = required,
    )
}

/** The "fill in at least one of the two" line shown after a refused save (tag `names-missing`). */
@Composable
fun NamesMissingLine() {
    Text(str(K.NAMES_ONE_REQUIRED), color = LocalOmniColors.current.danger, modifier = Modifier.testTag("names-missing"))
}
