package dev.omni.pilot.ui

import dev.omni.pilot.api.model.Locality
import dev.omni.pilot.strings.Lang
import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The cases live in `packages/client-core/test/locality-vectors.json`, which the TypeScript test reads too. Every array in
 * the file must have a runner here.
 */
class LocalityMatchTest {
    private fun JsonElement?.text(): String? = if (this == null || this is JsonNull) null else jsonPrimitive.content

    private val file: JsonObject by lazy {
        val relative = "packages/client-core/test/locality-vectors.json"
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

    private fun locality(e: JsonElement): Locality {
        val o = e.jsonObject
        return Locality(o.getValue("code").jsonPrimitive.int, o.getValue("name_he").jsonPrimitive.content, o["name_en"].text())
    }

    private fun list(i: JsonObject) = i.getValue("list").jsonArray.map(::locality)

    private fun lang(i: JsonObject) = Lang.valueOf(i.getValue("lang").jsonPrimitive.content)

    private val runners: Map<String, (JsonObject) -> Unit> = mapOf(
        "localityName" to { c ->
            val i = c.getValue("in").jsonObject
            assertEquals(c.toString(), c.getValue("out").jsonPrimitive.content, LocalityMatch.name(locality(i.getValue("locality")), lang(i)))
        },
        "matchLocalities" to { c ->
            val i = c.getValue("in").jsonObject
            val limit = i["limit"].text()?.toInt()
            val got = if (limit == null) LocalityMatch.match(list(i), i.getValue("query").jsonPrimitive.content, lang(i)) else LocalityMatch.match(list(i), i.getValue("query").jsonPrimitive.content, lang(i), limit)
            assertEquals(c.toString(), c.getValue("out").jsonArray.map { it.jsonPrimitive.int }, got.map { it.code })
        },
        "exactLocality" to { c ->
            val i = c.getValue("in").jsonObject
            assertEquals(c.toString(), c.getValue("out").text()?.toInt(), LocalityMatch.exact(list(i), i.getValue("text").jsonPrimitive.content)?.code)
        },
        "searchKey" to { c ->
            val input = c.getValue("input").jsonPrimitive.content
            assertEquals(c.toString(), c.getValue("expected").jsonPrimitive.content, LocalityMatch.searchKey(input))
        },
    )

    @Test fun everyArrayInTheFileIsRun() {
        assertEquals("every array in the vectors file has a Kotlin runner", file.keys, runners.keys)
    }

    @Test fun everySharedCaseGivesTheSameAnswer() {
        for ((name, run) in runners) cases(name).forEach(run)
    }

    @Test fun twoLocalitiesWithTheSameKeyAreNotAnExactMatch() {
        val a = Locality(1, "אבו", "Abu")
        val b = Locality(2, "אבו", null)
        assertEquals(null, LocalityMatch.exact(listOf(a, b), "אבו"))
    }
}
