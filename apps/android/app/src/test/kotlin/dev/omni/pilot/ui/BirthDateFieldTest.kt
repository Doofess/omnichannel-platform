package dev.omni.pilot.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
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

    private fun filtered(text: String, cursor: Int = text.length) = filterBirthDateInput(TextFieldValue(text, TextRange(cursor)))

    @Test fun `the offset mapping crosses the two slashes in both directions for every cursor position`() {
        // Eight digits are drawn as DD/MM/YYYY (10 characters): the slashes sit at drawn positions 2 and 5.
        val eight = BirthDateOffsets(8)
        assertEquals(listOf(0, 1, 2, 4, 5, 7, 8, 9, 10), (0..8).map { eight.originalToTransformed(it) })
        // A position right after a slash is the position after the digit before it.
        assertEquals(listOf(0, 1, 2, 2, 3, 4, 4, 5, 6, 7, 8), (0..10).map { eight.transformedToOriginal(it) })
        for (n in 0..8) {
            val m = BirthDateOffsets(n)
            val drawn = showBirthDate("12345678".take(n)).length
            var lastOriginal = -1
            for (t in 0..drawn) {
                val o = m.transformedToOriginal(t)
                assertTrue("drawn $t of $n maps to $o", o in 0..n)
                assertTrue("not decreasing at $t of $n", o >= lastOriginal)
                lastOriginal = o
            }
            var lastDrawn = -1
            for (o in 0..n) {
                val t = m.originalToTransformed(o)
                assertTrue("original $o of $n maps to $t", t in 0..drawn)
                assertTrue("not decreasing at $o of $n", t >= lastDrawn)
                lastDrawn = t
                // A digit position goes there and back to itself.
                assertEquals("round trip of $o of $n", o, m.transformedToOriginal(t))
            }
        }
        // A shorter text never maps past its end.
        assertEquals(3, BirthDateOffsets(3).transformedToOriginal(10))
        assertEquals(4, BirthDateOffsets(3).originalToTransformed(9))
    }

    @Test fun `deleting a digit in the middle shifts the later digits and keeps the cursor where the deletion happened`() {
        // 12041990 with the 4 deleted at cursor 3 leaves 1201990 and the cursor at 2.
        val after = filtered("1201990", cursor = 2)
        assertEquals("1201990", after.text)
        assertEquals(TextRange(2), after.selection)
        assertEquals("12/01/990", showBirthDate(after.text))
        // Drawn, that cursor stays before the first slash.
        assertEquals(2, BirthDateOffsets(after.text.length).originalToTransformed(after.selection.start))
        assertEquals("12/01/990", shapeBirthDate("1201990"))
    }

    @Test fun `a whole pasted date in any of the four forms is that date`() {
        for (pasted in listOf("1990-04-12", "12/04/1990", "12.04.1990", "12-04-1990", " 1990-04-12 ")) {
            val f = filtered(pasted)
            assertEquals(pasted, "12041990", f.text)
            assertEquals(pasted, TextRange(8), f.selection)
            assertEquals(pasted, "12/04/1990", shapeBirthDate(pasted))
        }
    }

    @Test fun `non-digits are dropped and the cursor stays, and at most eight digits are kept`() {
        // A letter typed after 12: nothing changes, the cursor stays after the 2.
        filtered("12a", cursor = 3).let {
            assertEquals("12", it.text)
            assertEquals(TextRange(2), it.selection)
        }
        // A letter typed in the middle of 1204: the digits are as before and the cursor is after the 1.
        filtered("1a204", cursor = 2).let {
            assertEquals("1204", it.text)
            assertEquals(TextRange(1), it.selection)
        }
        assertEquals("12041990", filtered("120419905").text)
        assertEquals(TextRange(8), filtered("120419905").selection)
        assertEquals("", filtered("abc").text)
        assertEquals("12041990", birthDateDigits("12/04/1990"))
        assertEquals("12", birthDateDigits("1a2"))
        // A date that is not whole is not a paste form: only its digits are kept.
        assertEquals("19900412", birthDateDigits("1990-04-1-2"))
    }

    @Test fun `round trip`() {
        for (iso in listOf("1990-04-12", "2000-01-01", "1900-12-31", "2026-11-21")) assertEquals(iso, birthDateToIso(birthDateFromIso(iso)))
        assertEquals("", birthDateFromIso(null))
        assertEquals("", birthDateFromIso(""))
    }
}
