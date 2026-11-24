package dev.omni.pilot.gate

import dev.omni.pilot.api.OmniJson
import java.io.File
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The cases live in `packages/client-core/test/branch-entry-vectors.json`, which the TypeScript test `branchEntry.test.ts`
 * reads too: [branchEntry] and the one in client-core must agree for every input, so a new case goes in that file.
 */
class BranchEntryTest {
    private fun vectorsFile(): File {
        val relative = "packages/client-core/test/branch-entry-vectors.json"
        val start = File("").absoluteFile
        return generateSequence(start) { it.parentFile }.map { File(it, relative) }.firstOrNull { it.isFile }
            ?: error("$relative was not found above $start")
    }

    private fun stateOf(wire: String): BranchOptionState = when (wire) {
        "usable" -> BranchOptionState.Usable
        "signed_out" -> BranchOptionState.SignedOut
        "access_off" -> BranchOptionState.AccessOff
        else -> error("unknown state $wire")
    }

    private fun row(id: String, state: BranchOptionState) = BranchOption(id, null, null, listOf(dev.omni.pilot.api.ActingRole.trainer), state)

    @Test fun everySharedCaseGivesTheSameEntry() {
        val vectors = OmniJson.json.parseToJsonElement(vectorsFile().readText()).jsonArray
        assertTrue("the shared file holds the cases", vectors.size >= 9)
        for (element in vectors) {
            val o = element.jsonObject
            val name = o.getValue("name").jsonPrimitive.content
            val options = o.getValue("options").jsonArray.map {
                val e = it.jsonObject
                row(e.getValue("branchId").jsonPrimitive.content, stateOf(e.getValue("state").jsonPrimitive.content))
            }
            val last = o.getValue("lastBranchId").let { if (it is kotlinx.serialization.json.JsonNull) null else it.jsonPrimitive.content }
            val e = o.getValue("expected").jsonObject
            val expected: BranchEntry = when (val kind = e.getValue("kind").jsonPrimitive.content) {
                "none" -> BranchEntry.None
                "enter" -> BranchEntry.Enter(e.getValue("branchId").jsonPrimitive.content)
                "choose" -> BranchEntry.Choose(e.getValue("preselect").let { if (it is kotlinx.serialization.json.JsonNull) null else it.jsonPrimitive.content })
                else -> error("unknown kind $kind")
            }
            val got = branchEntry(
                options,
                last,
                o.getValue("fallbackBranchId").jsonPrimitive.content,
                o.getValue("fresh").jsonPrimitive.boolean,
            )
            assertEquals(name, expected, got)
        }
    }

    @Test fun showsSwitchRowIsTrueForTwoListedRowsOfAnyStateAndFalseForOne() {
        assertTrue(showsSwitchRow(listOf(row("a", BranchOptionState.Usable), row("b", BranchOptionState.AccessOff))))
        assertFalse(showsSwitchRow(listOf(row("a", BranchOptionState.Usable))))
    }
}
