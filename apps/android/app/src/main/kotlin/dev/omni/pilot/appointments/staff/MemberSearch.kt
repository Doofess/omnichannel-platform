package dev.omni.pilot.appointments.staff

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniTextField
import dev.omni.pilot.ui.formatPhone
import dev.omni.pilot.ui.theme.LocalOmniColors

/**
 * Finds the member to book for: the typed text goes to [onSearch] (the model waits 300 ms after the last key). A member
 * who cannot be booked is listed but cannot be picked, and the reason shows as a word. Tags: `member-search` (the field),
 * `member-<id>`, `member-error`, `member-none`.
 * A couple's member also lists the couples workouts left.
 */
@Composable
fun MemberSearch(
    text: String,
    results: List<Member>,
    searched: Boolean,
    error: String?,
    onSearch: (String) -> Unit,
    onPick: (Member) -> Unit,
    modifier: Modifier = Modifier,
    /** The word shown under a row that cannot be picked, or null when it can. The booking form keeps the inactive rule. */
    disabledReason: @Composable (Member) -> String? = { if (it.bookable) null else str(K.APPOINTMENTS_MEMBER_INACTIVE) },
    /** The row drawn as picked. */
    selectedId: String? = null,
    /** A line drawn under the empty-result text (tag `member-hint`). */
    hint: String? = null,
    /** One result row. The default is the booking list's own row (L30), so a caller that passes nothing is unchanged. */
    row: @Composable (Member) -> Unit = { m -> MemberRow(m, disabledReason(m), m.id == selectedId, onPick) },
    /** The search field carries the red star (the member to pick is required). */
    required: Boolean = false,
) {
    Column(modifier.fillMaxWidth().testTag("member-search-box"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        MemberSearchField(text, onSearch, required = required)
        error?.let { Banner(resolveError(it, LocalStrings.current), tone = BannerTone.Danger, modifier = Modifier.testTag("member-error")) }
        if (searched && error == null && results.isEmpty()) {
            MutedText(str(K.APPOINTMENTS_NO_MEMBERS), Modifier.testTag("member-none"))
            hint?.let { MutedText(it, Modifier.testTag("member-hint")) }
        }
        for (m in results) row(m)
    }
}

/** The search box of [MemberSearch] (tag `member-search`); the typed text survives rotation, [onSearch] gets every key. */
@Composable
fun MemberSearchField(text: String, onSearch: (String) -> Unit, modifier: Modifier = Modifier, required: Boolean = false) {
    var typed by rememberSaveable { mutableStateOf(text) }
    OmniTextField(
        value = typed,
        onValueChange = {
            typed = it
            onSearch(it)
        },
        label = str(K.APPOINTMENTS_MEMBER_SEARCH),
        modifier = modifier.testTag("member-search"),
        required = required,
    )
}

/** One member row (tag `member-<id>`): a [reason] greys it and blocks the pick, [selected] outlines it in the accent. */
@Composable
fun MemberRow(m: Member, reason: String?, selected: Boolean, onPick: (Member) -> Unit, modifier: Modifier = Modifier) {
    val c = LocalOmniColors.current
    val blocked = reason != null
    Surface(
        modifier = modifier.fillMaxWidth().defaultMinSize(minHeight = 56.dp).alpha(if (blocked) 0.6f else 1f)
            .selectable(selected = selected, enabled = !blocked, role = Role.Button, onClick = { onPick(m) })
            .testTag("member-${m.id}"),
        shape = RoundedCornerShape(12.dp),
        color = c.surface,
        border = BorderStroke(2.dp, if (selected) c.accent else c.border),
    ) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(m.display_name, color = c.text)
            Text(formatPhone(m.phone_e164), color = c.text, style = TextStyle(textDirection = TextDirection.Ltr))
            if (reason != null) Text(reason, color = c.muted)
            m.credit?.let { Text(str(K.APPOINTMENTS_WORKOUTS_LEFT, "n" to it.available), color = c.muted) }
            val couples = m.couples_credit
            if (m.couple_id != null && couples != null && reason != str(K.MEMBER_COUPLES_LEFT, "n" to couples.available)) Text(str(K.MEMBER_COUPLES_LEFT, "n" to couples.available), color = c.muted)
        }
    }
}
