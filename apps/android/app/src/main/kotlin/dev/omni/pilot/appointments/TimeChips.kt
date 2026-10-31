package dev.omni.pilot.appointments

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.omni.pilot.api.model.OfferedStart
import dev.omni.pilot.api.model.OfferedStartState
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.theme.LocalOmniColors

/**
 * Start times as HH:mm chips (always left to right, Asia/Jerusalem). With [showDraft] a draft start also says "draft";
 * a member never sees drafts, so passes false. [selected] is a start's `starts_at`. Tags: `time-<starts_at>`.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun TimeChips(
    starts: List<OfferedStart>,
    selected: String?,
    onSelect: (OfferedStart) -> Unit,
    showDraft: Boolean,
    modifier: Modifier = Modifier,
) {
    val c = LocalOmniColors.current
    FlowRow(modifier, horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for (s in starts) {
            val on = s.starts_at == selected
            val draft = showDraft && s.state == OfferedStartState.DRAFT
            val fg = if (on) c.onAccent else c.text
            Surface(
                modifier = Modifier.defaultMinSize(minWidth = 72.dp, minHeight = 48.dp)
                    .selectable(selected = on, role = Role.Button, onClick = { onSelect(s) })
                    .testTag("time-${s.starts_at}"),
                shape = RoundedCornerShape(24.dp),
                color = if (on) c.accent else c.bg,
                border = BorderStroke(2.dp, if (on) c.text else c.border),
            ) {
                // The Surface lays its child out at the chip's minimum size; the column centres its text inside that.
                Column(
                    Modifier.padding(horizontal = 14.dp, vertical = 6.dp),
                    verticalArrangement = Arrangement.Center,
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Text(
                        (if (on) "✓ " else "") + JerusalemTime.formatTime(s.starts_at),
                        color = fg,
                        fontWeight = if (on) FontWeight.Bold else FontWeight.Normal,
                        style = TextStyle(
                            textDirection = TextDirection.Ltr,
                            lineHeightStyle = LineHeightStyle(LineHeightStyle.Alignment.Center, LineHeightStyle.Trim.Both),
                        ),
                    )
                    if (draft) Text(str(K.APPOINTMENTS_DRAFT_TAG), color = fg, fontSize = 12.sp)
                }
            }
        }
    }
}
