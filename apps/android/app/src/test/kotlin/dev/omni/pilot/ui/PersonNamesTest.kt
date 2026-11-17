package dev.omni.pilot.ui

import dev.omni.pilot.strings.Lang
import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The cases live in `packages/client-core/test/name-vectors.json`, which the TypeScript test `names.test.ts` reads
 * too: the two checkers (this one and `names.ts`) must give the same answer for every input, so a new case goes in
 * that file.
 */
class PersonNamesTest {
    private data class Vector(
        val he: String,
        val en: String,
        val storedHe: String?,
        val storedEn: String?,
        val expected: NameCheck,
        val why: String,
    )

    private fun JsonElement?.text(): String? = if (this == null || this is JsonNull) null else jsonPrimitive.content

    private fun vectors(): List<Vector> {
        val relative = "packages/client-core/test/name-vectors.json"
        val start = File("").absoluteFile
        val file = generateSequence(start) { it.parentFile }.map { File(it, relative) }.firstOrNull { it.isFile }
            ?: error("$relative was not found above $start")
        return Json.parseToJsonElement(file.readText()).jsonArray.map {
            val o = it.jsonObject
            val e = o.getValue("expected").jsonObject
            Vector(
                o.getValue("he").jsonPrimitive.content,
                o.getValue("en").jsonPrimitive.content,
                o["storedHe"].text(),
                o["storedEn"].text(),
                NameCheck(
                    e["name_he"].text(),
                    e["name_en"].text(),
                    e["heError"].text(),
                    e["enError"].text(),
                    e.getValue("missing").jsonPrimitive.boolean,
                ),
                o.getValue("why").jsonPrimitive.content,
            )
        }
    }

    @Test fun everySharedCaseChecksAsWritten() {
        val vectors = vectors()
        assertTrue("the shared file holds the cases", vectors.size >= 16)
        val wrong = vectors.mapNotNull { v ->
            val actual = checkNames(v.he, v.en, v.storedHe, v.storedEn)
            if (actual == v.expected) null else "${v.why}: expected ${v.expected}, got $actual"
        }
        assertEquals("every case checks as the shared file says", emptyList<String>(), wrong)
    }

    @Test fun okMeansAtLeastOneNameAndNoLetterError() {
        assertTrue(checkNames("דנה לוי", "").ok)
        assertTrue(!checkNames("", "").ok)
        assertTrue(!checkNames("Dana", "").ok)
    }

    @Test fun shownNameFollowsTheViewerLanguageWithAFallback() {
        assertEquals("דנה לוי", shownName("דנה לוי", "Dana Levi", Lang.he))
        assertEquals("Dana Levi", shownName("דנה לוי", "Dana Levi", Lang.en))
        assertEquals("דנה לוי", shownName("דנה לוי", null, Lang.en))
        assertEquals("Dana Levi", shownName(null, "Dana Levi", Lang.he))
        assertEquals("", shownName("", null, Lang.he))
    }
}
