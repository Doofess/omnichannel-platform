package dev.omni.pilot.ui

import dev.omni.pilot.testing.sharedVectors
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The cases live in `packages/client-core/test/phone-vectors.json`, `phone-typing-vectors.json` and `phone-edit-vectors.json`,
 * which the TypeScript test `phone.test.ts` reads too: the two implementations (this one and `phone.ts`) must give the same
 * text for every input, so a new case goes in those files.
 */
class PhoneFormatTest {
    private data class Vector(val input: String, val expected: String, val why: String)

    private fun vectors(): List<Vector> = sharedVectors("phone-vectors.json").map {
        Vector(
            it.getValue("input").jsonPrimitive.content,
            it.getValue("expected").jsonPrimitive.content,
            it.getValue("why").jsonPrimitive.content,
        )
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

    @Test fun everySharedTypingCaseKeepsAndShowsAsWritten() {
        val cases = sharedVectors("phone-typing-vectors.json")
        assertTrue("the shared file holds the cases", cases.size >= 30)
        val wrong = cases.flatMap { o ->
            val input = o.getValue("input").jsonPrimitive.content
            val chars = o.getValue("chars").jsonPrimitive.content
            val shown = o.getValue("shown").jsonPrimitive.content
            val why = o.getValue("why").jsonPrimitive.content
            listOfNotNull(
                phoneChars(input).takeIf { it != chars }?.let { "phoneChars(\"$input\") (${why}): expected \"$chars\", got \"$it\"" },
                formatPhoneTyping(chars).takeIf { it != shown }?.let { "formatPhoneTyping(\"$chars\") (${why}): expected \"$shown\", got \"$it\"" },
            )
        }
        assertEquals("every case keeps and shows as the shared file says", emptyList<String>(), wrong)
    }

    @Test fun everySharedEditCaseSeedsAsWritten() {
        val cases = sharedVectors("phone-edit-vectors.json")
        assertTrue("the shared file holds the cases", cases.size >= 5)
        val wrong = cases.mapNotNull { o ->
            val input = o.getValue("input").jsonPrimitive.content
            val expected = o.getValue("expected").jsonPrimitive.content
            val actual = phoneForEditing(input)
            if (actual == expected) null else "\"$input\" (${o.getValue("why").jsonPrimitive.content}): expected \"$expected\", got \"$actual\""
        }
        assertEquals("every case seeds as the shared file says", emptyList<String>(), wrong)
    }

    @Test fun theExampleIsTheNationalForm() {
        assertEquals("050-123-4567", PHONE_EXAMPLE)
    }
}
