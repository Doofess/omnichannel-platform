package dev.omni.pilot.calendar

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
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
import dev.omni.pilot.ui.OmniIconButton
import dev.omni.pilot.ui.theme.LocalOmniColors

/**
 * [previous][title][next]: an arrow on each stepper, mirrored in Hebrew, with the words as their labels (D415, revising D237
 * for the steppers); the title wraps rather than cut. A button shows only with its handler (the first week cannot go back
 * before today) and an empty 48 dp space keeps the title centred; "today" stays a word button below when [onToday] is given.
 * The arrows and Today wear the accent fill, Gold's yellow (D418).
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
                OmniIconButton(Icons.AutoMirrored.Filled.KeyboardArrowLeft, prevLabel, onClick = onPrev, modifier = Modifier.testTag("$testTag-prev"), variant = ButtonVariant.Primary)
            } else {
                Spacer(Modifier.size(48.dp))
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
                OmniIconButton(Icons.AutoMirrored.Filled.KeyboardArrowRight, nextLabel, onClick = onNext, modifier = Modifier.testTag("$testTag-next"), variant = ButtonVariant.Primary)
            } else {
                Spacer(Modifier.size(48.dp))
            }
        }
        if (onToday != null) {
            OmniButton(str(K.APPOINTMENTS_TODAY), onClick = onToday, variant = ButtonVariant.Primary, modifier = Modifier.testTag("$testTag-today"))
        }
    }
}
