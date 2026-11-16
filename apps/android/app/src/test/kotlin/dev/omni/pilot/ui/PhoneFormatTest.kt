package dev.omni.pilot.ui

import org.junit.Assert.assertEquals
import org.junit.Test

class PhoneFormatTest {
    @Test fun mobileWithPlus() = assertEquals("050-970-0001", formatPhone("+972509700001"))
    @Test fun mobileWithoutPlus() = assertEquals("050-970-0001", formatPhone("972509700001"))
    @Test fun landline() = assertEquals("03-123-4567", formatPhone("+97231234567"))
    @Test fun voipPrefix() = assertEquals("077-123-4567", formatPhone("+972771234567"))
    @Test fun foreignKeepsPlus() = assertEquals("+15551234567", formatPhone("+15551234567"))
    @Test fun foreignGetsPlus() = assertEquals("+15551234567", formatPhone("15551234567"))
    @Test fun tooShortIsraeliUnchanged() = assertEquals("+9721234", formatPhone("+9721234"))
    @Test fun emptyUnchanged() = assertEquals("", formatPhone(""))
    @Test fun lettersUnchanged() = assertEquals("abc", formatPhone("abc"))
}
