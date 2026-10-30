package dev.omni.pilot.calendar

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.width
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.theme.LocalOmniColors

/**
 * [previous][title][next] with a word on each button (D237), the title wrapping rather than cut. A button shows only
 * with its handler (the first week cannot go back before today); "today" shows below when [onToday] is given.
 * Tags: `testTag`, `testTag-title`, `-prev`, `-next`, `-today`.
 */
@Composable
fun PeriodHeader(
    title: String,
    prevLabel: String,
    nextLabel: String,
    onPrev: (() -> Unit)?,
    onNext: (() -> Unit)?,
    testTag: String,
    modifier: Modifier = Modifier,
    onToday: (() -> Unit)? = null,
) {
    val c = LocalOmniColors.current
    Column(modifier.fillMaxWidth().testTag(testTag), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            if (onPrev != null) {
                OmniButton(prevLabel, onClick = onPrev, variant = ButtonVariant.Secondary, modifier = Modifier.width(IntrinsicSize.Max).testTag("$testTag-prev"))
            }
            Text(
                title,
                color = c.text,
                fontWeight = FontWeight.Bold,
                textAlign = TextAlign.Center,
                style = MaterialTheme.typography.titleSmall,
                modifier = Modifier.weight(1f).semantics { heading() }.testTag("$testTag-title"),
            )
            if (onNext != null) {
                OmniButton(nextLabel, onClick = onNext, variant = ButtonVariant.Secondary, modifier = Modifier.width(IntrinsicSize.Max).testTag("$testTag-next"))
            }
        }
        if (onToday != null) {
            OmniButton(str(K.APPOINTMENTS_TODAY), onClick = onToday, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("$testTag-today"))
        }
    }
}
