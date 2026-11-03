package dev.omni.pilot.appointments

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.staff.isStaff

/** The four ways to see appointments, the same for every role. */
@Suppress("EnumEntryName")
enum class CalendarView { day, week, month, list }

/** What a role sees before it has chosen (D239): members start on the list, staff on the day. */
fun defaultView(role: ActingRole): CalendarView = if (!role.isStaff()) CalendarView.list else CalendarView.day
