package dev.omni.pilot.appointments

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import dev.omni.pilot.testing.AppointmentFixtures.appointment
import dev.omni.pilot.testing.english
import dev.omni.pilot.testing.setOmni
import dev.omni.pilot.ui.theme.Palette
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class AppointmentBlockTest {
    @get:Rule val rule = createComposeRule()

    private fun barColour(id: String) =
        rule.onNodeWithTag("appt-block-$id").fetchSemanticsNode().config[AppointmentBarColor]

    @Test fun `member sees the provider name, staff see the member name`() {
        val viewer = mutableStateOf(ActingRole.member)
        rule.setOmni(Lang.en) {
            AppointmentBlock(appointment("a1", member = "Dana", provider = "Noa"), viewer.value, compact = false, onClick = {})
        }
        rule.onNodeWithText("Noa").assertExists()
        rule.onNodeWithText("Dana").assertDoesNotExist()
        rule.onNodeWithText("Session").assertExists()
        viewer.value = ActingRole.trainer
        rule.waitForIdle()
        rule.onNodeWithText("Dana").assertExists()
        rule.onNodeWithText("Noa").assertDoesNotExist()
    }

    @Test fun `a couple shows both member names to staff`() {
        rule.setOmni(Lang.en) {
            AppointmentBlock(appointment("a1", member = "Dana", partner = "Lior"), ActingRole.manager, compact = false, onClick = {})
        }
        rule.onNodeWithText("Dana + Lior").assertExists()
    }

    @Test fun `cancelled shows the cancelled tag and history shows the history tag`() {
        rule.setOmni(Lang.en) {
            Column {
                AppointmentBlock(appointment("c1", status = "cancelled"), ActingRole.member, compact = false, onClick = {})
                AppointmentBlock(appointment("h1", history = true), ActingRole.member, compact = false, onClick = {})
            }
        }
        rule.onNodeWithText(english(K.APPOINTMENTS_CANCELLED), substring = true).assertExists()
        rule.onNodeWithText(english(K.APPOINTMENTS_HISTORY_TAG), substring = true).assertExists()
    }

    @Test fun `a past appointment the server did not mark history carries no history tag`() {
        rule.setOmni(Lang.en) {
            AppointmentBlock(appointment("p1", startsAt = "2020-01-05T07:00:00.000Z", endsAt = "2020-01-05T08:00:00.000Z"), ActingRole.trainer, compact = false, onClick = {})
        }
        rule.onNodeWithText(english(K.APPOINTMENTS_HISTORY_TAG), substring = true).assertDoesNotExist()
    }

    @Test fun `unknown colour and status draw safely`() {
        rule.setOmni(Lang.en) {
            AppointmentBlock(appointment("a1", colour = "pink", status = "no_show"), ActingRole.member, compact = false, onClick = {})
        }
        assertEquals(Palette.swatch("graphite", dark = false), barColour("a1"))
        rule.onNodeWithText(english(K.APPOINTMENTS_CANCELLED), substring = true).assertDoesNotExist()
    }

    @Test fun `a known colour draws its swatch`() {
        rule.setOmni(Lang.en) {
            AppointmentBlock(appointment("a1", colour = "teal"), ActingRole.member, compact = true, onClick = {})
        }
        assertEquals(Palette.swatch("teal", dark = false), barColour("a1"))
    }
}
