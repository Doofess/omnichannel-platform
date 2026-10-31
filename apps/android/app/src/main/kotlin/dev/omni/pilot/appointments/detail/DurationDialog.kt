package dev.omni.pilot.appointments.detail

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.calendar.dateText
import dev.omni.pilot.members.Standing
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.OmniTextField
import dev.omni.pilot.ui.glass.OmniDialog
import dev.omni.pilot.ui.theme.LocalOmniColors
import java.time.Instant

private val LRI = 0x2066.toChar().toString()
private val PDI = 0x2069.toChar().toString()

/**
 * The length window (port of `DurationSheet.tsx`, as a centred pop-up): − and + in 15-minute steps between 15 and 240,
 * the new end time, a required reason and a confirm that waits for a changed length. The overlap window follows when the
 * server asks. Tags: `duration-dialog`, `duration-less`, `duration-more`, `duration-value`, `duration-end`,
 * `duration-reason`, `duration-reason-error`, `duration-confirm`, `duration-error`, `duration-overlap-dialog`,
 * `duration-overlap-confirm`.
 */
@Composable
fun DurationDialog(model: DurationModel, onDismiss: () -> Unit) {
    val state by model.state.collectAsState()
    val c = LocalOmniColors.current
    val ctx = LocalStrings.current
    val end = LRI + JerusalemTime.formatTime(Instant.parse(model.startsAt).plusSeconds(state.minutes * 60L).toString()) + PDI
    val step = state.overlap
    if (step == null) {
        OmniDialog(title = str(K.DURATION_ACTION), onDismiss = onDismiss, dismissEnabled = !state.busy, canDismiss = { !model.state.value.busy }, testTag = "duration-dialog") {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                state.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("duration-error")) }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Stepper("−", str(K.STANDING_MINUTES_LESS), state.minutes > Standing.MIN_MINUTES, "duration-less", model::less)
                    Text(str(K.STANDING_SLOT_MINUTES, "n" to state.minutes), color = c.text, modifier = Modifier.testTag("duration-value"))
                    Stepper("+", str(K.STANDING_MINUTES_MORE), state.minutes < Standing.MAX_MINUTES, "duration-more", model::more)
                }
                Text(str(K.DURATION_NEW_END, "time" to end), color = c.text, modifier = Modifier.testTag("duration-end"))
                OmniTextField(
                    value = state.reason, onValueChange = model::setReason, label = str(K.APPOINTMENTS_REASON),
                    modifier = Modifier.testTag("duration-reason"),
                )
                if (state.reasonMissing) {
                    Text(str(K.COMMON_REASON_REQUIRED), color = c.danger, modifier = Modifier.testTag("duration-reason-error"))
                }
                OmniButton(
                    str(K.DURATION_CONFIRM), onClick = { model.submit() }, enabled = state.changed && !state.busy,
                    busy = state.busy, modifier = Modifier.testTag("duration-confirm"),
                )
            }
        }
    } else {
        OmniDialog(title = str(K.APPOINTMENTS_OVERLAP_TITLE), onDismiss = model::dismissOverlap, dismissEnabled = !state.busy, canDismiss = { !model.state.value.busy }, testTag = "duration-overlap-dialog") {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                state.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("duration-overlap-error")) }
                Text(str(K.APPOINTMENTS_OVERLAP_BODY), color = c.text)
                for (x in step.conflicts) {
                    Text(
                        dateText(JerusalemTime.localDate(x.starts_at)) + " " + LRI + JerusalemTime.formatRange(x.starts_at, x.ends_at) + PDI,
                        color = c.text, modifier = Modifier.testTag("duration-overlap-conflict"),
                    )
                }
                OmniButton(
                    str(K.APPOINTMENTS_OVERLAP_CONFIRM), onClick = { model.confirmOverlap() }, busy = state.busy,
                    modifier = Modifier.testTag("duration-overlap-confirm"),
                )
            }
        }
    }
}

/** A round − or + button, 48 dp; [label] is for screen readers. */
@Composable
private fun Stepper(symbol: String, label: String, enabled: Boolean, tag: String, onClick: () -> Unit) {
    val c = LocalOmniColors.current
    Box(
        Modifier.size(48.dp).alpha(if (enabled) 1f else 0.4f)
            .border(BorderStroke(1.dp, c.border), CircleShape)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .semantics { contentDescription = label }
            .testTag(tag),
        contentAlignment = Alignment.Center,
    ) {
        Text(symbol, color = c.text, style = MaterialTheme.typography.titleLarge)
    }
}
