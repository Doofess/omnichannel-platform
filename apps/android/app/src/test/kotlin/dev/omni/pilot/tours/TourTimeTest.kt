package dev.omni.pilot.tours

import dev.omni.pilot.appointments.staff.ToursFixtures
import dev.omni.pilot.calendar.GRID_HOUR_DP
import dev.omni.pilot.calendar.LayoutItem
import dev.omni.pilot.calendar.layoutDay
import dev.omni.pilot.calendar.lanesOf
import dev.omni.pilot.api.OmniJson
import dev.omni.pilot.api.model.Tour
import java.time.Instant
import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Test

class TourTimeTest {
    private fun tour(id: String, start: String, end: String): Tour =
        OmniJson.json.decodeFromString(Tour.serializer(), ToursFixtures.tour(id = id, startsAt = start, endsAt = end))

    @Test fun `the current mark is the 5-minute mark at or before now in Jerusalem`() {
        // 10:07 Jerusalem (UTC+2 in November) is 08:07Z.
        assertEquals(Instant.parse("2026-11-02T08:05:00Z"), currentTourMark(Instant.parse("2026-11-02T08:07:30Z")))
        assertEquals(Instant.parse("2026-11-02T08:05:00Z"), currentTourMark(Instant.parse("2026-11-02T08:05:00Z")))
        assertEquals(Instant.parse("2026-11-02T08:00:00Z"), currentTourMark(Instant.parse("2026-11-02T08:04:59Z")))
    }

    @Test fun `a slot reads as the Jerusalem day and minute and steps by five minutes`() {
        val slot = TourSlot(LocalDate.of(2026, 11, 2), 10 * 60 + 5)
        assertEquals(Instant.parse("2026-11-02T08:05:00Z"), slot.startsAt())
        assertEquals("10:05-10:15", slot.rangeText())
        assertEquals(10 * 60 + 10, slot.step(1).minutes)
        assertEquals(10 * 60, slot.step(-1).minutes)
        assertEquals(0, TourSlot(slot.day, 0).step(-1).minutes)
    }

    @Test fun `three back-to-back tours stack in one lane, at their true height`() {
        val tours = listOf(
            tour("a", "2026-11-02T08:00:00Z", "2026-11-02T08:10:00Z"),
            tour("b", "2026-11-02T08:10:00Z", "2026-11-02T08:20:00Z"),
            tour("c", "2026-11-02T08:20:00Z", "2026-11-02T08:30:00Z"),
        )
        val layout = layoutDay(LocalDate.of(2026, 11, 2), emptyList(), emptyList(), 6, 23, 64f, tours)
        assertEquals(3, layout.items.count { it.kind == LayoutItem.Kind.Tour })
        val laned = lanesOf(layout.items, minHeight = 28f)
        assertEquals(listOf(1, 1, 1), laned.map { it.lanes })
        assertEquals(listOf(0, 0, 0), laned.map { it.lane })
    }

    @Test fun `three back-to-back tours share one lane at the grid's hour height`() {
        val tours = listOf(
            tour("a", "2026-11-02T08:00:00Z", "2026-11-02T08:10:00Z"),
            tour("b", "2026-11-02T08:10:00Z", "2026-11-02T08:20:00Z"),
            tour("c", "2026-11-02T08:20:00Z", "2026-11-02T08:30:00Z"),
        )
        val items = layoutDay(LocalDate.of(2026, 11, 2), emptyList(), emptyList(), 6, 23, GRID_HOUR_DP, tours).items
        assertEquals(listOf(1, 1, 1), lanesOf(items, minHeight = 28f).map { it.lanes })
        for (i in items) assertEquals(24f, i.height, 0.01f)
        assertEquals(24f, items[1].top - items[0].top, 0.01f)
        assertEquals(24f, items[2].top - items[1].top, 0.01f)
    }

    @Test fun `overlapping tours of different givers share the width`() {
        val tours = listOf(
            tour("a", "2026-11-02T08:00:00Z", "2026-11-02T08:10:00Z"),
            tour("b", "2026-11-02T08:05:00Z", "2026-11-02T08:15:00Z"),
        )
        val laned = lanesOf(layoutDay(LocalDate.of(2026, 11, 2), emptyList(), emptyList(), 6, 23, 64f, tours).items, 28f)
        assertEquals(listOf(2, 2), laned.map { it.lanes })
    }
}
