package dev.omni.pilot.members

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.AppIcons
import dev.omni.pilot.ui.requiredLabel
import dev.omni.pilot.ui.glass.OmniDialog
import dev.omni.pilot.ui.theme.LocalOmniColors

private val OPTION_HEIGHT = 48.dp
private val LIST_HEIGHT = 336.dp
private const val OPTIONS_ABOVE = 2

/**
 * A start time picked from the half-hour grid (D169; the desktop uses a select here, a phone gets a pop-up list). The field
 * shows [value] or "—"; a tap opens a centred [OmniDialog] with every time of [Standing.GRID] as a scrolling list, opened
 * on the current one, which is marked. A tap on an option picks it and closes the list.
 * Tags: [testTag] for the field; `time-dialog`; `time-<HH:mm>` for each option.
 */
@Composable
fun TimeField(value: String?, onPick: (String) -> Unit, label: String, testTag: String, modifier: Modifier = Modifier, required: Boolean = false) {
    val c = LocalOmniColors.current
    var open by rememberSaveable { mutableStateOf(false) }
    val spoken = str(K.COMMON_REQUIRED_FIELD)
    Column(modifier, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        // The label is part of the field's one spoken name ("Start time, 19:00, button"), so it is not read on its own.
        Text(requiredLabel(label, required), Modifier.clearAndSetSemantics {}, color = c.muted, style = MaterialTheme.typography.bodyMedium)
        Surface(
            modifier = Modifier.fillMaxWidth().defaultMinSize(minHeight = OPTION_HEIGHT)
                .semantics(mergeDescendants = true) { contentDescription = if (required) "$label, $spoken" else label }
                .clickable(role = Role.Button, onClick = { open = true })
                .testTag(testTag),
            shape = RoundedCornerShape(12.dp),
            color = c.surface,
            border = BorderStroke(1.dp, c.border),
        ) {
            Row(Modifier.padding(horizontal = 14.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    value ?: "—", color = c.text,
                    style = TextStyle(textDirection = TextDirection.Ltr),
                )
            }
        }
    }
    if (open) {
        OmniDialog(title = str(K.STANDING_START_TIME_TITLE), onDismiss = { open = false }, testTag = "time-dialog") {
            val density = LocalDensity.current
            val optionPx = with(density) { OPTION_HEIGHT.roundToPx() }
            val maxScroll = (Standing.GRID.size * optionPx - with(density) { LIST_HEIGHT.roundToPx() }).coerceAtLeast(0)
            val current = Standing.GRID.indexOf(value).coerceAtLeast(0)
            // Opens on the current time (a couple of options above it stay in view); no effect, so the first frame is right.
            val scroll = rememberScrollState(initial = ((current - OPTIONS_ABOVE).coerceAtLeast(0) * optionPx).coerceAtMost(maxScroll))
            // A fixed-height scrolling column: the dialog's own column scrolls too, so a lazy list cannot be nested here.
            Column(Modifier.fillMaxWidth().height(LIST_HEIGHT).verticalScroll(scroll).selectableGroup()) {
                for (t in Standing.GRID) {
                    val selected = t == value
                    Row(
                        Modifier.fillMaxWidth().height(OPTION_HEIGHT)
                            .selectable(selected = selected, role = Role.RadioButton, onClick = { onPick(t); open = false })
                            .padding(horizontal = 14.dp)
                            .testTag("time-$t"),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        // The mark is a silent icon: the selected semantics already say it, so it is not read aloud twice.
                        Box(Modifier.size(24.dp)) {
                            if (selected) Icon(AppIcons.Check, contentDescription = null, tint = c.text)
                        }
                        Spacer(Modifier.width(8.dp))
                        Text(
                            t, color = c.text,
                            fontWeight = if (selected) FontWeight.Bold else FontWeight.Normal,
                            style = TextStyle(textDirection = TextDirection.Ltr),
                        )
                    }
                }
            }
        }
    }
}
