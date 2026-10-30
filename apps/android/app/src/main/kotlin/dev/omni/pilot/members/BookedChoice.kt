package dev.omni.pilot.members

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.theme.LocalOmniColors

/**
 * What happens to the sessions already booked (D188, D191): two large radio rows, each with a title and a line saying what
 * it does. [value] is `keep` (the default) or `cancel`. Tags: `<tagPrefix>-keep`, `<tagPrefix>-cancel`.
 */
@Composable
fun BookedChoice(value: String, onChange: (String) -> Unit, tagPrefix: String, modifier: Modifier = Modifier) {
    val c = LocalOmniColors.current
    Column(modifier.fillMaxWidth().selectableGroup(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(str(K.STANDING_BOOKED_FUTURE), color = c.text)
        ChoiceRow(str(K.STANDING_KEEP), str(K.STANDING_KEEP_EXPLAIN), value == "keep", "$tagPrefix-keep") { onChange("keep") }
        ChoiceRow(str(K.STANDING_CANCEL_BOOKED), str(K.STANDING_CANCEL_EXPLAIN), value == "cancel", "$tagPrefix-cancel") { onChange("cancel") }
    }
}

/** One radio row at least 56 dp tall: a bold title, then a muted line. The checked row gets a thicker border. */
@Composable
private fun ChoiceRow(title: String, explain: String, checked: Boolean, tag: String, onClick: () -> Unit) {
    val c = LocalOmniColors.current
    Surface(
        modifier = Modifier.fillMaxWidth().defaultMinSize(minHeight = 56.dp)
            .selectable(selected = checked, role = Role.RadioButton, onClick = onClick)
            .testTag(tag),
        shape = RoundedCornerShape(12.dp),
        color = c.surface,
        border = BorderStroke(if (checked) 2.dp else 1.dp, if (checked) c.text else c.border),
    ) {
        Row(Modifier.padding(12.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            RadioButton(
                selected = checked, onClick = null,
                colors = RadioButtonDefaults.colors(selectedColor = c.text, unselectedColor = c.text),
            )
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(title, color = c.text, fontWeight = FontWeight.Bold)
                MutedText(explain)
            }
        }
    }
}
