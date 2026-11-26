package dev.omni.pilot.tours

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.omni.pilot.api.model.Tour
import dev.omni.pilot.appointments.COLOUR_CHOICES
import dev.omni.pilot.appointments.TOUR_COLOUR
import dev.omni.pilot.appointments.appointmentBarColor
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.theme.LocalOmniColors
import dev.omni.pilot.ui.theme.Palette
import dev.omni.pilot.ui.theme.isDarkTheme

/** The violet swatch of a tour; an unknown key from a newer server draws as the tour colour, never as graphite. */
@Composable
internal fun tourSwatch(tour: Tour): Color {
    val dark = isDarkTheme()
    return if (tour.colour.key in KNOWN_KEYS) Palette.swatch(tour.colour.key, dark) else Palette.swatch(TOUR_COLOUR.value, dark)
}

private val KNOWN_KEYS = COLOUR_CHOICES.map { it.value }.toSet()

/**
 * The guest's first name, or null once the details are erased or the name is blank. It ends at the first space, tab,
 * line break, no-break space or other Unicode space, where the Windows app ends it too, so both apps show the same word.
 * The two differ only on characters nobody types into a name: Kotlin also stops at the control separators U+001C to
 * U+001F, and JavaScript also at U+FEFF.
 */
internal fun Tour.guestFirstName(): String? = guest?.name?.trim()?.takeWhile { !it.isWhitespace() }?.takeIf { it.isNotEmpty() }

/** "Tour, guest name, time range, giver" (an erased guest is left out), the accessible name of every tour block and row. */
@Composable
internal fun tourDescription(tour: Tour): String {
    val time = JerusalemTime.formatRange(tour.starts_at, tour.ends_at)
    val name = tour.guest?.name
    return if (name == null) str(K.TOURS_A11Y_ERASED, "time" to time, "giver" to tour.giver_name)
    else str(K.TOURS_A11Y, "name" to name, "time" to time, "giver" to tour.giver_name)
}

/**
 * One tour on a timeline, at its true height (ten minutes is a short block): a 16% violet tint with a solid bar on the
 * leading edge, and one clipped line of text. There is no icon (D517): the colour tells a tour from an appointment, and the accessible
 * name says "Tour" and everything else. With [nameOnly] (the week grid) the line is the guest's first name, or the word
 * "Tour" once the details are erased or the name is blank; otherwise it is "Tour · first name". The line is clipped,
 * never wrapped. There is no dragging.
 */
@Composable
fun TourBlock(tour: Tour, onClick: () -> Unit, modifier: Modifier = Modifier, nameOnly: Boolean = false) {
    val c = LocalOmniColors.current
    val swatch = tourSwatch(tour)
    val description = tourDescription(tour)
    val line = if (nameOnly) {
        tour.guestFirstName() ?: str(K.TOURS_LABEL)
    } else {
        listOfNotNull(str(K.TOURS_LABEL), tour.guestFirstName()).joinToString(" · ")
    }
    Row(
        modifier.clip(RoundedCornerShape(4.dp)).background(swatch.copy(alpha = Palette.BLOCK_TINT))
            .clickable(role = Role.Button, onClick = onClick)
            .testTag("tour-block-${tour.id}")
            .semantics(mergeDescendants = true) {
                appointmentBarColor = swatch
                contentDescription = description
            },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Spacer(Modifier.width(3.dp).fillMaxHeight().background(swatch))
        Text(
            line,
            color = c.text, fontSize = 12.sp, lineHeight = 14.sp, fontWeight = FontWeight.Bold,
            maxLines = 1, overflow = TextOverflow.Clip, softWrap = false,
            modifier = Modifier.fillMaxWidth().padding(horizontal = 4.dp),
        )
    }
}

/** One tour in a list: the bar, the range, "Tour" with the guest, the giver, and "Outside branch hours" when the hours moved (D154). Tag `tour-row-<id>`. */
@Composable
fun TourRow(tour: Tour, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val c = LocalOmniColors.current
    val swatch = tourSwatch(tour)
    val shape = RoundedCornerShape(12.dp)
    val description = tourDescription(tour)
    Row(
        modifier.fillMaxWidth().heightIn(min = 64.dp).height(IntrinsicSize.Min).clip(shape).background(swatch.copy(alpha = Palette.BLOCK_TINT))
            .clickable(role = Role.Button, onClick = onClick)
            .testTag("tour-row-${tour.id}")
            .semantics(mergeDescendants = true) {
                appointmentBarColor = swatch
                contentDescription = description
            },
    ) {
        Spacer(Modifier.width(4.dp).fillMaxHeight().background(swatch))
        androidx.compose.foundation.layout.Column(
            Modifier.weight(1f).padding(horizontal = 12.dp, vertical = 8.dp),
            verticalArrangement = androidx.compose.foundation.layout.Arrangement.spacedBy(2.dp),
        ) {
            Text(
                JerusalemTime.formatRange(tour.starts_at, tour.ends_at),
                color = c.text, fontWeight = FontWeight.Bold,
                style = androidx.compose.ui.text.TextStyle(textDirection = androidx.compose.ui.text.style.TextDirection.Ltr),
            )
            Text(listOfNotNull(str(K.TOURS_LABEL), tour.guest?.name).joinToString(" · "), color = c.text)
            Text(tour.giver_name, color = c.muted)
            if (tour.outside_branch_hours == true) Text(str(K.APPOINTMENTS_OUTSIDE_HOURS), color = c.text, fontSize = 12.sp, fontWeight = FontWeight.Bold)
        }
    }
}
