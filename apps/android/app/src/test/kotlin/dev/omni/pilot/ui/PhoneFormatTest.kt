package dev.omni.pilot.ui

import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The cases live in `packages/client-core/test/phone-vectors.json`, which the TypeScript test `phone.test.ts` reads
 * too: the two formatters (this one and `phone.ts`) must give the same text for every input, so a new case goes in
 * that file.
 */
class PhoneFormatTest {
    private data class Vector(val input: String, val expected: String, val why: String)

    private fun vectors(): List<Vector> {
        val relative = "packages/client-core/test/phone-vectors.json"
        val start = File("").absoluteFile
        val file = generateSequence(start) { it.parentFile }.map { File(it, relative) }.firstOrNull { it.isFile }
            ?: error("$relative was not found above $start")
        return Json.parseToJsonElement(file.readText()).jsonArray.map {
            val o = it.jsonObject
            Vector(
                o.getValue("input").jsonPrimitive.content,
                o.getValue("expected").jsonPrimitive.content,
                o.getValue("why").jsonPrimitive.content,
            )
        }
    }

    @Test fun everySharedCaseFormatsAsWritten() {
        val vectors = vectors()
        assertTrue("the shared file holds the cases", vectors.size >= 11)
        val wrong = vectors.mapNotNull { v ->
            val actual = formatPhone(v.input)
            if (actual == v.expected) null else "\"${v.input}\" (${v.why}): expected \"${v.expected}\", got \"$actual\""
        }
        assertEquals("every case formats as the shared file says", emptyList<String>(), wrong)
    }
}
