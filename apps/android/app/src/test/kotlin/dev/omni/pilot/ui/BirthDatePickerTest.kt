package dev.omni.pilot.ui

import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Test

/** What the birth date wheels offer: the range rules, with no screen. */
class BirthDatePickerTest {
    private val today = LocalDate.of(2026, 11, 23)

    @Test fun `the picker opens on the field's date when it is a real date in range`() {
        assertEquals(LocalDate.of(1990, 5, 17), pickerStart("17/05/1990", today))
        assertEquals(LocalDate.of(1900, 1, 1), pickerStart("01/01/1900", today))
        assertEquals(today, pickerStart("23/11/2026", today))
    }

    @Test fun `an incomplete, impossible, empty, too old or future date opens on 1 January 2000`() {
        for (v in listOf("31/02/1990", "12/0", "", "24/11/2026", "31/12/1899")) {
            assertEquals(v, BIRTH_PICKER_START, pickerStart(v, today))
        }
        assertEquals(LocalDate.of(2000, 1, 1), BIRTH_PICKER_START)
    }

    @Test fun `February has 29 days in a leap year and 28 in another`() {
        assertEquals(1..29, pickerDays(2024, 2, today))
        assertEquals(1..28, pickerDays(2023, 2, today))
        assertEquals(1..30, pickerDays(2023, 4, today))
    }

    @Test fun `in the current year nothing after today is offered`() {
        assertEquals(1..11, pickerMonths(2026, today))
        assertEquals(1..12, pickerMonths(2025, today))
        assertEquals(1..23, pickerDays(2026, 11, today))
        assertEquals(1..31, pickerDays(2026, 10, today))
    }

    @Test fun `29 February 2024 with the year moved to 2023 becomes 28 February`() {
        assertEquals(LocalDate.of(2023, 2, 28), pickerMove(LocalDate.of(2024, 2, 29), 2023, 2, 29, today))
    }

    @Test fun `a month or day out of range moves to the last one offered`() {
        assertEquals(today, pickerMove(LocalDate.of(2000, 12, 31), 2026, 12, 31, today))
        assertEquals(LocalDate.of(2026, 11, 23), pickerMove(LocalDate.of(2025, 11, 30), 2026, 11, 30, today))
        assertEquals(LocalDate.of(1990, 5, 17), pickerMove(LocalDate.of(2000, 1, 1), 1990, 5, 17, today))
    }
}
