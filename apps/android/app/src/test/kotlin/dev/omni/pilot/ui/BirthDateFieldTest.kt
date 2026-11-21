package dev.omni.pilot.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The two conversions of the birth date field: typed `DD/MM/YYYY` text and the ISO `YYYY-MM-DD` the model and the API keep. */
class BirthDateFieldTest {
    @Test fun `a complete valid date becomes ISO`() {
        assertEquals("1990-04-12", birthDateToIso("12/04/1990"))
    }

    @Test fun `a leading-zero day and month`() {
        assertEquals("2001-02-03", birthDateToIso("03/02/2001"))
        assertEquals("03/02/2001", birthDateFromIso("2001-02-03"))
    }

    @Test fun `an incomplete date is null`() {
        assertNull(birthDateToIso(""))
        assertNull(birthDateToIso("12/04"))
        assertNull(birthDateToIso("12/04/199"))
    }

    @Test fun `an impossible date is null`() {
        assertNull(birthDateToIso("31/02/1990"))
        assertNull(birthDateToIso("00/04/1990"))
        assertNull(birthDateToIso("12/13/1990"))
        assertEquals("1992-02-29", birthDateToIso("29/02/1992"))
        assertNull(birthDateToIso("29/02/1990"))
    }

    @Test fun `typing shows only digits with the slashes inserted`() {
        assertEquals("", shapeBirthDate(""))
        assertEquals("1", shapeBirthDate("1"))
        assertEquals("12", shapeBirthDate("12"))
        assertEquals("12/0", shapeBirthDate("120"))
        assertEquals("12/04", shapeBirthDate("1204"))
        assertEquals("12/04/1", shapeBirthDate("12041"))
        assertEquals("12/04/1990", shapeBirthDate("12/04/1990"))
        assertEquals("12/04/1990", shapeBirthDate("1204199055"))
        assertEquals("12/04/1990", shapeBirthDate("ab12-04.1990"))
    }

    @Test fun `round trip`() {
        for (iso in listOf("1990-04-12", "2000-01-01", "1900-12-31", "2026-11-21")) assertEquals(iso, birthDateToIso(birthDateFromIso(iso)))
        assertEquals("", birthDateFromIso(null))
        assertEquals("", birthDateFromIso(""))
    }
}
