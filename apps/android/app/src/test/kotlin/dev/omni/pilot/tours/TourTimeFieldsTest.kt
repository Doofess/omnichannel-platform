package dev.omni.pilot.tours

import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import dev.omni.pilot.testing.setOmni
import java.time.LocalDate
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class TourTimeFieldsTest {
    @get:Rule val rule = createComposeRule()

    // In a right-to-left layout a bare "−5" or "+5" shows as "5−" / "5+"; a left-to-right isolate keeps the sign first.
    @Test fun `the step labels keep the sign before the digits in Hebrew`() {
        rule.setOmni {
            TourTimeFields(TourSlot(LocalDate.of(2026, 11, 2), 10 * 60 + 5), onDay = {}, onStep = {}, onNow = {}, tag = "t")
        }
        rule.onNodeWithTag("t-earlier").assertTextEquals("\u2066−5\u2069")
        rule.onNodeWithTag("t-later").assertTextEquals("\u2066+5\u2069")
    }
}
