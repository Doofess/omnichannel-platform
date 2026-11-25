package dev.omni.pilot.staff

import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.english
import dev.omni.pilot.testing.hebrew
import dev.omni.pilot.ui.Tenure
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class TenureTest {
    private fun en(t: Tenure?) = tenureText(t) { key, args -> english(key, *args.toList().toTypedArray()) }
    private fun he(t: Tenure?) = tenureText(t) { key, args -> hebrew(key, *args.toList().toTypedArray()) }

    @Test fun `English words for each shape`() {
        for ((t, want) in listOf(
            Tenure(0, 0) to "Tenure: less than a month",
            Tenure(0, 1) to "Tenure: 1 month",
            Tenure(0, 2) to "Tenure: 2 months",
            Tenure(0, 5) to "Tenure: 5 months",
            Tenure(1, 0) to "Tenure: 1 year",
            Tenure(2, 0) to "Tenure: 2 years",
            Tenure(3, 0) to "Tenure: 3 years",
            Tenure(1, 1) to "Tenure: 1 year, 1 month",
            Tenure(2, 5) to "Tenure: 2 years, 5 months",
            Tenure(11, 5) to "Tenure: 11 years, 5 months",
        )) assertEquals(t.toString(), want, en(t))
    }

    @Test fun `no tenure gives null`() {
        assertNull(en(null))
        assertNull(he(null))
    }

    @Test fun `Hebrew joins with a vav before one or two months and a vav with a hyphen before a number`() {
        assertEquals("ותק: שנה וחודש", he(Tenure(1, 1)))
        assertEquals("ותק: שנה וחודשיים", he(Tenure(1, 2)))
        assertEquals("ותק: שנה ו-3 חודשים", he(Tenure(1, 3)))
        assertEquals("ותק: שנתיים ו-5 חודשים", he(Tenure(2, 5)))
        assertEquals("ותק: 4 שנים וחודש", he(Tenure(4, 1)))
    }
}
