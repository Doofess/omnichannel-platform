package dev.omni.pilot.calendar

import dev.omni.pilot.api.OmniJson
import dev.omni.pilot.api.model.Appointment
import dev.omni.pilot.api.model.FreeWindow
import dev.omni.pilot.api.model.OfferedStart
import dev.omni.pilot.api.model.OfferedStartState
import java.time.LocalDate
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.double
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Runs the Kotlin calendar maths over the vectors that scripts/android/calendar-vectors.ts produced from client-core. */
class CalendarVectorsTest {
    private val all: JsonObject = javaClass.classLoader!!.getResourceAsStream("calendar-vectors.json")!!
        .bufferedReader().use { OmniJson.json.parseToJsonElement(it.readText()) }
        .jsonObject["cases"]!!.jsonObject

    private fun cases(name: String): List<JsonObject> = all[name]!!.jsonArray.map { it.jsonObject }
    private fun str(e: JsonElement?) = e!!.jsonPrimitive.content
    private fun date(e: JsonElement?) = LocalDate.parse(str(e))

    /** The vector appointments carry only id, times and status, so the other required fields are filled with placeholders. */
    private fun appointment(o: JsonObject): Appointment = OmniJson.json.decodeFromJsonElement(
        Appointment.serializer(),
        buildJsonObject {
            put("branch_id", "b")
            putJsonObject("member") { put("id", "m") }
            put("couple_id", JsonNull)
            put("partner_member_id", JsonNull)
            put("partner_display_name", JsonNull)
            putJsonObject("provider") {
                put("staff_id", "s")
                put("kind", "trainer")
            }
            putJsonObject("type") {
                put("id", "t")
                put("name_he", "t")
                put("name_en", JsonNull)
                put("color", "#000000")
            }
            putJsonObject("colour") {
                put("key", "yellow")
                put("source", "type")
            }
            put("duration_minutes", 60)
            put("version", 1)
            put("history", false)
            put("unfunded_legacy", false)
            putJsonArray("allowed_actions") {}
            o.forEach { (k, v) -> put(k, v) }
        },
    )

    private fun free(o: JsonObject): FreeWindow = OmniJson.json.decodeFromJsonElement(FreeWindow.serializer(), o)

    private fun assertRange(label: String, expected: JsonElement?, actual: Range) {
        assertEquals(label, str(expected!!.jsonObject["from"]), actual.from)
        assertEquals(label, str(expected.jsonObject["to"]), actual.to)
    }

    @Test fun `weekOf vectors`() {
        for (c in cases("weekOf")) {
            assertEquals(str(c["input"]), c["output"]!!.jsonArray.map { str(it) }, JerusalemTime.weekOf(date(c["input"])).map { it.toString() })
        }
    }

    @Test fun `dayRange vectors`() {
        for (c in cases("dayRange")) assertRange(str(c["input"]), c["output"], JerusalemTime.dayRange(date(c["input"])))
    }

    @Test fun `capRange vectors`() {
        for (c in cases("capRange")) {
            val input = c["input"]!!.jsonObject
            val actual = JerusalemTime.capRange(Range(str(input["from"]), str(input["to"])))
            val expected = c["output"]!!.jsonArray
            assertEquals(str(input["from"]), expected.size, actual.size)
            expected.forEachIndexed { i, e -> assertRange(str(input["from"]), e, actual[i]) }
        }
    }

    @Test fun `minutesFromDayStart vectors`() {
        for (c in cases("minutesFromDayStart")) {
            val input = c["input"]!!.jsonObject
            assertEquals(str(input["iso"]), c["output"]!!.jsonPrimitive.double, JerusalemTime.minutesFromDayStart(str(input["iso"]), date(input["date"])), 1e-3)
        }
    }

    @Test fun `formatTime vectors`() {
        for (c in cases("formatTime")) assertEquals(str(c["input"]), str(c["output"]), JerusalemTime.formatTime(str(c["input"])))
    }

    @Test fun `layoutDay vectors`() {
        for (c in cases("layoutDay")) {
            val input = c["input"]!!.jsonObject
            val label = "${str(input["date"])} ${input["pxPerHour"]}"
            val actual = layoutDay(
                date(input["date"]),
                input["appointments"]!!.jsonArray.map { appointment(it.jsonObject) },
                input["free"]!!.jsonArray.map { free(it.jsonObject) },
                input["startHour"]!!.jsonPrimitive.int,
                input["endHour"]!!.jsonPrimitive.int,
                input["pxPerHour"]!!.jsonPrimitive.double.toFloat(),
            )
            val expected = c["output"]!!.jsonObject
            assertEquals(label, expected["hiddenBefore"]!!.jsonPrimitive.int, actual.hiddenBefore)
            assertEquals(label, expected["hiddenAfter"]!!.jsonPrimitive.int, actual.hiddenAfter)
            val items = expected["items"]!!.jsonArray.map { it.jsonObject }
            assertEquals(label, items.size, actual.items.size)
            items.forEachIndexed { i, e ->
                val a = actual.items[i]
                assertEquals(label, if (str(e["kind"]) == "appt") LayoutItem.Kind.Appt else LayoutItem.Kind.Free, a.kind)
                assertEquals(label, str(e["id"]), a.id)
                assertEquals(label, e["top"]!!.jsonPrimitive.double, a.top.toDouble(), 1e-3)
                assertEquals(label, e["height"]!!.jsonPrimitive.double, a.height.toDouble(), 1e-3)
                assertEquals(label, str(e["startsAt"]), a.startsAt)
                assertEquals(label, str(e["endsAt"]), a.endsAt)
                assertEquals(label, (e["state"] as? JsonPrimitive)?.contentOrNull, a.state)
            }
        }
    }

    @Test fun `lanesOf vectors`() {
        for (c in cases("lanesOf")) {
            val input = c["input"]!!.jsonObject
            val items = input["items"]!!.jsonArray.map {
                val o = it.jsonObject
                LayoutItem(
                    LayoutItem.Kind.Appt, str(o["id"]), o["top"]!!.jsonPrimitive.double.toFloat(), o["height"]!!.jsonPrimitive.double.toFloat(),
                    str(o["startsAt"]), str(o["endsAt"]), null, null,
                )
            }
            val actual = lanesOf(items, input["minHeight"]!!.jsonPrimitive.double.toFloat())
            val expected = c["output"]!!.jsonArray.map { it.jsonObject }
            val name = str(input["name"])
            assertEquals(name, expected.size, actual.size)
            expected.forEachIndexed { i, e ->
                assertEquals(name, str(e["id"]), actual[i].item.id)
                assertEquals(name, e["lane"]!!.jsonPrimitive.int, actual[i].lane)
                assertEquals(name, e["lanes"]!!.jsonPrimitive.int, actual[i].lanes)
            }
        }
    }

    @Test fun `groupByDay vectors`() {
        for (c in cases("groupByDay")) {
            val actual = groupByDay(c["input"]!!.jsonArray.map { appointment(it.jsonObject) })
            val expected = c["output"]!!.jsonArray.map { it.jsonObject }
            assertEquals(expected.size, actual.size)
            expected.forEachIndexed { i, e ->
                assertEquals(str(e["day"]), actual[i].day.toString())
                assertEquals(e["ids"]!!.jsonArray.map { str(it) }, actual[i].items.map { "${it.id}@${it.starts_at}" })
            }
        }
    }

    @Test fun `weeksOfMonth vectors`() {
        for (c in cases("weeksOfMonth")) {
            val input = c["input"]!!.jsonObject
            val actual = weeksOfMonth(input["year"]!!.jsonPrimitive.int, input["month"]!!.jsonPrimitive.int)
            assertEquals(input.toString(), c["output"]!!.jsonArray.map { w -> w.jsonArray.map { str(it) } }, actual.map { w -> w.map { it.toString() } })
        }
    }

    @Test fun `dst days`() {
        for (day in listOf("2026-10-25", "2027-03-26")) {
            val d = LocalDate.parse(day)
            assertRange(day, cases("dayRange").single { str(it["input"]) == day }["output"], JerusalemTime.dayRange(d))
            val minutes = cases("minutesFromDayStart").filter { str(it["input"]!!.jsonObject["date"]) == day }
            assertTrue(minutes.isNotEmpty())
            for (c in minutes) {
                val iso = str(c["input"]!!.jsonObject["iso"])
                assertEquals(iso, c["output"]!!.jsonPrimitive.double, JerusalemTime.minutesFromDayStart(iso, d), 1e-3)
                assertEquals(iso, str(cases("formatTime").first { str(it["input"]) == iso }["output"]), JerusalemTime.formatTime(iso))
            }
        }
    }

    @Test fun `startsByDay groups by Jerusalem date`() {
        val a = OfferedStart("2026-10-29T21:30:00Z", OfferedStartState.PUBLISHED_LOCKED, "p")
        val b = OfferedStart("2026-10-29T22:00:00Z", OfferedStartState.PUBLISHED_LOCKED, "p")
        val grouped = startsByDay(listOf(a, b))
        assertEquals(listOf(a), grouped[LocalDate.parse("2026-10-29")])
        assertEquals(listOf(b), grouped[LocalDate.parse("2026-10-30")])
    }
}
