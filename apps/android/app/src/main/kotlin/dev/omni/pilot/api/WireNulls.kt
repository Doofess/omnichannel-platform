package dev.omni.pilot.api

import kotlinx.serialization.KSerializer
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject

/**
 * Encodes [value] with [OmniJson], which drops nulls, then writes an explicit JSON null for every name in [nulls] that
 * the encoding left out (a field the server needs as `null` to clear it, or a required nullable field). A name that
 * already has a value keeps it. A name that is not a property of the serializer throws [IllegalArgumentException], so a
 * renamed field cannot silently stop reaching the server.
 */
fun <T> withNulls(value: T, serializer: KSerializer<T>, nulls: Set<String>): JsonObject {
    val descriptor = serializer.descriptor
    val known = (0 until descriptor.elementsCount).map { descriptor.getElementName(it) }.toSet()
    val unknown = nulls - known
    require(unknown.isEmpty()) { "not a property of ${descriptor.serialName}: ${unknown.joinToString()}" }
    val encoded = OmniJson.json.encodeToJsonElement(serializer, value) as JsonObject
    if (nulls.all { encoded.containsKey(it) }) return encoded
    return JsonObject(encoded + nulls.filter { !encoded.containsKey(it) }.associateWith { JsonNull })
}
