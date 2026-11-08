package dev.omni.pilot.desk

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.OmniJson
import dev.omni.pilot.api.model.DeskRequestItem
import dev.omni.pilot.api.model.Me
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi

/** Desk requests as the server sends them (synthetic data), for the desk tests. */
object DeskFixtures {
    const val BASE = "/branches/b1/desk-verifications"

    val me: Me = MemberFixtures.meAllowing(ActingRole.receptionist, "members.desk_verify")

    fun acting(fake: FakeApi, role: ActingRole = ActingRole.receptionist) = ActingContext(fake.api, "b1", role, me)

    /**
     * One list item as the server sends it: always a sign-in request with its client, and no reference (the approver types
     * the one on the person's screen). [member] and [staff] are (id, name) pairs.
     */
    fun json(
        id: String = "d1",
        kind: String = "sign_in",
        client: String = "android",
        member: Pair<String, String>? = "m1" to "Dana",
        staff: Pair<String, String>? = null,
        phone: String = "+972509700001",
        version: Int = 1,
    ): String {
        fun who(p: Pair<String, String>?) = p?.let { """{"id":"${it.first}","display_name":"${it.second}"}""" } ?: "null"
        return buildString {
            append("""{"id":"$id","phone_e164":"$phone","requested_at":"2026-11-03T08:00:00.000Z",""")
            append(""""member":${who(member)},"staff":${who(staff)},"version":$version""")
            append(""","kind":"$kind","client":"$client"}""")
        }
    }

    fun item(
        id: String = "d1",
        kind: String = "sign_in",
        client: String = "android",
        member: Pair<String, String>? = "m1" to "Dana",
        staff: Pair<String, String>? = null,
    ): DeskRequestItem =
        OmniJson.json.decodeFromString(DeskRequestItem.serializer(), json(id, kind, client, member, staff))

    fun list(vararg items: String) = Answer.ok("""{"items":[${items.joinToString(",")}]}""")
}
