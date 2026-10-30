package dev.omni.pilot.members

import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PackageRulesTest {
    @Test fun `price in shekels becomes agorot`() {
        assertEquals(12000L, PackageRules.priceToMinor("120"))
        assertEquals(9950L, PackageRules.priceToMinor("99,5"))
        assertEquals(9950L, PackageRules.priceToMinor(" 99.50 "))
        assertEquals(10_000_000L, PackageRules.priceToMinor("100000"))
        assertNull(PackageRules.priceToMinor("100000.01"))
        assertNull(PackageRules.priceToMinor("1.234"))
        assertNull(PackageRules.priceToMinor("-5"))
        assertNull(PackageRules.priceToMinor(""))
    }

    @Test fun `default expiry is one year, 29 February becomes 28`() {
        assertEquals(LocalDate.of(2027, 10, 30), PackageRules.defaultExpiry(LocalDate.of(2026, 10, 30)))
        assertEquals(LocalDate.of(2025, 2, 28), PackageRules.defaultExpiry(LocalDate.of(2024, 2, 29)))
    }

    @Test fun `steps never go before the minimum`() {
        val min = LocalDate.of(2026, 10, 30)
        assertEquals(LocalDate.of(2026, 11, 6), PackageRules.step(min, weeks = 1, min = min))
        assertEquals(min, PackageRules.step(min.plusDays(3), weeks = -1, min = min))
        assertEquals(min, PackageRules.step(min, months = -1, min = min))
        // A month step keeps the end of a short month (31 January plus one month).
        assertEquals(LocalDate.of(2027, 2, 28), PackageRules.step(LocalDate.of(2027, 1, 31), months = 1, min = min))
    }
}
