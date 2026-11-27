package dev.omni.pilot.appointments.detail

import dev.omni.pilot.testing.Answer

/** Appointment bodies as the server sends them, for the detail and move tests. */
object DetailFixtures {
    const val PATH = "/branches/b1/appointments/a1"
    const val WHATSAPP = "https://wa.me/972501234567?text=hi"

    fun appt(
        version: Int = 3,
        actions: String = """["move","cancel"]""",
        kind: String = "trainer",
        partnerId: String? = null,
        partner: String? = null,
        credit: String? = """{"source":"package","returned":false}""",
        status: String = "confirmed",
        legacy: Boolean = false,
        outsideHours: Boolean? = null,
        cancelReason: String? = null,
        startsAt: String = "2026-11-02T07:00:00.000Z",
        endsAt: String = "2026-11-02T08:00:00.000Z",
        colour: String = """{"key":"blue","source":"default"}""",
        duration: Int = 60,
        providerAccessOff: Boolean? = null,
        partnerCredit: String? = null,
    ): String {
        fun s(v: String?) = v?.let { "\"$it\"" } ?: "null"
        val extras = listOfNotNull(
            credit?.let { """"credit":$it""" },
            partnerCredit?.let { """"partner_credit":$it""" },
            outsideHours?.let { """"outside_branch_hours":$it""" },
            cancelReason?.let { """"cancel_reason":"$it"""" },
            providerAccessOff?.let { """"provider_access_off":$it""" },
        ).joinToString("") { ",$it" }
        return """{"id":"a1","branch_id":"b1","member":{"id":"m1","display_name":"Dana"},"couple_id":${s(partnerId?.let { "c1" })},""" +
            """"partner_member_id":${s(partnerId)},"partner_display_name":${s(partner)},""" +
            """"provider":{"staff_id":"s1","display_name":"Noa","kind":"$kind"},""" +
            """"type":{"id":"t1","name_he":"אימון","name_en":"Session","color":"blue"},"colour":$colour,""" +
            """"starts_at":"$startsAt","ends_at":"$endsAt","duration_minutes":$duration,"status":"$status","version":$version,"history":false,""" +
            """"unfunded_legacy":$legacy,"allowed_actions":$actions$extras}"""
    }

    fun contact(destination: String = "trainer") = Answer.ok("""{"destination":"$destination","whatsapp_url":"$WHATSAPP"}""")

    fun reminder() = Answer.ok("""{"whatsapp_url":"$WHATSAPP","prepared_text":"hi","delivery_status":"not_sent"}""")
}
