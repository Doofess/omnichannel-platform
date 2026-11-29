package dev.omni.pilot.ui

import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.Lang
import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The cases live in `packages/api-contract/test/name-part-vectors.json`, which the TypeScript test `name-parts.test.ts`
 * reads too: the two checkers (this one and `name-parts.ts`) must give the same answer for every input, so a new case goes in
 * that file.
 */
class PersonNamesTest {
    private fun JsonElement?.text(): String? = if (this == null || this is JsonNull) null else jsonPrimitive.content

    private val vectors: JsonObject by lazy {
        val relative = "packages/api-contract/test/name-part-vectors.json"
        val start = File("").absoluteFile
        val file = generateSequence(start) { it.parentFile }.map { File(it, relative) }.firstOrNull { it.isFile }
            ?: error("$relative was not found above $start")
        Json.parseToJsonElement(file.readText()).jsonObject
    }

    private fun section(name: String) = vectors.getValue(name).jsonArray.map { it.jsonObject }

    private fun partsOf(o: JsonObject?): NameParts? = o?.let { NameParts(it["first"].text(), it["last"].text()) }

    private fun languageOf(o: JsonObject) = LanguageCheck(
        o["first"].text(), o["last"].text(), o["firstProblem"].text()?.let(::problemOf), o["lastProblem"].text()?.let(::problemOf),
    )

    private fun problemOf(wire: String) = when (wire) {
        "missing" -> PartProblem.Missing
        "letters" -> PartProblem.Letters
        "too_long" -> PartProblem.TooLong
        else -> error("unknown problem $wire")
    }

    @Test fun `has the shared cases`() {
        assertTrue(section("split").size >= 10)
        assertTrue(section("join").size >= 9)
        assertTrue(section("language").size >= 30)
        assertTrue(section("person").size >= 12)
    }

    @Test fun `split vectors`() {
        val wrong = section("split").mapNotNull { v ->
            val actual = splitFullName(v.getValue("in").jsonPrimitive.content)
            val expected = NameParts(v["first"].text(), v["last"].text())
            if (actual == expected) null else "${v["in"]}: expected $expected, got $actual"
        }
        assertEquals(emptyList<String>(), wrong)
    }

    @Test fun `join vectors`() {
        val wrong = section("join").mapNotNull { v ->
            val actual = joinName(v["first"].text(), v["last"].text())
            val expected = v["out"].text()
            if (actual == expected) null else "${v["first"]} + ${v["last"]}: expected $expected, got $actual"
        }
        assertEquals(emptyList<String>(), wrong)
    }

    @Test fun `language vectors`() {
        val wrong = section("language").mapNotNull { v ->
            val lang = if (v.getValue("lang").jsonPrimitive.content == "he") Lang.he else Lang.en
            val actual = checkLanguage(lang, v.getValue("first").jsonPrimitive.content, v.getValue("last").jsonPrimitive.content, partsOf(v["stored"] as? JsonObject))
            val expected = languageOf(v.getValue("expected").jsonObject)
            if (actual == expected) null else "${v["why"]}: expected $expected, got $actual"
        }
        assertEquals(emptyList<String>(), wrong)
    }

    @Test fun `person vectors`() {
        val wrong = section("person").mapNotNull { v ->
            fun draft(): NamePartsDraft {
                val he = v.getValue("he").jsonObject
                val en = v.getValue("en").jsonObject
                return NamePartsDraft(
                    he.getValue("first").jsonPrimitive.content, he.getValue("last").jsonPrimitive.content,
                    en.getValue("first").jsonPrimitive.content, en.getValue("last").jsonPrimitive.content,
                )
            }
            val stored = v["stored"] as? JsonObject
            val need = when (val n = v.getValue("need").jsonPrimitive.content) {
                "none" -> NamesNeed.None
                "one" -> NamesNeed.One
                "both" -> NamesNeed.Both
                else -> error("unknown need $n")
            }
            val actual = checkNameParts(draft(), partsOf(stored?.get("he") as? JsonObject), partsOf(stored?.get("en") as? JsonObject), need)
            val expected = v.getValue("expected").jsonObject
            val problems = buildList {
                if (actual.missing != expected.getValue("noLanguage").jsonPrimitive.boolean) add("noLanguage ${actual.missing}")
                if (actual.ok != expected.getValue("ok").jsonPrimitive.boolean) add("ok ${actual.ok}")
                (expected["he"] as? JsonObject)?.let { if (actual.he != languageOf(it)) add("he ${actual.he}") }
                (expected["en"] as? JsonObject)?.let { if (actual.en != languageOf(it)) add("en ${actual.en}") }
            }
            if (problems.isEmpty()) null else "${v["why"]}: $problems"
        }
        assertEquals(emptyList<String>(), wrong)
    }

    @Test fun `each part has its own error key`() {
        val c = checkNameParts(NamePartsDraft(firstHe = "Dana", lastHe = "", firstEn = "דנה", lastEn = "Levi"))
        assertEquals(K.NAMES_HE_LETTERS, c.errorKey(NamePart.FirstHe))
        assertEquals(K.NAMES_LAST_MISSING, c.errorKey(NamePart.LastHe))
        assertEquals(K.NAMES_EN_LETTERS, c.errorKey(NamePart.FirstEn))
        assertNull(c.errorKey(NamePart.LastEn))
        val first = checkNameParts(NamePartsDraft(lastEn = "Levi"))
        assertEquals(K.NAMES_FIRST_MISSING, first.errorKey(NamePart.FirstEn))
    }

    @Test fun `the draft reads and writes a part`() {
        val d = NamePartsDraft().with(NamePart.LastEn, "Levi").with(NamePart.FirstHe, "דנה")
        assertEquals("Levi", d[NamePart.LastEn])
        assertEquals("דנה", d[NamePart.FirstHe])
        assertEquals("", d[NamePart.LastHe])
    }

    @Test fun `shownName follows the viewer language with a fallback`() {
        assertEquals("דנה לוי", shownName("דנה לוי", "Dana Levi", Lang.he))
        assertEquals("Dana Levi", shownName("דנה לוי", "Dana Levi", Lang.en))
        assertEquals("דנה לוי", shownName("דנה לוי", null, Lang.en))
        assertEquals("Dana Levi", shownName(null, "Dana Levi", Lang.he))
        assertEquals("", shownName("", null, Lang.he))
    }
}
