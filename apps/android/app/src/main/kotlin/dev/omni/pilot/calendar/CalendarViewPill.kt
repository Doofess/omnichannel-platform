package dev.omni.pilot.calendar

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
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
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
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
import dev.omni.pilot.ui.drawsIcon
import dev.omni.pilot.ui.glass.motionEnabled
import dev.omni.pilot.ui.roleIcon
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

/** One row of the people menu (S32, D537): a tour entry or a provider. [tag] is the row's test tag (`tours-<key>` or `provider-<id>`), [role] the roleIcon key ("receptionist" for tour entries, "trainer" or "consultant" for providers). */
data class PersonEntry(val tag: String, val name: String, val spoken: String, val role: String, val tour: Boolean)

/** The people menu: [entries] tour entries first, [chosen] the tag of the entry on show, [onPick] gets the tag chosen. */
data class PeopleMenu(val entries: List<PersonEntry>, val chosen: String?, val onPick: (String) -> Unit)

private enum class PillPanel { Views, People }

/**
 * The button of a calendar (S33, D536; S32, D537): a 48 dp-tall neutral capsule. Its view segment (tag `calendar-view-menu`,
 * icon tag `calendar-view-icon-<view>`; a screen reader hears the view's word as its state) grows into a rounded panel of
 * Day, Week, Month and List (tag `calendar-view-panel`; rows `calendar-view-<view>` with `selected` semantics, the view on
 * show in the soft tone). With [people], a people segment comes before it (tag `calendar-people`, its state the chosen
 * entry's spoken name) and grows into a scrollable list of the people (tag `calendar-people-panel`, list `provider-picker`,
 * rows tagged by their entry). With [onSearch] (S31, D538), a search button comes first of all (tag `calendar-search`, heard as
 * the word "Search"); pressing it closes an open panel and calls [onSearch]. A panel's top-end corner stays on the pill's. With [motion] off it opens and closes at once.
 * Back, a tap outside or a choice closes it; Back closes it before any handler of the screen.
 */
@Composable
fun CalendarViewPill(
    view: CalendarView,
    onView: (CalendarView) -> Unit,
    modifier: Modifier = Modifier,
    people: PeopleMenu? = null,
    onSearch: (() -> Unit)? = null,
    motion: Boolean = motionEnabled(LocalContext.current),
) {
    val c = LocalOmniColors.current
    var open by remember { mutableStateOf<PillPanel?>(null) }
    // The panel last open: a closing panel keeps its own rows while it shrinks.
    var last by remember { mutableStateOf(PillPanel.Views) }
    // The role or branch changed and the people menu is gone: its panel closes.
    LaunchedEffect(people == null) { if (people == null && open == PillPanel.People) open = null }
    val label = str(K.CALENDAR_VIEW_LABEL)
    val peopleLabel = str(K.APPOINTMENTS_PROVIDER_PICKER)
    val searchLabel = str(K.APPOINTMENTS_SEARCH_OPEN)
    val word = view.word()
    val animated by animateFloatAsState(
        targetValue = if (open != null) 1f else 0f,
        animationSpec = tween(250, easing = Standard),
        label = "calendar-view-pill",
    )
    val progress = if (motion) animated else if (open != null) 1f else 0f
    val showing = open != null || (motion && animated > 0f)
    val edgePx = with(LocalDensity.current) { PanelEdge.roundToPx() }
    val segments = 1 + (if (people != null) 1 else 0) + (if (onSearch != null) 1 else 0)
    val chosenSpoken = people?.entries?.firstOrNull { it.tag == people.chosen }?.spoken
    // Registered after the screen's own handlers, so it runs first.
    BackHandler(enabled = open != null) { open = null }
    Box(modifier) {
        Surface(
            modifier = Modifier.height(PillSize),
            shape = CircleShape,
            color = c.surface,
            contentColor = c.text,
            border = BorderStroke(0.5.dp, c.border),
        ) {
            Row {
                if (onSearch != null) {
                    Box(
                        Modifier.size(PillSize)
                            .semantics { contentDescription = searchLabel }
                            .testTag("calendar-search")
                            .clip(CircleShape)
                            .clickable(role = Role.Button) { open = null; onSearch() },
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(AppIcons.MagnifyingGlass, contentDescription = null, tint = c.text, modifier = Modifier.size(24.dp))
                    }
                }
                if (people != null) {
                    Box(
                        Modifier.size(PillSize)
                            .semantics { contentDescription = peopleLabel; if (chosenSpoken != null) stateDescription = chosenSpoken }
                            .testTag("calendar-people")
                            .clip(CircleShape)
                            .clickable(role = Role.Button) { open = PillPanel.People; last = PillPanel.People },
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(AppIcons.Users, contentDescription = null, tint = c.text, modifier = Modifier.size(24.dp))
                    }
                }
                Box(
                    Modifier.size(PillSize)
                        .semantics { contentDescription = label; stateDescription = word }
                        .testTag("calendar-view-menu")
                        .clip(CircleShape)
                        .clickable(role = Role.Button) { open = PillPanel.Views; last = PillPanel.Views },
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(view.icon(), contentDescription = null, tint = c.text, modifier = Modifier.size(24.dp).testTag("calendar-view-icon-${view.name}"))
                }
            }
        }
        if (showing) {
            Popup(
                popupPositionProvider = remember(edgePx) { TopEndOnAnchor(edgePx) },
                onDismissRequest = { open = null },
                properties = PopupProperties(focusable = true),
            ) {
                // The window keeps room around the panel for its shadow; a press in that room is outside the panel.
                Box(
                    Modifier.pointerInput(edgePx) {
                        awaitEachGesture {
                            val p = awaitFirstDown(requireUnconsumed = false).position
                            if (p.x < edgePx || p.y < edgePx || p.x > size.width - edgePx || p.y > size.height - edgePx) open = null
                        }
                    }.padding(PanelEdge),
                ) {
                    // The rows answer only once the panel is fully open: before that the panel lies over the pill, and a
                    // second tap there closes it instead of choosing the row under the finger.
                    GrowingPanel(
                        panel = last,
                        view = view,
                        people = people,
                        search = onSearch != null,
                        segments = segments,
                        progress = progress,
                        ready = open != null && progress >= 1f,
                        onView = { open = null; onView(it) },
                        onPerson = { open = null; people?.onPick?.invoke(it) },
                        onClose = { open = null },
                    )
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
 * The container of the panel: its size runs from the pill's (its segments wide, 48 dp tall) to the rows' full size with
 * [progress], its corners from 24 to 16 dp. The rows are always measured at full size; the pill's icons sit at the top-end
 * and fade out in the first third, the rows fade in over the last two thirds. Until [ready], a press anywhere on it calls
 * [onClose] and the rows do not answer.
 */
@Composable
private fun GrowingPanel(
    panel: PillPanel,
    view: CalendarView,
    people: PeopleMenu?,
    search: Boolean,
    segments: Int,
    progress: Float,
    ready: Boolean,
    onView: (CalendarView) -> Unit,
    onPerson: (String) -> Unit,
    onClose: () -> Unit,
) {
    val c = LocalOmniColors.current
    val shape = RoundedCornerShape(lerp(24.dp, 16.dp, progress))
    val iconAlpha = (1f - progress * 3f).coerceIn(0f, 1f)
    val rowsAlpha = ((progress - 1f / 3f) * 1.5f).coerceIn(0f, 1f)
    val peopleRows = panel == PillPanel.People && people != null
    Layout(
        content = {
            Row(Modifier.alpha(iconAlpha)) {
                if (search) Box(Modifier.size(PillSize), contentAlignment = Alignment.Center) { Icon(AppIcons.MagnifyingGlass, contentDescription = null, tint = c.text, modifier = Modifier.size(24.dp)) }
                if (people != null) Box(Modifier.size(PillSize), contentAlignment = Alignment.Center) { Icon(AppIcons.Users, contentDescription = null, tint = c.text, modifier = Modifier.size(24.dp)) }
                Box(Modifier.size(PillSize), contentAlignment = Alignment.Center) { Icon(view.icon(), contentDescription = null, tint = c.text, modifier = Modifier.size(24.dp)) }
            }
            if (peopleRows && people != null) {
                PeopleRows(people, rowsAlpha, ready, onPerson)
            } else {
                Column(Modifier.alpha(rowsAlpha).widthIn(min = 200.dp).width(IntrinsicSize.Max).padding(4.dp)) {
                    for (v in CalendarView.entries) PanelRow(
                        tag = "calendar-view-${v.name}",
                        on = v == view,
                        ready = ready,
                        spoken = null,
                        label = v.word(),
                        ellipsis = false,
                        icon = { tint -> Icon(v.icon(), contentDescription = null, tint = tint, modifier = Modifier.size(24.dp).testTag("calendar-view-row-icon-${v.name}")) },
                    ) { onView(v) }
                }
            }
        },
        modifier = Modifier.testTag(if (peopleRows) "calendar-people-panel" else "calendar-view-panel")
            .shadow(3.dp, shape)
            .border(0.5.dp, c.border, shape)
            .background(c.surface, shape)
            .clip(shape)
            // A row that does not answer still takes the press, so the press is read whether or not it was taken.
            .pointerInput(ready) { if (!ready) awaitEachGesture { awaitFirstDown(requireUnconsumed = false); onClose() } },
    ) { measurables, constraints ->
        val bar = PillSize.roundToPx()
        val pill = bar * segments
        val icons = measurables[0].measure(Constraints())
        val rows = measurables[1].measure(Constraints(maxWidth = constraints.maxWidth, maxHeight = constraints.maxHeight))
        val w = (pill + (rows.width - pill) * progress).toInt()
        val h = (bar + (rows.height - bar) * progress).toInt()
        layout(w, h) {
            rows.placeRelative(0, 0)
            icons.place(if (layoutDirection == LayoutDirection.Ltr) w - icons.width else 0, 0)
        }
    }
}

/** The people list (tag `provider-picker`): tour entries, a divider when both groups exist, then the providers; the chosen row is brought into view. */
@Composable
private fun PeopleRows(people: PeopleMenu, alpha: Float, ready: Boolean, onPerson: (String) -> Unit) {
    val c = LocalOmniColors.current
    val maxHeight = (LocalConfiguration.current.screenHeightDp * 0.6f).dp
    val tours = people.entries.filter { it.tour }
    val providers = people.entries.filterNot { it.tour }
    Column(
        Modifier.alpha(alpha).widthIn(min = 200.dp, max = 300.dp).width(IntrinsicSize.Max)
            .heightIn(max = maxHeight)
            .verticalScroll(rememberScrollState())
            .testTag("provider-picker")
            .padding(4.dp),
    ) {
        for (e in tours) PersonRow(e, e.tag == people.chosen, ready, onPerson)
        if (tours.isNotEmpty() && providers.isNotEmpty()) {
            Box(Modifier.fillMaxWidth().padding(vertical = 4.dp).height(0.5.dp).background(c.border))
        }
        for (e in providers) PersonRow(e, e.tag == people.chosen, ready, onPerson)
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun PersonRow(e: PersonEntry, on: Boolean, ready: Boolean, onPerson: (String) -> Unit) {
    val requester = remember { BringIntoViewRequester() }
    if (on) LaunchedEffect(Unit) { withFrameNanos { }; requester.bringIntoView() }
    PanelRow(
        tag = e.tag,
        on = on,
        ready = ready,
        // Only a row heard otherwise than it reads gets its own description (a provider is heard as "<name>, <role>", S32; a tour entry as its spoken text); a row whose spoken text is its name is heard as that text.
        spoken = e.spoken.takeIf { it != e.name },
        label = e.name,
        ellipsis = true,
        modifier = Modifier.bringIntoViewRequester(requester),
        icon = { tint -> roleIcon(e.role)?.let { Icon(it, contentDescription = null, tint = tint, modifier = Modifier.size(24.dp).drawsIcon("role-icon-${e.role}", it)) } },
    ) { onPerson(e.tag) }
}

/** A 48 dp row of a panel: an icon, then a word (16 sp); the row on show is filled with the soft tone and bold. */
@Composable
private fun PanelRow(
    tag: String,
    on: Boolean,
    ready: Boolean,
    spoken: String?,
    label: String,
    ellipsis: Boolean,
    icon: @Composable (Color) -> Unit,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    val c = LocalOmniColors.current
    val tint = if (on) c.onAccentSoft else c.text
    Row(
        modifier.fillMaxWidth().heightIn(min = 48.dp)
            .clip(RoundedCornerShape(12.dp))
            .then(if (on) Modifier.background(c.accentSoft) else Modifier)
            .semantics { selected = on; if (spoken != null) contentDescription = spoken }
            .testTag(tag)
            .clickable(enabled = ready, role = Role.Button, onClick = onClick)
            .padding(horizontal = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        icon(tint)
        Text(
            label, color = tint, fontSize = 16.sp, fontWeight = if (on) FontWeight.Bold else FontWeight.Normal,
            maxLines = if (ellipsis) 1 else Int.MAX_VALUE, overflow = if (ellipsis) TextOverflow.Ellipsis else TextOverflow.Clip,
            modifier = if (ellipsis) Modifier.weight(1f, fill = false) else Modifier,
        )
    }
}
