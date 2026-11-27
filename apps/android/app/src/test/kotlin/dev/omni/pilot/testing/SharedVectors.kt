package dev.omni.pilot.testing

import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject

/**
 * The cases of a vector file in `packages/client-core/test/`, found by walking up from the working directory. The TypeScript
 * tests read the same files, so the two implementations must agree on every case. JSON `\uXXXX` escapes come out as the real characters.
 */
fun sharedVectors(name: String): List<JsonObject> {
    val relative = "packages/client-core/test/$name"
    val start = File("").absoluteFile
    val file = generateSequence(start) { it.parentFile }.map { File(it, relative) }.firstOrNull { it.isFile }
        ?: error("$relative was not found above $start")
    return Json.parseToJsonElement(file.readText()).jsonArray.map { it.jsonObject }
}
