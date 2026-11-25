package dev.omni.pilot.ui

import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The cases live in `packages/client-core/test/details-vectors.json`, which the TypeScript test reads too. Every array
 * in the file must have a runner here: a function added to the file without one fails `everyArrayInTheFileIsRun`.
 */
class PersonDetailsTest {
    private fun JsonElement?.text(): String? = if (this == null || this is JsonNull) null else jsonPrimitive.content

    private val file: JsonObject by lazy {
        val relative = "packages/client-core/test/details-vectors.json"
        val start = File("").absoluteFile
        val f = generateSequence(start) { it.parentFile }.map { File(it, relative) }.firstOrNull { it.isFile }
            ?: error("$relative was not found above $start")
        Json.parseToJsonElement(f.readText()).jsonObject
    }

    private fun cases(name: String): List<JsonObject> {
        val list = (file[name] as? JsonArray ?: error("$name is not an array in the vectors file")).map { it.jsonObject }
        assertTrue("$name holds cases", list.isNotEmpty())
        return list
    }

    private fun credit(e: JsonElement?): PersonDetails.Credit? {
        if (e == null || e is JsonNull) return null
        val o = e.jsonObject
        return PersonDetails.Credit(
            o.getValue("available").jsonPrimitive.int,
            o.getValue("expired_unused").jsonPrimitive.int,
            o.getValue("bought").jsonPrimitive.boolean,
        )
    }

    private fun address(e: JsonElement?): PersonDetails.Address? {
        if (e == null || e is JsonNull) return null
        val o = e.jsonObject
        return PersonDetails.Address(o["city_code"].text()?.toInt(), o["street"].text(), o["house_number"].text())
    }

    private val runners: Map<String, (JsonObject) -> Unit> = mapOf(
        "ageOn" to { c ->
            val i = c.getValue("in").jsonObject
            assertEquals(
                c.toString(),
                c.getValue("out").jsonPrimitive.int,
                PersonDetails.ageOn(i.getValue("birth").jsonPrimitive.content, i.getValue("today").jsonPrimitive.content),
            )
        },
        "isBirthDate" to { c ->
            val i = c.getValue("in").jsonObject
            assertEquals(
                c.toString(),
                c.getValue("out").jsonPrimitive.boolean,
                PersonDetails.isBirthDate(i.getValue("s").jsonPrimitive.content, i.getValue("today").jsonPrimitive.content),
            )
        },
        "isEmail" to { c ->
            assertEquals(
                c.toString().take(120),
                c.getValue("out").jsonPrimitive.boolean,
                PersonDetails.isEmail(c.getValue("in").jsonObject.getValue("s").jsonPrimitive.content),
            )
        },
        "isStreet" to { c ->
            assertEquals(
                c.toString().take(120),
                c.getValue("out").jsonPrimitive.boolean,
                PersonDetails.isStreet(c.getValue("in").jsonObject.getValue("s").jsonPrimitive.content),
            )
        },
        "isHouseNumber" to { c ->
            assertEquals(
                c.toString().take(120),
                c.getValue("out").jsonPrimitive.boolean,
                PersonDetails.isHouseNumber(c.getValue("in").jsonObject.getValue("s").jsonPrimitive.content),
            )
        },
        "houseNumberInput" to { c ->
            assertEquals(
                c.toString().take(120),
                c.getValue("out").jsonPrimitive.content,
                PersonDetails.houseNumberInput(c.getValue("in").jsonObject.getValue("s").jsonPrimitive.content),
            )
        },
        "requiredAddressFields" to { c ->
            assertEquals(c.toString(), c.getValue("out").jsonArray.map { it.jsonPrimitive.content }, PersonDetails.requiredAddressFields(address(c.getValue("in").jsonObject.getValue("a"))!!))
        },
        "missingAddressFields" to { c ->
            val i = c.getValue("in").jsonObject
            assertEquals(c.toString(), c.getValue("out").jsonArray.map { it.jsonPrimitive.content }, PersonDetails.missingAddressFields(address(i.getValue("a"))!!, address(i["stored"])))
        },
        "formForGender" to { c ->
            assertEquals(
                c.toString(),
                c.getValue("out").text(),
                PersonDetails.formForGender(c.getValue("in").jsonObject["g"].text()),
            )
        },
        "missingDetails" to { c ->
            val i = c.getValue("in").jsonObject
            val d = i.getValue("d").jsonObject
            val got = PersonDetails.missingDetails(
                i.getValue("kind").jsonPrimitive.content,
                PersonDetails.Details(
                    d["name_he"].text(),
                    d["name_en"].text(),
                    d["gender"].text(),
                    d["birth_date"].text(),
                    d["email"].text(),
                ),
            )
            assertEquals(c.toString(), c.getValue("out").jsonArray.map { it.jsonPrimitive.content }, got)
        },
        "tenure" to { c ->
            val i = c.getValue("in").jsonObject
            val got = tenure(i["started"].text(), i.getValue("today").jsonPrimitive.content)
            val out = c.getValue("out")
            val want = if (out is JsonNull) null else Tenure(out.jsonObject.getValue("years").jsonPrimitive.int, out.jsonObject.getValue("months").jsonPrimitive.int)
            assertEquals(c.toString(), want, got)
        },
        "workoutLine" to { c ->
            val i = c.getValue("in").jsonObject
            val got = PersonDetails.workoutLine(credit(i["credit"]), credit(i["couples"]))
            val want = c.getValue("out").jsonArray.map {
                val o = it.jsonObject
                PersonDetails.WorkoutPart(
                    o.getValue("kind").jsonPrimitive.content,
                    o.getValue("state").jsonPrimitive.content,
                    o.getValue("n").jsonPrimitive.int,
                )
            }
            assertEquals(c.toString(), want, got)
        },
    )

    @Test fun everyArrayInTheFileIsRun() {
        assertEquals("every array in the vectors file has a Kotlin runner", file.keys, runners.keys)
    }

    @Test fun everySharedCaseGivesTheSameAnswer() {
        for ((name, run) in runners) cases(name).forEach(run)
    }

    @Test fun gendersMatchTheContract() {
        assertEquals(listOf("male", "female", "other", "prefer_not_to_say"), PersonDetails.GENDERS)
    }

    @Test fun ageOnIsNotJavaTimePeriodOnLeapDay() {
        // 29 Feb 2004 turns 21 on 1 March 2025, not on 28 February.
        assertEquals(20, PersonDetails.ageOn("2004-02-29", "2025-02-28"))
        assertEquals(21, PersonDetails.ageOn("2004-02-29", "2025-03-01"))
    }

}

class StartDateRulesTest {
    private val today = "2026-11-25"

    @Test fun `the first day is 1980-01-01`() = assertEquals("1980-01-01", PersonDetails.START_DATE_MIN)

    @Test fun `isStartDate at the edges`() {
        for ((s, want) in listOf(
            "1979-12-31" to false, "1980-01-01" to true, "2026-11-25" to true, "2027-11-25" to true, "2027-11-26" to false,
            "2026-02-30" to false, "2025-02-29" to false, "2026-04-31" to false, "not-a-date" to false, "2026-4-1" to false,
            "2024-02-29" to true, "2023-02-29" to false,
        )) assertEquals(s, want, PersonDetails.isStartDate(s, today))
    }

    @Test fun `latestStartDate is the same day a year later and 29 February gives 28 February`() {
        assertEquals("2027-11-25", PersonDetails.latestStartDate("2026-11-25"))
        assertEquals("2029-02-28", PersonDetails.latestStartDate("2028-02-29"))
        assertEquals("2028-12-31", PersonDetails.latestStartDate("2027-12-31"))
    }
}
