package dev.omni.pilot.calendar

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import dev.omni.pilot.appointments.CalendarView
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str
import dev.omni.pilot.ui.Segmented

/** Day, week, month or list: one row of worded choices, the same for every role. Options are tagged `calendar-view-<name>`. */
@Composable
fun ViewSwitch(selected: CalendarView, onSelect: (CalendarView) -> Unit, modifier: Modifier = Modifier) {
    val options = listOf(
        CalendarView.day to str(K.CALENDAR_VIEW_DAY),
        CalendarView.week to str(K.CALENDAR_VIEW_WEEK),
        CalendarView.month to str(K.CALENDAR_VIEW_MONTH),
        CalendarView.list to str(K.CALENDAR_VIEW_LIST),
    )
    Segmented(
        options = options.map { (view, label) -> view.name to label },
        selected = selected.name,
        onSelect = { name -> CalendarView.entries.firstOrNull { it.name == name }?.let(onSelect) },
        testTag = "calendar-view",
        modifier = modifier,
    )
}
