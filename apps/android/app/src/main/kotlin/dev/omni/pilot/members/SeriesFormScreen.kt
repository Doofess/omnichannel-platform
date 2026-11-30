package dev.omni.pilot.members

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.omni.pilot.appointments.typeName
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.appointments.reason
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.Strings
import dev.omni.pilot.strings.formFor
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.BlockLeaving
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.OmniTextField
import dev.omni.pilot.ui.RequiredLabel
import dev.omni.pilot.ui.Screen
import dev.omni.pilot.ui.AppIcons
import dev.omni.pilot.ui.fieldTarget
import dev.omni.pilot.ui.rememberFieldTarget
import dev.omni.pilot.ui.theme.LocalOmniColors
import kotlinx.coroutines.launch

/**
 * Add or edit a member's standing weekly times (port of `SeriesForm.tsx`, a full screen, D277). Without access it shows the
 * no-access line in the member's form and nothing else; an edit shows `common.loading` until the stored series is read.
 * After a save it shows the summary; [onDone] leaves the screen.
 * A failed read keeps what was loaded and shows `series-load-error` with Retry (`series-retry`); a series that is no longer listed
 * shows `series-gone`; a trainer without an enabled profile shows `series-no-profile` (Android's back leaves either: D412 removed the gone state's Back, and the no-profile state never had one).
 * Tags: `series-form`, `series-loading`, `series-load-error`, `series-noaccess`, `series-error`, `series-type-fixed`,
 * `series-type-<id>`, `slot-<i>`, `slot-<i>-day-<d>`, `slot-<i>-time` (see [TimeField]), `slot-<i>-minus`, `slot-<i>-plus`,
 * `slot-<i>-minutes`, `slot-<i>-remove`, `slot-add`, `series-rows-error`, `series-booked-keep`, `series-booked-cancel`,
 * `series-reason`, `series-manager-hint`, `series-save`, `series-summary`, `series-summary-line-<i>`, `series-done`.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun SeriesFormScreen(vm: SeriesFormViewModel, onDone: () -> Unit, modifier: Modifier = Modifier) {
    val s by vm.state.collectAsState()
    val ctx = LocalStrings.current
    val c = LocalOmniColors.current
    val rowsAt = rememberFieldTarget()
    val reasonAt = rememberFieldTarget()
    val bannerAt = rememberFieldTarget()
    val scope = rememberCoroutineScope()
    // Leaving mid-save would drop the screen (and a fresh visit would send a second series with a new key).
    BlockLeaving(s.busy)
    LaunchedEffect(vm) { vm.load() }
    // The first field in error, in the order it shows: the rows, then the reason.
    LaunchedEffect(s.focusTick) {
        if (s.focusTick > 0) {
            when {
                s.rowsError && !s.complete -> rowsAt.reveal()
                s.reasonError -> reasonAt.reveal(focusIt = true)
            }
        }
    }
    LaunchedEffect(s.error) { if (s.error != null) bannerAt.reveal() }
    // The form (the last `when` branch below) is the only state that shows Save.
    val showsForm = s.member != null && s.allowed == true && !s.waiting && s.result == null &&
        !(vm.editing && !s.hasProfile) && !(vm.editing && s.existing == null)
    Screen(
        title = s.member?.display_name ?: str(K.STANDING_TITLE),
        icon = AppIcons.Repeat,
        modifier = modifier.testTag("series-form"),
        // Save stays at the bottom of the page, above the tab bar (S29).
        pinned = if (showsForm) {
            {
                OmniButton(
                    str(K.STANDING_SAVE),
                    onClick = vm::submit,
                    enabled = s.ready(vm.editing),
                    busy = s.busy, modifier = Modifier.testTag("series-save"),
                    icon = AppIcons.FloppyDisk,
                )
            }
        } else null,
    ) {
        val member = s.member
        val loadError = s.loadError
        val result = s.result
        // A failed read, the first or a later one, shows its error with Retry above whatever was already loaded.
        if (loadError != null) {
            Banner(resolveError(loadError, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("series-load-error"))
            OmniButton(str(K.COMMON_RETRY), onClick = { scope.launch { vm.load() } }, modifier = Modifier.testTag("series-retry"))
        }
        when {
            member == null || s.allowed == null || s.waiting -> if (loadError == null) MutedText(str(K.COMMON_LOADING), Modifier.testTag("series-loading"))
            s.allowed == false -> Banner(
                Strings.tAbout(formFor(member.form_of_address), K.STANDING_NO_ACCESS, ctx),
                tone = BannerTone.Danger, modifier = Modifier.testTag("series-noaccess"),
            )
            result != null -> {
                Column(Modifier.fillMaxWidth().testTag("series-summary"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        str(K.STANDING_SUMMARY), color = c.text, style = MaterialTheme.typography.titleMedium,
                        modifier = Modifier.semantics { heading() },
                    )
                    Standing.summaryLines(result, member.form_of_address, ctx).forEachIndexed { i, line ->
                        Text(line, color = c.text, modifier = Modifier.testTag("series-summary-line-$i"))
                    }
                    OmniButton(str(K.STANDING_DONE), onClick = onDone, modifier = Modifier.testTag("series-done"))
                }
            }
            // The series being edited is no longer in the trainer's list (stopped or removed elsewhere): nothing to edit.
            // The assigned trainer has no enabled profile, so no series list was read: say that, not "no longer available".
            vm.editing && !s.hasProfile -> if (loadError == null) {
                MutedText(about(member, K.STANDING_NO_PROFILE), Modifier.testTag("series-no-profile"))
            }
            vm.editing && s.existing == null -> if (loadError == null) {
                Banner(str(K.STANDING_GONE), tone = BannerTone.Danger, modifier = Modifier.testTag("series-gone"))
            }
            else -> {
                s.error?.let {
                    Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.fieldTarget(bannerAt).testTag("series-error"))
                }
                Text(str(K.STANDING_TYPE), color = c.text)
                if (s.existing != null) {
                    val type = s.chosenType
                    val name = if (type == null) "" else typeName(ctx.lang, type.name_he, type.name_en)
                    Text(name, color = c.text, modifier = Modifier.testTag("series-type-fixed"))
                } else {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        for (t in s.types) {
                            val name = typeName(ctx.lang, t.name_he, t.name_en)
                            ChoiceChip(name, t.id == s.chosenType?.id, "series-type-${t.id}", enabled = t.id !in s.blocked) { vm.setType(t.id) }
                        }
                    }
                    for ((id, block) in s.blocked) MutedText(block.reason(), Modifier.testTag("series-type-reason-$id"))
                }

                Text(str(K.STANDING_SLOTS), color = c.text)
                s.rows.forEachIndexed { i, row ->
                    SlotCard(vm, s, i, row)
                }
                if (s.rowsError && !s.complete) {
                    Text(str(K.STANDING_ROWS_INCOMPLETE), color = c.danger, modifier = Modifier.fieldTarget(rowsAt).testTag("series-rows-error"))
                }
                OmniButton(
                    str(K.STANDING_ADD_SLOT), onClick = vm::addRow, variant = ButtonVariant.Secondary,
                    enabled = s.rows.size < 14, modifier = Modifier.testTag("slot-add"),
                    icon = AppIcons.Plus,
                )

                if (s.existing != null) BookedChoice(s.booked, vm::setBooked, "series-booked")
                OmniTextField(
                    value = s.reason,
                    onValueChange = vm::setReason,
                    label = str(K.APPOINTMENTS_REASON),
                    error = if (s.reasonError) str(K.COMMON_REASON_REQUIRED) else null,
                    multiline = true, maxLength = 500,
                    modifier = Modifier.fieldTarget(reasonAt, focusable = true).testTag("series-reason"), required = vm.needsReason(s),
                )
                if (s.managerReason) MutedText(str(K.STANDING_MANAGER_REASON), Modifier.testTag("series-manager-hint"))
                // Save stays disabled without the trainer's enabled profile (D237): one muted line says why.
                if (!s.hasProfile) MutedText(about(member, K.STANDING_NO_PROFILE), Modifier.testTag("series-no-profile"))
            }
        }
    }
}

/** One bordered slot: weekday chips, the start time, the length with − and + steppers, and Remove when there is more than one. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun SlotCard(vm: SeriesFormViewModel, s: SeriesFormState, i: Int, row: SlotRow) {
    val c = LocalOmniColors.current
    val minutes = s.minutesOf(row)
    Column(
        Modifier.fillMaxWidth().border(BorderStroke(1.dp, c.border), RoundedCornerShape(12.dp)).padding(12.dp).testTag("slot-$i"),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        RequiredLabel(str(K.STANDING_SLOT_TITLE, "n" to i + 1), required = true, modifier = Modifier.testTag("slot-$i-title"), style = MaterialTheme.typography.bodyMedium, color = c.muted)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            for (d in 0..6) ChoiceChip(str("appointments.weekdayShort.$d"), row.weekday == d, "slot-$i-day-$d") { vm.setWeekday(i, d) }
        }
        TimeField(row.time, onPick = { vm.setTime(i, it) }, label = str(K.STANDING_START_TIME), testTag = "slot-$i-time", required = true)
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Stepper("−", str(K.STANDING_MINUTES_LESS), minutes > Standing.MIN_MINUTES, "slot-$i-minus") { vm.stepMinutes(i, -Standing.STEP_MINUTES) }
            Text(
                str(K.STANDING_SLOT_MINUTES, "n" to minutes), color = c.text,
                modifier = Modifier.testTag("slot-$i-minutes"),
            )
            Stepper("+", str(K.STANDING_MINUTES_MORE), minutes < Standing.MAX_MINUTES, "slot-$i-plus") { vm.stepMinutes(i, Standing.STEP_MINUTES) }
        }
        if (s.rows.size > 1) {
            OmniButton(str(K.STANDING_REMOVE_SLOT), onClick = { vm.removeRow(i) }, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("slot-$i-remove"))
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
