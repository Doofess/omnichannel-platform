package dev.omni.pilot.testing

import dev.omni.pilot.api.OmniJson
import dev.omni.pilot.api.model.Appointment
import dev.omni.pilot.api.model.FreeWindow

/** Appointments and free windows as the server sends them, decoded through the real models. */
object AppointmentFixtures {
    fun appointment(
        id: String,
        startsAt: String = "2026-11-02T07:00:00.000Z",
        endsAt: String = "2026-11-02T08:00:00.000Z",
        member: String = "Dana",
        /** The member's saved first name (`first_name`); null leaves the key out, as for a person registered without parts. */
        memberFirst: String? = null,
        partner: String? = null,
        partnerMemberId: String? = null,
        provider: String = "Noa",
        colour: String = "blue",
        status: String = "confirmed",
        history: Boolean = false,
        actions: String = """["move","cancel"]""",
    ): Appointment = OmniJson.json.decodeFromString(
        Appointment.serializer(),
        """{"id":"$id","branch_id":"b1","member":{"id":"m1","display_name":"$member"${memberFirst?.let { ",\"first_name\":\"$it\"" } ?: ""}},"couple_id":null,"partner_member_id":${partnerMemberId?.let { "\"$it\"" } ?: "null"},
        |"partner_display_name":${partner?.let { "\"$it\"" } ?: "null"},"provider":{"staff_id":"s1","display_name":"$provider","kind":"trainer"},
        |"type":{"id":"t1","name_he":"אימון","name_en":"Session","color":"blue"},"colour":{"key":"$colour","source":"default"},
        |"starts_at":"$startsAt","ends_at":"$endsAt","duration_minutes":60,"status":"$status",
        |"version":3,"history":$history,"unfunded_legacy":false,"allowed_actions":$actions}""".trimMargin().replace("\n", ""),
    )

    fun free(startsAt: String, endsAt: String, windowId: String? = "w1", state: String = "published_locked"): FreeWindow =
        OmniJson.json.decodeFromString(
            FreeWindow.serializer(),
            """{"period_id":"p1","state":"$state",${windowId?.let { "\"window_id\":\"$it\"," } ?: ""}"period_version":1,"starts_at":"$startsAt","ends_at":"$endsAt"}""",
        )
}
