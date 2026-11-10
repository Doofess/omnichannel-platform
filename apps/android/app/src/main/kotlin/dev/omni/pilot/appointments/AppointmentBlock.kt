package dev.omni.pilot.appointments

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsPropertyKey
import androidx.compose.ui.semantics.SemanticsPropertyReceiver
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.staff.isStaff
import dev.omni.pilot.api.model.Appointment
import dev.omni.pilot.api.model.AppointmentStatus
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.theme.LocalOmniColors
import dev.omni.pilot.ui.theme.Palette
import dev.omni.pilot.ui.theme.isDarkTheme

/** The colour of a block's leading bar, exposed so a test can read it. */
val AppointmentBarColor = SemanticsPropertyKey<Color>("AppointmentBarColor")
var SemanticsPropertyReceiver.appointmentBarColor: Color by AppointmentBarColor

/** How one appointment is drawn: a 16% tint of its swatch with a solid bar, or a plain surface with a dashed muted bar. */
internal class BlockLook(val cancelled: Boolean, val fill: Color, val bar: Color)

/** An unknown status draws as not cancelled; an unknown colour key draws as graphite. */
@Composable
internal fun blockLook(appt: Appointment): BlockLook {
    val c = LocalOmniColors.current
    if (appt.status == AppointmentStatus.CANCELLED) return BlockLook(cancelled = true, fill = c.surface, bar = c.muted)
    val swatch = Palette.swatch(appt.colour.key.value, dark = isDarkTheme())
    return BlockLook(cancelled = false, fill = swatch.copy(alpha = Palette.BLOCK_TINT), bar = swatch)
}

@Composable
internal fun typeName(appt: Appointment): String = typeName(LocalStrings.current.lang, appt.type.name_he, appt.type.name_en)

/** A type's name in [lang]: the English one when [lang] is English and there is one, else the Hebrew one. */
internal fun typeName(lang: Lang, nameHe: String, nameEn: String?): String = if (lang == Lang.en) nameEn ?: nameHe else nameHe

/** A member sees who they train with; staff see the member (and a couple's partner). */
internal fun otherParty(appt: Appointment, viewer: ActingRole): String =
    if (!viewer.isStaff()) {
        appt.provider.display_name.orEmpty()
    } else {
        listOfNotNull(appt.member.display_name, appt.partner_display_name).filter { it.isNotEmpty() }.joinToString(" + ")
    }

/**
 * The tags under a block, in order: "cancelled", then "History".
 *
 * The "History" tag shows exactly when the server marks the appointment `history`, nothing is derived on the device
 * (the rule is Expo's: `apps/mobile/src/appointments/AppointmentRow.tsx:51-54`, and `DayTimeline.tsx:138` for blocks).
 * The server sets it (`apps/api/src/booking/project.ts:29`, D133) only for a trainer reading a session of their own whose
 * member they no longer train: that session is kept read-only as history. A past date alone never shows it.
 */
@Composable
internal fun tagsOf(appt: Appointment, look: BlockLook): List<String> =
    listOfNotNull(
        if (look.cancelled) str(K.APPOINTMENTS_CANCELLED) else null,
        if (appt.history) str(K.APPOINTMENTS_HISTORY_TAG) else null,
    )

private val LtrStyle = TextStyle(textDirection = TextDirection.Ltr)

/** A dashed rounded outline, for free time. */
internal fun Modifier.dashedBorder(color: Color, radius: Dp = 8.dp, width: Dp = 1.dp): Modifier = drawBehind {
    val w = width.toPx()
    drawRoundRect(
        color,
        topLeft = Offset(w / 2, w / 2),
        size = Size(size.width - w, size.height - w),
        cornerRadius = CornerRadius(radius.toPx()),
        style = Stroke(w, pathEffect = PathEffect.dashPathEffect(floatArrayOf(10f, 8f))),
    )
}

/** The 4 dp bar on the leading edge: solid, or dashed when the appointment is cancelled. */
@Composable
internal fun ColourBar(look: BlockLook, modifier: Modifier = Modifier) {
    Spacer(
        modifier.width(4.dp).fillMaxHeight().let { m ->
            if (look.cancelled) {
                m.drawBehind {
                    drawLine(
                        look.bar, Offset(size.width / 2, 0f), Offset(size.width / 2, size.height), strokeWidth = size.width,
                        pathEffect = PathEffect.dashPathEffect(floatArrayOf(10f, 6f)),
                    )
                }
            } else {
                m.background(look.bar)
            }
        },
    )
}

@Composable
internal fun TagPill(text: String) {
    val c = LocalOmniColors.current
    Text(
        text,
        color = c.text,
        fontSize = 11.sp,
        modifier = Modifier.border(BorderStroke(1.dp, c.muted), RoundedCornerShape(6.dp)).padding(horizontal = 6.dp, vertical = 1.dp),
    )
}

/**
 * One appointment as a tinted block with a leading bar: the time, the type name, the other party, and words for the
 * cancelled and history states. A [compact] block fits what its size allows (a wide short one on one line, a narrow one
 * stacked), and says everything in its accessibility label.
 */
@Composable
fun AppointmentBlock(appt: Appointment, viewer: ActingRole, compact: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val c = LocalOmniColors.current
    val look = blockLook(appt)
    val range = JerusalemTime.formatRange(appt.starts_at, appt.ends_at)
    val who = otherParty(appt, viewer)
    val type = typeName(appt)
    val tags = tagsOf(appt, look)
    val struck = if (look.cancelled) TextDecoration.LineThrough else null
    val label = (listOf(range, who, type) + tags).filter { it.isNotEmpty() }.joinToString(", ")

    Row(
        // A compact block is given its height by the caller (BoxWithConstraints below cannot be measured intrinsically).
        modifier.let { if (compact) it else it.height(IntrinsicSize.Min) }.clip(RoundedCornerShape(8.dp)).background(look.fill)
            .clickable(role = Role.Button, onClick = onClick)
            .testTag("appt-block-${appt.id}")
            .semantics(mergeDescendants = true) {
                appointmentBarColor = look.bar
                if (compact) contentDescription = label
            },
    ) {
        ColourBar(look)
        if (!compact) {
            Column(Modifier.weight(1f).padding(horizontal = 8.dp, vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(range, color = c.text, fontSize = 13.sp, fontWeight = FontWeight.Bold, style = LtrStyle, textDecoration = struck, maxLines = 1)
                    if (who.isNotEmpty()) Text(who, color = c.text, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(type, color = c.text, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, textDecoration = struck, modifier = Modifier.weight(1f, fill = false))
                    tags.forEach { TagPill(it) }
                }
            }
        } else {
            BoxWithConstraints(Modifier.weight(1f)) {
                if (maxWidth >= WIDE) {
                    Row(
                        Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 2.dp),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(range, color = c.text, fontSize = 12.sp, fontWeight = FontWeight.Bold, style = LtrStyle, textDecoration = struck, maxLines = 1)
                        Text(
                            (listOf(who, type) + tags).filter { it.isNotEmpty() }.joinToString(" · "),
                            color = c.text, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, textDecoration = struck,
                        )
                    }
                } else {
                    val lines = ((maxHeight.value - 4f) / LINE_HEIGHT).toInt().coerceIn(1, 3)
                    Column(Modifier.fillMaxWidth().padding(horizontal = 3.dp, vertical = 2.dp)) {
                        Text(JerusalemTime.formatTime(appt.starts_at), color = c.text, fontSize = 11.sp, fontWeight = FontWeight.Bold, style = LtrStyle, textDecoration = struck, maxLines = 1)
                        if (lines >= 2) Text(type, color = c.text, fontSize = 10.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, textDecoration = struck)
                        if (lines >= 3 && who.isNotEmpty()) Text(who, color = c.text, fontSize = 10.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
        }
    }
}

private val WIDE = 160.dp
private const val LINE_HEIGHT = 14f
