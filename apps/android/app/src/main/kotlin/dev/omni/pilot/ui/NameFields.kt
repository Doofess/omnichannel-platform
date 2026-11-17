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
) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        OmniTextField(
            value = nameHe, onValueChange = onHe, label = str(K.NAMES_HE), maxLength = maxLength,
            error = heError?.let { str(it) }, modifier = Modifier.testTag("$prefix-he"),
        )
        OmniTextField(
            value = nameEn, onValueChange = onEn, label = str(K.NAMES_EN), maxLength = maxLength, ltr = true,
            error = enError?.let { str(it) }, modifier = Modifier.testTag("$prefix-en"),
        )
        if (missing) Text(str(K.NAMES_ONE_REQUIRED), color = LocalOmniColors.current.danger, modifier = Modifier.testTag("names-missing"))
        MutedText(str(K.NAMES_HINT))
    }
}
