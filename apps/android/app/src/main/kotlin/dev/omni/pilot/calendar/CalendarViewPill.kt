package dev.omni.pilot.calendar

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.lerp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Popup
import androidx.compose.ui.window.PopupPositionProvider
import androidx.compose.ui.window.PopupProperties
import dev.omni.pilot.appointments.CalendarView
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.AppIcons
import dev.omni.pilot.ui.glass.motionEnabled
import dev.omni.pilot.ui.theme.LocalOmniColors

/** The icon of a calendar view (S33): Day, Week, Month and List each have their own. */
fun CalendarView.icon(): ImageVector = when (this) {
    CalendarView.day -> AppIcons.CalendarDot
    CalendarView.week -> AppIcons.CalendarWeek
    CalendarView.month -> AppIcons.CalendarDots
    CalendarView.list -> AppIcons.ListBullets
}

@Composable
private fun CalendarView.word(): String = str(
    when (this) {
        CalendarView.day -> K.CALENDAR_VIEW_DAY
        CalendarView.week -> K.CALENDAR_VIEW_WEEK
        CalendarView.month -> K.CALENDAR_VIEW_MONTH
        CalendarView.list -> K.CALENDAR_VIEW_LIST
    },
)

private val PillSize = 48.dp
private val PanelEdge = 8.dp // room around the panel inside its window, so its shadow is not cut
private val Standard = CubicBezierEasing(0.2f, 0f, 0f, 1f)

/**
 * The view button of a calendar (S33, D536): a 48 dp round neutral button showing the icon of the view on show (tag
 * `calendar-view-menu`, icon tag `calendar-view-icon-<view>`; a screen reader hears the view's word as its state). It grows
 * into a rounded panel of Day, Week, Month and List (tag `calendar-view-panel`; rows `calendar-view-<view>` with `selected`
 * semantics, the view on show in the soft tone) whose top-end corner stays on the button's. With [motion] off it opens and
 * closes at once. Back, a tap outside or a choice closes it; Back closes it before any handler of the screen.
 */
@Composable
fun CalendarViewPill(
    view: CalendarView,
    onView: (CalendarView) -> Unit,
    modifier: Modifier = Modifier,
    motion: Boolean = motionEnabled(LocalContext.current),
) {
    val c = LocalOmniColors.current
    var open by remember { mutableStateOf(false) }
    val label = str(K.CALENDAR_VIEW_LABEL)
    val word = view.word()
    val animated by animateFloatAsState(
        targetValue = if (open) 1f else 0f,
        animationSpec = tween(250, easing = Standard),
        label = "calendar-view-pill",
    )
    val progress = if (motion) animated else if (open) 1f else 0f
    val showing = open || (motion && animated > 0f)
    val edgePx = with(LocalDensity.current) { PanelEdge.roundToPx() }
    // Registered after the screen's own handlers, so it runs first.
    BackHandler(enabled = open) { open = false }
    Box(modifier) {
        Surface(
            onClick = { open = true },
            modifier = Modifier.size(PillSize)
                .semantics { contentDescription = label; stateDescription = word; role = Role.Button }
                .testTag("calendar-view-menu"),
            shape = CircleShape,
            color = c.surface,
            contentColor = c.text,
            border = BorderStroke(0.5.dp, c.border),
        ) {
            Box(Modifier.size(PillSize), contentAlignment = Alignment.Center) {
                Icon(view.icon(), contentDescription = null, tint = c.text, modifier = Modifier.size(24.dp).testTag("calendar-view-icon-${view.name}"))
            }
        }
        if (showing) {
            Popup(
                popupPositionProvider = remember(edgePx) { TopEndOnAnchor(edgePx) },
                onDismissRequest = { open = false },
                properties = PopupProperties(focusable = true),
            ) {
                // The window keeps room around the panel for its shadow; a press in that room is outside the panel.
                Box(
                    Modifier.pointerInput(edgePx) {
                        awaitEachGesture {
                            val p = awaitFirstDown(requireUnconsumed = false).position
                            if (p.x < edgePx || p.y < edgePx || p.x > size.width - edgePx || p.y > size.height - edgePx) open = false
                        }
                    }.padding(PanelEdge),
                ) {
                    // The rows answer only once the panel is fully open: before that the panel lies over the pill, and a
                    // second tap there closes it instead of choosing the row under the finger.
                    GrowingPanel(view, progress, ready = open && progress >= 1f, onChoose = { open = false; onView(it) }, onClose = { open = false })
                }
            }
        }
    }
}

/**
 * Puts the panel's top-end corner on the anchor's top-end corner (right in English, left in Hebrew), the window holding
 * [edge] px of room around the panel, and keeps the window inside the screen.
 */
private class TopEndOnAnchor(private val edge: Int) : PopupPositionProvider {
    override fun calculatePosition(anchorBounds: IntRect, windowSize: IntSize, layoutDirection: LayoutDirection, popupContentSize: IntSize): IntOffset {
        val x = if (layoutDirection == LayoutDirection.Ltr) anchorBounds.right - popupContentSize.width + edge else anchorBounds.left - edge
        val y = anchorBounds.top - edge
        return IntOffset(
            x.coerceIn(0, (windowSize.width - popupContentSize.width).coerceAtLeast(0)),
            y.coerceIn(0, (windowSize.height - popupContentSize.height).coerceAtLeast(0)),
        )
    }
}

/**
 * The container of the panel: its size runs from the pill's to the rows' full size with [progress], its corners from 24 to
 * 16 dp. The rows are always measured at full size; the pill's icon sits at the top-end and fades out in the first third,
 * the rows fade in over the last two thirds. Until [ready], a press anywhere on it calls [onClose] and the rows do not answer.
 */
@Composable
private fun GrowingPanel(view: CalendarView, progress: Float, ready: Boolean, onChoose: (CalendarView) -> Unit, onClose: () -> Unit) {
    val c = LocalOmniColors.current
    val shape = RoundedCornerShape(lerp(24.dp, 16.dp, progress))
    val iconAlpha = (1f - progress * 3f).coerceIn(0f, 1f)
    val rowsAlpha = ((progress - 1f / 3f) * 1.5f).coerceIn(0f, 1f)
    Layout(
        content = {
            Icon(view.icon(), contentDescription = null, tint = c.text, modifier = Modifier.size(24.dp).alpha(iconAlpha))
            Column(Modifier.alpha(rowsAlpha).widthIn(min = 200.dp).width(IntrinsicSize.Max).padding(4.dp)) {
                for (v in CalendarView.entries) PanelRow(v, v == view, ready, onChoose)
            }
        },
        modifier = Modifier.testTag("calendar-view-panel")
            .shadow(3.dp, shape)
            .border(0.5.dp, c.border, shape)
            .background(c.surface, shape)
            .clip(shape)
            // A row that does not answer still takes the press, so the press is read whether or not it was taken.
            .pointerInput(ready) { if (!ready) awaitEachGesture { awaitFirstDown(requireUnconsumed = false); onClose() } },
    ) { measurables, constraints ->
        val pill = PillSize.roundToPx()
        val icon = measurables[0].measure(Constraints())
        val rows = measurables[1].measure(Constraints(maxWidth = constraints.maxWidth, maxHeight = constraints.maxHeight))
        val w = (pill + (rows.width - pill) * progress).toInt()
        val h = (pill + (rows.height - pill) * progress).toInt()
        layout(w, h) {
            rows.placeRelative(0, 0)
            val ix = if (layoutDirection == LayoutDirection.Ltr) w - (pill + icon.width) / 2 else (pill - icon.width) / 2
            icon.place(ix, (pill - icon.height) / 2)
        }
    }
}

@Composable
private fun PanelRow(v: CalendarView, on: Boolean, ready: Boolean, onChoose: (CalendarView) -> Unit) {
    val c = LocalOmniColors.current
    val tint = if (on) c.onAccentSoft else c.text
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp)
            .clip(RoundedCornerShape(12.dp))
            .then(if (on) Modifier.background(c.accentSoft) else Modifier)
            .semantics { selected = on }
            .testTag("calendar-view-${v.name}")
            .clickable(enabled = ready, role = Role.Button) { onChoose(v) }
            .padding(horizontal = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(v.icon(), contentDescription = null, tint = tint, modifier = Modifier.size(24.dp).testTag("calendar-view-row-icon-${v.name}"))
        Text(v.word(), color = tint, fontSize = 16.sp, fontWeight = if (on) FontWeight.Bold else FontWeight.Normal)
    }
}
