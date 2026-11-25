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

    @Test fun `an empty start date field opens on today and an empty birth date field still on 1 January 2000`() {
        val latest = LocalDate.of(2027, 11, 25)
        assertEquals(today, pickerStart("", latest, minYear = 1980, fallback = today))
        assertEquals(today, pickerStart("31/12/1979", latest, minYear = 1980, fallback = today))
        assertEquals(LocalDate.of(1985, 3, 4), pickerStart("04/03/1985", latest, minYear = 1980, fallback = today))
        assertEquals(LocalDate.of(2000, 1, 1), pickerStart("", today))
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
        assertEquals(LocalDate.of(2023, 2, 28), pickerMove(2023, 2, 29, today))
    }

    @Test fun `a month or day out of range moves to the last one offered`() {
        assertEquals(today, pickerMove(2026, 12, 31, today))
        assertEquals(LocalDate.of(2026, 11, 23), pickerMove(2026, 11, 30, today))
        assertEquals(LocalDate.of(1990, 5, 17), pickerMove(1990, 5, 17, today))
    }

    @Test fun `a start date picker takes its first year and its last day as parameters`() {
        val latest = LocalDate.of(2027, 11, 25)
        assertEquals(LocalDate.of(1980, 1, 1), pickerMove(1950, 1, 1, latest, minYear = 1980))
        assertEquals(LocalDate.of(2027, 11, 25), pickerMove(2030, 12, 31, latest, minYear = 1980))
        assertEquals(1..11, pickerMonths(2027, latest))
        assertEquals(LocalDate.of(1985, 3, 4), pickerStart("04/03/1985", latest, minYear = 1980))
        assertEquals(BIRTH_PICKER_START, pickerStart("04/03/1970", latest, minYear = 1980))
        assertEquals(LocalDate.of(1970, 3, 4), pickerStart("04/03/1970", latest))
    }
}
