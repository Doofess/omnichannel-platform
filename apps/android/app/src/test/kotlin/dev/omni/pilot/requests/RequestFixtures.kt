package dev.omni.pilot.requests

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.OmniJson
import dev.omni.pilot.api.model.Me
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.api.model.CreditRequest
import dev.omni.pilot.testing.Answer

/** Credit requests as the server sends them (synthetic data), for the request tests. */
object RequestFixtures {
    /** [Me] where [role] holds [permissions] and the account's staff id at every branch is [staffId]. */
    fun me(role: ActingRole, staffId: String?, vararg permissions: String): Me =
        MemberFixtures.meAllowing(role, *permissions).let { m -> m.copy(branches = m.branches.map { it.copy(staff_id = staffId) }) }

    const val BASE = "/branches/b1/credit-requests"

    fun json(
        id: String = "r1",
        kind: String = "free_workout",
        state: String = "open",
        by: String = "other",
        byName: String = "Noa",
        role: String = "trainer",
        member: String = "Dana",
        partner: String? = null,
        reason: String = "x",
        createdAt: String = "2026-11-01T08:00:00Z",
        decidedAt: String? = null,
        decidedBy: String? = null,
        note: String? = null,
        version: Int = 1,
        appointmentAt: String? = null,
    ): String {
        fun s(v: String?) = v?.let { "\"$it\"" } ?: "null"
        return """{"id":"$id","kind":"$kind","state":"$state","member":{"member_id":"m1","display_name":"$member"},""" +
            """"partner":${partner?.let { """{"member_id":"m2","display_name":"$it"}""" } ?: "null"},"workout_kind":"personal",""" +
            """"appointment":${appointmentAt?.let { """{"id":"a1","starts_at":"$it","kind":"trainer"}""" } ?: "null"},"reason":"$reason",""" +
            """"requested_by":{"staff_id":"$by","display_name":"$byName"},"requested_role":"$role",""" +
            """"decided_by":${decidedBy?.let { """{"staff_id":"d1","display_name":"$it"}""" } ?: "null"},"decision_note":${s(note)},""" +
            """"created_at":"$createdAt","decided_at":${s(decidedAt)},"sale_id":null,"version":$version}"""
    }

    fun row(
        id: String = "r1",
        kind: String = "free_workout",
        state: String = "open",
        by: String = "other",
        role: String = "trainer",
        createdAt: String = "2026-11-01T08:00:00Z",
        decidedAt: String? = null,
        version: Int = 1,
        partner: String? = null,
    ): CreditRequest =
        OmniJson.json.decodeFromString(
            CreditRequest.serializer(),
            json(id = id, kind = kind, state = state, by = by, role = role, createdAt = createdAt, decidedAt = decidedAt, version = version, partner = partner),
        )

    fun list(vararg rows: String): Answer = Answer.ok("""{"requests":[${rows.joinToString(",")}]}""")
}
