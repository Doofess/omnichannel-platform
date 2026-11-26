package dev.omni.pilot.sales

import dev.omni.pilot.api.model.FreeWorkoutTotals
import dev.omni.pilot.api.model.MonthKindTotals
import dev.omni.pilot.api.model.MonthTotals
import dev.omni.pilot.api.model.PriceEntry
import dev.omni.pilot.api.model.PriceEntryKind
import dev.omni.pilot.strings.Lang
import java.time.Instant
import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// The cases of packages/client-core/test/sales.test.ts, one for one.
class SalesRulesTest {
    private val manager = listOf("reports.branch_totals", "price_list.read", "history.read_counts", "history.read_amounts")
    private val chain = manager + "price_list.edit"
    private val reception = listOf("price_list.read", "history.read_counts", "history.read_amounts")
    private val trainer = listOf("history.read_counts")

    private fun at(s: String) = Instant.parse(s)

    // ---- salesPowers ----

    @Test fun `manager family has totals, prices, history, amounts and no edit`() {
        assertEquals(SalesPowers(seesTotals = true, seesPrices = true, editsPrices = false, seesHistory = true, seesAmounts = true), salesPowers(manager))
    }

    @Test fun `chain admin edits prices`() = assertTrue(salesPowers(chain).editsPrices)

    @Test fun `edit alone shows the price list`() = assertTrue(salesPowers(listOf("price_list.edit")).seesPrices)

    @Test fun `receptionist has prices, history and amounts, no totals, no edit`() {
        assertEquals(SalesPowers(seesTotals = false, seesPrices = true, editsPrices = false, seesHistory = true, seesAmounts = true), salesPowers(reception))
    }

    @Test fun `trainer has history only`() {
        assertEquals(SalesPowers(seesTotals = false, seesPrices = false, editsPrices = false, seesHistory = true, seesAmounts = false), salesPowers(trainer))
    }

    @Test fun `no list means nothing`() {
        val p = salesPowers(null)
        assertEquals(SalesPowers(false, false, false, false, false), p)
        assertFalse(p.sees)
    }

    @Test fun `sees needs totals or prices`() {
        assertTrue(salesPowers(manager).sees)
        assertTrue(salesPowers(reception).sees)
        assertFalse(salesPowers(trainer).sees)
    }

    // ---- day ranges (the cases of sales.test.ts, one for one) ----

    private fun day(s: String) = LocalDate.parse(s)

    @Test fun `the opening range is the 1st of the month 11 months ago to today`() {
        assertEquals(DayRange(day("2025-12-01"), day("2026-11-26")), defaultDayRange(at("2026-11-26T10:00:00Z")))
    }

    @Test fun `2026-11-30T22-30Z is already 1 December in Jerusalem`() {
        assertEquals(DayRange(day("2026-01-01"), day("2026-12-01")), defaultDayRange(at("2026-11-30T22:30:00Z")))
    }

    @Test fun `dayRangeProblem says order when To is before From`() {
        assertEquals(RangeProblem.Order, dayRangeProblem(day("2026-11-11"), day("2026-11-10")))
        assertNull(dayRangeProblem(day("2026-11-10"), day("2026-11-10")))
    }

    @Test fun `dayRangeProblem says tooLong over 24 months touched`() {
        assertNull(dayRangeProblem(day("2024-12-15"), day("2026-11-10")))
        assertEquals(RangeProblem.TooLong, dayRangeProblem(day("2024-11-30"), day("2026-11-01")))
    }

    @Test fun `fromBounds runs from 23 months before To's month to To`() {
        assertEquals(DayRange(day("2024-12-01"), day("2026-11-26")), fromBounds(day("2026-11-26")))
    }

    @Test fun `toBounds runs from From to the earlier of today and 23 months after From's month`() {
        assertEquals(DayRange(day("2025-12-01"), day("2026-11-26")), toBounds(day("2025-12-01"), day("2026-11-26")))
        assertEquals(DayRange(day("2023-01-15"), day("2024-12-31")), toBounds(day("2023-01-15"), day("2026-11-26")))
    }

    @Test fun `monthCoverage names the covered days of a cut month and nothing for a whole one`() {
        assertEquals(DayRange(day("2026-11-01"), day("2026-11-26")), monthCoverage("2026-11", day("2025-12-01"), day("2026-11-26")))
        assertNull(monthCoverage("2025-12", day("2025-12-01"), day("2026-11-26")))
        assertEquals(DayRange(day("2025-12-05"), day("2025-12-31")), monthCoverage("2025-12", day("2025-12-05"), day("2026-11-26")))
        assertNull(monthCoverage("2026-02", day("2026-02-01"), day("2026-02-28")))
        // A month the range does not touch has no days to name (as in client-core).
        assertNull(monthCoverage("2026-12", day("2026-10-15"), day("2026-11-10")))
        assertNull(monthCoverage("2026-09", day("2026-10-15"), day("2026-11-10")))
    }

    @Test fun `formatCoverage is day dot month, an en dash, no zeros`() {
        assertEquals("1.11–26.11", formatCoverage(day("2026-11-01"), day("2026-11-26")))
        assertEquals("15.12–31.12", formatCoverage(day("2025-12-15"), day("2025-12-31")))
    }

    // ---- money ----

    @Test fun `parseNis accepts commas, decimals and the shekel sign`() {
        assertEquals(108000, parseNis("1,080"))
        assertEquals(108050, parseNis("1080.5"))
        assertEquals(20000, parseNis("₪ 200"))
        assertEquals(100000000, parseNis("1000000"))
    }

    @Test fun `parseNis takes the no-break space that formatNis prints`() {
        assertEquals(20000, parseNis("₪ 200"))
        assertEquals(20000, parseNis("200 ₪"))
    }

    @Test fun `parseNis drops every space JavaScript's backslash-s drops`() {
        // Spelled out rather than `(?U)`: Android's ICU engine rejects that flag (DeviceRegexTest).
        for (space in listOf(' ', ' ', ' ', '　', '﻿', '\u000B', ' ')) {
            assertEquals("U+%04X".format(space.code), 108000, parseNis("1${space}080"))
        }
        assertEquals(20000, parseNis("﻿₪ 200　"))
    }

    @Test fun `parseNis keeps refusing characters JavaScript's backslash-s does not drop`() {
        // U+200B (zero-width space) and U+0085 (next line) are outside JavaScript's \s, so the TypeScript refuses them.
        assertNull(parseNis("1​080"))
        assertNull(parseNis("1\u0085080"))
    }

    @Test fun `parseNis refuses the rest`() {
        for (bad in listOf("0", "-5", "abc", "1.234", "1000000.01", "1,08", "1.", "", "0.00", "1,0800", ",100", "1e3")) {
            assertNull("'$bad'", parseNis(bad))
        }
        assertEquals("whitespace of any kind is dropped, as in the TypeScript", 500, parseNis("5\n"))
    }

    @Test fun `parseNis never overflows on a long input`() {
        assertNull(parseNis("99999999999999999999"))
        assertNull(parseNis("1,000,000,000,000"))
    }

    @Test fun `parseNis reads the cents from the string`() {
        assertEquals(5, parseNis("0.05"))
        assertEquals(10, parseNis("0.1"))
        assertEquals(1999, parseNis("19.99"))
    }

    @Test fun `formatNis shows whole shekels without fractions and agorot with two`() {
        // The JVM places the sign and the direction marks differently from JS Intl; assert the digits and the sign.
        for (lang in Lang.entries) {
            val whole = formatNis(108000, lang)
            assertTrue(whole, whole.contains("1,080") && whole.contains("₪") && !whole.contains("1,080.0"))
            val frac = formatNis(108050, lang)
            assertTrue(frac, frac.contains("1,080.50") && frac.contains("₪"))
            assertTrue(formatNis(5, lang).contains("0.05"))
        }
        assertEquals("₪1,080", formatNis(108000, Lang.en).filterNot { it == '‎' || it == '‏' || it == ' ' })
    }

    @Test fun `formatMonth names the month and the year`() {
        assertEquals("November 2026", formatMonth("2026-11", Lang.en))
        assertTrue(formatMonth("2026-11", Lang.he).contains("2026"))
    }

    // ---- month lists ----

    private fun mt(month: String, p: Pair<Int, Int>, c: Pair<Int, Int>, f: Pair<Int, Int>) = MonthTotals(
        month, MonthKindTotals(p.first, p.second), MonthKindTotals(c.first, c.second), FreeWorkoutTotals(f.first, f.second),
    )

    @Test fun `newestFirst reverses the server order`() {
        val out = newestFirst(listOf(mt("2026-01", 0 to 0, 0 to 0, 0 to 0), mt("2026-02", 0 to 0, 0 to 0, 0 to 0)))
        assertEquals(listOf("2026-02", "2026-01"), out.map { it.month })
    }

    @Test fun `sumMonths adds the months and free is personal plus couples`() {
        val s = sumMonths(listOf(mt("2026-01", 2 to 200, 1 to 100, 1 to 2), mt("2026-02", 3 to 300, 4 to 400, 0 to 5)))
        assertEquals(KindSum(5, 500), s.personal)
        assertEquals(KindSum(5, 500), s.couples)
        assertEquals(8, s.free)
    }

    @Test fun `sumMonths does not overflow past two billion agorot`() {
        val big = 2_000_000_000
        val s = sumMonths(listOf(mt("2026-01", 1 to big, 0 to 0, 0 to 0), mt("2026-02", 1 to big, 0 to 0, 0 to 0)))
        assertEquals(4_000_000_000L, s.personal.totalMinor)
    }

    // ---- price list ----

    private fun pe(kind: String, size: Int, level: Int) = PriceEntry("$kind$size$level", PriceEntryKind(kind), size, level, 1, 1)

    @Test fun `sortPrices puts personal first, then size, then level`() {
        val out = sortPrices(listOf(pe("couples", 1, 1), pe("personal", 12, 2), pe("personal", 6, 3), pe("personal", 12, 1)))
        assertEquals(listOf("personal6/3", "personal12/1", "personal12/2", "couples1/1"), out.map { "${it.kind.value}${it.size}/${it.level}" })
    }

    @Test fun `isLive finds a live triple`() {
        val l = listOf(pe("personal", 12, 2))
        assertTrue(isLive(l, "personal", 12, 2))
        assertFalse(isLive(l, "couples", 12, 2))
        assertFalse(isLive(l, "personal", 12, 3))
    }
}
