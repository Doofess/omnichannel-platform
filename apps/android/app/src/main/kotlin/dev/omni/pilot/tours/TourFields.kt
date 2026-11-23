package dev.omni.pilot.tours

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.model.TourGiver
import dev.omni.pilot.calendar.PeriodHeader
import dev.omni.pilot.calendar.dateText
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.RequiredLabel
import dev.omni.pilot.ui.isolate
import dev.omni.pilot.ui.theme.LocalOmniColors
import java.time.LocalDate

/**
 * The day and the five-minute time of a tour: a day header with previous and next, the booked range in large type
 * ("10:05-10:15", always left-to-right), a step back and a step forward of five minutes, and Now (the current mark).
 * Tags: `<tag>-day` (the header, with `-prev`/`-next`), `<tag>-range`, `<tag>-earlier`, `<tag>-later`, `<tag>-now`.
 */
@Composable
fun TourTimeFields(
    slot: TourSlot,
    onDay: (LocalDate) -> Unit,
    onStep: (Int) -> Unit,
    onNow: () -> Unit,
    tag: String = "tour",
    modifier: Modifier = Modifier,
) {
    val c = LocalOmniColors.current
    Column(modifier, verticalArrangement = Arrangement.spacedBy(12.dp)) {
        MutedText(str(K.TOURS_DATE))
        PeriodHeader(
            title = dateText(slot.day),
            prevLabel = str(K.CALENDAR_PREV_DAY),
            nextLabel = str(K.CALENDAR_NEXT_DAY),
            onPrev = { onDay(slot.day.minusDays(1)) },
            onNext = { onDay(slot.day.plusDays(1)) },
            testTag = "$tag-day",
        )
        MutedText(str(K.TOURS_TIME))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            // A left-to-right isolate keeps the sign before the digits in Hebrew (a bare "−5" shows as "5−").
            OmniButton(isolate("−5"), onClick = { onStep(-1) }, variant = ButtonVariant.Secondary, modifier = Modifier.width(72.dp).testTag("$tag-earlier"))
            Text(
                str(K.TOURS_RANGE, "from" to slot.rangeText().substringBefore('-'), "to" to slot.rangeText().substringAfter('-')),
                color = c.text,
                style = MaterialTheme.typography.headlineSmall.merge(TextStyle(textDirection = TextDirection.Ltr)),
                fontWeight = FontWeight.Bold,
                modifier = Modifier.weight(1f).testTag("$tag-range"),
            )
            OmniButton(isolate("+5"), onClick = { onStep(1) }, variant = ButtonVariant.Secondary, modifier = Modifier.width(72.dp).testTag("$tag-later"))
        }
        OmniButton(str(K.TOURS_NOW), onClick = onNow, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("$tag-now"))
    }
}

/**
 * The receptionists who can give the tour, as chips; one that is busy at the chosen start says so in words (and in its
 * accessible name), not by colour. Tags: `<tag>-giver-<id>`, and `<tag>-giver-busy-<id>` on a busy chip.
 */
@Composable
fun TourGiverChips(
    givers: List<TourGiver>,
    selected: String?,
    onPick: (String) -> Unit,
    tag: String = "tour",
    modifier: Modifier = Modifier,
) {
    val c = LocalOmniColors.current
    val label = str(K.TOURS_GIVER)
    Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        RequiredLabel(label, required = true, modifier = Modifier.testTag("$tag-giver-label"), style = MaterialTheme.typography.bodyMedium, color = c.muted)
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            for (g in givers) {
                val on = g.staff_id == selected
                val busy = g.free == false
                val described = if (busy) g.display_name + ", " + str(K.TOURS_GIVER_BUSY) else g.display_name
                Surface(
                    modifier = Modifier.defaultMinSize(minWidth = 72.dp, minHeight = 48.dp)
                        .selectable(selected = on, role = Role.Button, onClick = { onPick(g.staff_id) })
                        .semantics { contentDescription = described }
                        .testTag("$tag-giver-${g.staff_id}"),
                    shape = RoundedCornerShape(24.dp),
                    color = if (on) c.accent else c.bg,
                    border = BorderStroke(2.dp, if (on) c.text else c.border),
                ) {
                    Row(Modifier.padding(horizontal = 14.dp, vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            (if (on) "✓ " else "") + g.display_name,
                            color = if (on) c.onAccent else c.text,
                            fontWeight = if (on) FontWeight.Bold else FontWeight.Normal,
                        )
                        if (busy) Text(str(K.TOURS_GIVER_BUSY), color = if (on) c.onAccent else c.muted, modifier = Modifier.testTag("$tag-giver-busy-${g.staff_id}"))
                    }
                }
            }
        }
    }
}
