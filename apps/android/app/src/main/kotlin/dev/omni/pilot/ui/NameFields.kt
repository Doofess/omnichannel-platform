package dev.omni.pilot.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import dev.omni.pilot.members.FieldTarget
import dev.omni.pilot.members.fieldTarget
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.theme.LocalOmniColors

/**
 * The four name fields of a person form (Q1, D542), stacked full width like the create-contact form of Google Contacts: the Hebrew
 * first and last name, then the English ones (always left to right). 12 dp separate the two fields of a language and 24 dp the two
 * languages; there is no heading over a group, the field labels say the language. The keyboard's action key is Next on every field.
 * [errors] gives the `names.*` key shown under a part, [missing] the "fill in at least one language" line after a refused save, and
 * [hint] the line that says both parts of a language are needed. A language that cannot be edited ([heEnabled], [enEnabled]: a name
 * the account confirmed once, D467) shows both its parts disabled, value kept. The stars follow [partRequired]. [targets] gives a
 * part's reveal target (constraint 18) when the window scrolls to the first field in error; null for none.
 * Tags: `<prefix>-first-he`, `<prefix>-last-he`, `<prefix>-first-en`, `<prefix>-last-en`, `names-missing`, `names-hint`.
 */
@Composable
fun NameFields(
    prefix: String,
    draft: NamePartsDraft,
    errors: (NamePart) -> String?,
    missing: Boolean,
    onChange: (NamePart, String) -> Unit,
    heEnabled: Boolean = true,
    enEnabled: Boolean = true,
    /** The "first and last name in at least one language" line: off where the names are optional (register, staff add). */
    hint: Boolean = true,
    rule: NameRule = NameRule.None,
    targets: ((NamePart) -> FieldTarget)? = null,
) {
    Column {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            for (p in listOf(NamePart.FirstHe, NamePart.LastHe)) {
                NamePartField(prefix, p, draft[p], { onChange(p, it) }, errors(p), heEnabled, partRequired(rule, draft, p), targets?.invoke(p))
            }
        }
        Spacer(Modifier.height(24.dp))
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            for (p in listOf(NamePart.FirstEn, NamePart.LastEn)) {
                NamePartField(prefix, p, draft[p], { onChange(p, it) }, errors(p), enEnabled, partRequired(rule, draft, p), targets?.invoke(p))
            }
        }
        if (missing) {
            Spacer(Modifier.height(12.dp))
            NamesMissingLine()
        }
        if (hint) {
            Spacer(Modifier.height(12.dp))
            MutedText(str(K.NAMES_PARTS_HINT), Modifier.testTag("names-hint"))
        }
    }
}

/** One of the four parts (tag `<prefix>-first-he`, `-last-he`, `-first-en`, `-last-en`); an English part is always left to right. */
@Composable
fun NamePartField(
    prefix: String,
    part: NamePart,
    value: String,
    onChange: (String) -> Unit,
    error: String?,
    enabled: Boolean = true,
    required: Boolean = false,
    target: FieldTarget? = null,
) {
    val (label, tag) = when (part) {
        NamePart.FirstHe -> K.NAMES_FIRST_HE to "first-he"
        NamePart.LastHe -> K.NAMES_LAST_HE to "last-he"
        NamePart.FirstEn -> K.NAMES_FIRST_EN to "first-en"
        NamePart.LastEn -> K.NAMES_LAST_EN to "last-en"
    }
    OmniTextField(
        value = value, onValueChange = onChange, label = str(label), maxLength = NAME_PART_MAX, ltr = !part.isHe,
        error = error?.let { str(it) }, modifier = (if (target != null) Modifier.fieldTarget(target, focusable = true) else Modifier).testTag("$prefix-$tag"), enabled = enabled, required = required,
        imeAction = ImeAction.Next,
    )
}

/** The "fill in a first and last name in at least one language" line shown after a refused save (tag `names-missing`). */
@Composable
fun NamesMissingLine() {
    Text(str(K.NAMES_ONE_REQUIRED), color = LocalOmniColors.current.danger, modifier = Modifier.testTag("names-missing"))
}
