package dev.omni.pilot.gate

import dev.omni.pilot.api.OmniJson
import dev.omni.pilot.api.model.Me
import java.io.File
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.boolean
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The cases live in `packages/client-core/test/branch-option-vectors.json`, which the TypeScript test
 * `branchOptions.test.ts` reads too: the two helpers (this one and `branchOptions` of client-core) must give the same
 * answer for every input, so a new case goes in that file.
 */
class BranchOptionsTest {
    private fun vectorsFile(): File {
        val relative = "packages/client-core/test/branch-option-vectors.json"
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

    @Test fun everySharedCaseGivesTheSameOptions() {
        val vectors = OmniJson.json.parseToJsonElement(vectorsFile().readText()).jsonArray
        assertTrue("the shared file holds the cases", vectors.size >= 10)
        for (element in vectors) {
            val o = element.jsonObject
            val name = o.getValue("name").jsonPrimitive.content
            val me = OmniJson.json.decodeFromJsonElement(Me.serializer(), o.getValue("me"))
            val expected = o.getValue("expected").jsonArray.map {
                val e = it.jsonObject
                Triple(
                    e.getValue("branchId").jsonPrimitive.content,
                    e.getValue("roles").jsonArray.map { r -> r.jsonPrimitive.content },
                    stateOf(e.getValue("state").jsonPrimitive.content),
                )
            }
            val got = branchOptions(me, o.getValue("staffOnly").jsonPrimitive.boolean)
                .map { Triple(it.branchId, it.roles.map { r -> r.wire }, it.state) }
            assertEquals(name, expected, got)
        }
    }
}
