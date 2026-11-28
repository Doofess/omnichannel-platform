package dev.omni.pilot.appointments.search

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.AppointmentSearchHit
import dev.omni.pilot.appointments.AppointmentRow
import dev.omni.pilot.calendar.JerusalemTime
import dev.omni.pilot.calendar.dateText
import dev.omni.pilot.onboarding.resolveError
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.LocalStrings
import dev.omni.pilot.strings.str
import dev.omni.pilot.tours.TourRow
import dev.omni.pilot.ui.AppIcons
import dev.omni.pilot.ui.Banner
import dev.omni.pilot.ui.BannerTone
import dev.omni.pilot.ui.ButtonVariant
import dev.omni.pilot.ui.MutedText
import dev.omni.pilot.ui.OmniButton
import dev.omni.pilot.ui.OmniIconButton
import dev.omni.pilot.ui.OmniTextField
import dev.omni.pilot.ui.contentBottomPadding
import dev.omni.pilot.ui.theme.LocalOmniColors
import java.time.LocalDate
import kotlinx.coroutines.launch

/** One line of the results list: a part heading, a day heading or a hit. */
private sealed interface Line {
    val key: String

    data class Part(val upcoming: Boolean) : Line {
        override val key get() = "part-$upcoming"
    }

    data class Day(val upcoming: Boolean, val day: LocalDate) : Line {
        override val key get() = "day-$upcoming-$day"
    }

    data class Hit(val hit: AppointmentSearchHit) : Line {
        override val key get() = hit.appointment?.let { "a-${it.id}" } ?: "t-${hit.tour?.id}"
    }
}

private fun startOf(h: AppointmentSearchHit): String? = h.appointment?.starts_at ?: h.tour?.starts_at

/** The hits in the order given, each part under its heading and each run of one local day under a day heading. */
private fun lines(hits: List<AppointmentSearchHit>): List<Line> {
    val out = mutableListOf<Line>()
    var part: Boolean? = null
    var day: LocalDate? = null
    for (h in hits) {
        val start = startOf(h) ?: continue
        if (part != h.upcoming) {
            part = h.upcoming
            day = null
            out += Line.Part(h.upcoming)
        }
        val d = JerusalemTime.localDate(start)
        if (d != day) {
            day = d
            out += Line.Day(h.upcoming, d)
        }
        out += Line.Hit(h)
    }
    return out
}

/**
 * The appointment search (S31, D538, D539): a full-screen page over the calendar. The top row has the back arrow, the field
 * (focused, keyboard up) and the clear button; below, the upcoming hits and then the past ones, by day in the order given, with
 * Load more. Tags: `search-close`, `search-field`, `search-clear`, `search-results`, `search-part-upcoming`, `search-part-past`,
 * `search-day-<date>`, `search-load-more`, `search-empty`, `search-error`; a hit is an `appt-row-<id>` or `tour-row-<id>`.
 */
@Composable
fun AppointmentSearchPage(
    vm: AppointmentSearchViewModel,
    viewer: ActingRole,
    onOpen: (String) -> Unit,
    onOpenTour: (String) -> Unit,
    onClose: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val state by vm.state.collectAsState()
    val c = LocalOmniColors.current
    val ctx = LocalStrings.current
    val scope = rememberCoroutineScope()
    // The typed text survives rotation and a visit to a result: it starts from what the model holds.
    var typed by rememberSaveable { mutableStateOf(vm.state.value.query) }
    val focus = remember { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current
    // The field takes focus and the keyboard only when the page opens: the flag survives a trip to a result, so coming back
    // leaves the keyboard down over the results; closing the page drops it, so the next open focuses again.
    var focused by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        if (!focused) {
            focus.requestFocus()
            keyboard?.show()
            focused = true
        }
    }
    // Coming back (or recreated by a rotation or a restart): a typed term the model has not answered is searched at once,
    // otherwise what was cancelled or moved meanwhile leaves the results (D539 lists confirmed ones only).
    LaunchedEffect(vm) { vm.resume(typed) }
    val items = remember(state.hits) { lines(state.hits) }
    // The page takes every touch: a tap where nothing on it answers must not reach the calendar still composed under it.
    Column(
        modifier.fillMaxSize().background(c.bg)
            .pointerInput(Unit) { awaitPointerEventScope { while (true) awaitPointerEvent() } }
            .testTag("search-page"),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(
            Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            OmniIconButton(AppIcons.CaretLeft, str(K.COMMON_BACK), onClick = onClose, modifier = Modifier.testTag("search-close"))
            OmniTextField(
                value = typed,
                onValueChange = {
                    typed = it
                    scope.launch { vm.setQuery(it) }
                },
                label = str(K.APPOINTMENTS_SEARCH_FIELD),
                modifier = Modifier.weight(1f).focusRequester(focus).testTag("search-field"),
                trailing = if (typed.isNotEmpty()) {
                    {
                        OmniIconButton(
                            AppIcons.X, str(K.APPOINTMENTS_SEARCH_CLEAR),
                            onClick = {
                                typed = ""
                                vm.clear()
                            },
                            modifier = Modifier.testTag("search-clear"),
                            variant = ButtonVariant.Quiet,
                        )
                    }
                } else {
                    null
                },
            )
        }
        state.error?.let { ref ->
            Banner(resolveError(ref, ctx), tone = BannerTone.Danger, modifier = Modifier.padding(horizontal = 16.dp).testTag("search-error"))
        }
        LazyColumn(
            Modifier.weight(1f).padding(horizontal = 16.dp).testTag("search-results"),
            verticalArrangement = Arrangement.spacedBy(8.dp),
            contentPadding = PaddingValues(bottom = contentBottomPadding(16.dp)),
        ) {
            if (state.searched && state.hits.isEmpty() && state.error == null) {
                item(key = "empty") { MutedText(str(K.APPOINTMENTS_SEARCH_EMPTY), Modifier.testTag("search-empty")) }
            }
            items(items, key = { it.key }) { line ->
                when (line) {
                    is Line.Part -> Text(
                        str(if (line.upcoming) K.APPOINTMENTS_UPCOMING else K.APPOINTMENTS_HISTORY),
                        color = c.text,
                        style = MaterialTheme.typography.titleMedium,
                        modifier = Modifier.padding(top = 8.dp).semantics { heading() }
                            .testTag(if (line.upcoming) "search-part-upcoming" else "search-part-past"),
                    )
                    is Line.Day -> Text(
                        dateText(line.day),
                        color = c.text,
                        style = MaterialTheme.typography.titleSmall,
                        modifier = Modifier.padding(top = 4.dp).semantics { heading() }.testTag("search-day-${line.day}"),
                    )
                    is Line.Hit -> {
                        val a = line.hit.appointment
                        val t = line.hit.tour
                        if (a != null) AppointmentRow(a, viewer, onClick = { onOpen(a.id) })
                        else if (t != null) TourRow(t, onClick = { onOpenTour(t.id) })
                    }
                }
            }
            if (state.nextCursor != null) {
                item(key = "more") {
                    OmniButton(
                        str(K.APPOINTMENTS_LOAD_MORE),
                        onClick = { scope.launch { vm.loadMore() } },
                        variant = ButtonVariant.Secondary,
                        busy = state.loadingMore,
                        modifier = Modifier.testTag("search-load-more"),
                    )
                }
            }
        }
    }
}
