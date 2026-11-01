package dev.omni.pilot.appointments

import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.shell.Prefs
import java.io.File
import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class CalendarViewPrefTest {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined)
    private val file = File(System.getProperty("java.io.tmpdir"), "view-${UUID.randomUUID()}.preferences_pb")
    private val prefs = Prefs(PreferenceDataStoreFactory.create(scope = scope) { file })

    @After fun tearDown() {
        scope.cancel()
        file.delete()
    }

    private suspend fun shown(role: ActingRole) = prefs.calendarView(role).first() ?: defaultView(role)

    @Test fun `first time staff get day and members get list`() = runBlocking {
        for (role in ActingRole.entries) assertNull(prefs.calendarView(role).first())
        assertEquals(CalendarView.list, shown(ActingRole.member))
        for (role in listOf(ActingRole.trainer, ActingRole.consultant, ActingRole.receptionist, ActingRole.manager)) {
            assertEquals(CalendarView.day, shown(role))
        }
    }

    @Test fun `the choice is kept per role`() = runBlocking {
        prefs.setCalendarView(ActingRole.trainer, CalendarView.week)
        assertEquals(CalendarView.week, shown(ActingRole.trainer))
        assertEquals(CalendarView.day, shown(ActingRole.manager))
        prefs.setCalendarView(ActingRole.member, CalendarView.month)
        assertEquals(CalendarView.month, shown(ActingRole.member))
        assertEquals(CalendarView.week, shown(ActingRole.trainer))
    }
}
