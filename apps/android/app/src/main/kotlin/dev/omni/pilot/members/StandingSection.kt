package dev.omni.pilot.members

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.api.model.StandingSeries
import dev.omni.pilot.api.model.StandingSeriesState
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.OmniCard
import dev.omni.pilot.ui.theme.LocalOmniColors

private const val SKIPS_SHOWN = 5

/**
 * The member's standing weekly times (port of `StandingSection.tsx`): the series of the trainer's profile that name this
 * member (also as partner), active ones first, stopped ones labelled. The page shows it only to a role with `standing.manage_any` and to the
 * member's own trainer ([MemberGates.canStand]). [onEdit] gets the series id (null for a new one); [onStop] opens the stop
 * window.
 * Tags: `section-standing`, `standing-error`, `standing-none`, `series-<id>`, `series-<id>-state`, `series-<id>-slot-<i>`,
 * `series-<id>-skip-<date>-<time>`, `series-edit-<id>`, `series-stop-<id>`, `standing-add`.
 */
@Composable
fun StandingSection(
    member: Member,
    standing: StandingState,
    onEdit: (String?) -> Unit,
    onStop: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val c = LocalOmniColors.current
    val ctx = LocalStrings.current
    val mine = standing.series.orEmpty().filter { it.member_id == member.id || it.partner_member_id == member.id }
    val ordered = mine.filter { it.state == StandingSeriesState.ACTIVE } + mine.filter { it.state != StandingSeriesState.ACTIVE }
    Column(modifier.fillMaxWidth().testTag("section-standing"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            str(K.STANDING_TITLE), color = c.text, style = MaterialTheme.typography.titleMedium,
            modifier = Modifier.semantics { heading() },
        )
        standing.error?.let { Banner(resolveError(it, ctx), tone = BannerTone.Danger, modifier = Modifier.testTag("standing-error")) }
        if (standing.series != null && standing.error == null && ordered.isEmpty()) {
            MutedText(str(K.STANDING_NONE), Modifier.testTag("standing-none"))
        }
        for (s in ordered) SeriesCard(member, s, onEdit, onStop)
        if (member.bookable) {
            OmniButton(str(K.STANDING_ADD), onClick = { onEdit(null) }, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("standing-add"), icon = Icons.Filled.Add)
        }
    }
}

@Composable
private fun SeriesCard(member: Member, s: StandingSeries, onEdit: (String?) -> Unit, onStop: (String) -> Unit) {
    val c = LocalOmniColors.current
    val ctx = LocalStrings.current
    val active = s.state == StandingSeriesState.ACTIVE
    OmniCard(onClick = null, modifier = Modifier.fillMaxWidth().testTag("series-${s.id}")) {
        Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (!active) {
                Text(str(K.STANDING_STOPPED), color = c.text, fontWeight = FontWeight.Bold, modifier = Modifier.testTag("series-${s.id}-state"))
            }
            s.slots.forEachIndexed { i, sl ->
                Text(Standing.formatSlot(sl.weekday, sl.local_time, sl.duration_minutes, ctx), color = c.text, modifier = Modifier.testTag("series-${s.id}-slot-$i"))
            }
            for (o in Standing.skipped(s.occurrences).take(SKIPS_SHOWN)) {
                MutedText(Standing.skippedLine(o, member.form_of_address, ctx), Modifier.testTag("series-${s.id}-skip-${o.local_date}-${o.local_time}"))
            }
            if (active) {
                OmniButton(str(K.STANDING_EDIT), onClick = { onEdit(s.id) }, variant = ButtonVariant.Secondary, modifier = Modifier.testTag("series-edit-${s.id}"), icon = Icons.Filled.Edit)
                OmniButton(str(K.STANDING_STOP), onClick = { onStop(s.id) }, variant = ButtonVariant.Danger, modifier = Modifier.testTag("series-stop-${s.id}"))
            }
        }
    }
}
