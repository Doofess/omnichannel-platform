package dev.omni.pilot.members

import dev.omni.pilot.api.OmniJson
import dev.omni.pilot.api.model.StandingSeries
import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.appointments.staff.StaffFixtures
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.Answer as FakeAnswer

/** Standing-series bodies and the routes that serve them. The trainer `s1` has the trainer profile `p-s1`. */
object StandingFixtures {
    const val PROVIDERS = "/branches/b1/providers"
    const val TYPES = "/branches/b1/appointment-types"
    const val CARD = "/branches/b1/me/card"
    const val SERIES = "/branches/b1/providers/p-s1/standing-series"

    fun slot(id: String = "sl1", weekday: Int = 0, time: String = "19:00", minutes: Int = 60) =
        """{"id":"$id","weekday":$weekday,"local_time":"$time","duration_minutes":$minutes}"""

    fun occurrence(date: String, time: String = "19:00", outcome: String, reason: String? = null, appointment: String? = null) =
        """{"local_date":"$date","local_time":"$time","outcome":"$outcome","reason":${reason?.let { "\"$it\"" } ?: "null"},""" +
            """"appointment_id":${appointment?.let { "\"$it\"" } ?: "null"},"appointment_status":null}"""

    fun seriesJson(
        id: String = "sr1",
        version: Int = 3,
        member: String = "m1",
        partner: String? = null,
        state: String = "active",
        slots: List<String> = listOf(slot()),
        occurrences: List<String> = emptyList(),
        typeId: String = "t1",
    ): String =
        """{"id":"$id","version":$version,"member_id":"$member","member_name":"Dana","partner_member_id":${partner?.let { "\"$it\"" } ?: "null"},""" +
            """"partner_name":null,"appointment_type_id":"$typeId","books_from":"2026-11-01","state":"$state","stop_reason":null,""" +
            """"slots":[${slots.joinToString(",")}],"occurrences":[${occurrences.joinToString(",")}]}"""

    fun series(json: String = seriesJson()): StandingSeries = OmniJson.json.decodeFromString(StandingSeries.serializer(), json)

    fun list(vararg series: String) = FakeAnswer.ok("""{"series":[${series.joinToString(",")}]}""")

    fun written(series: String = seriesJson(), occurrences: List<String> = emptyList(), cancelled: List<String>? = null) =
        FakeAnswer.ok(
            """{"series":$series,"occurrences":[${occurrences.joinToString(",")}]""" +
                (cancelled?.let { ""","cancelled":[${it.joinToString(",") { id -> "\"$id\"" }}]""" } ?: "") + "}",
        )

    fun typeJson(id: String, kind: String = "trainer_session", minutes: Int = 60, enabled: Boolean = true) =
        """{"id":"$id","branch_id":"b1","kind":"$kind","name_he":"סוג $id","name_en":"Type $id","color":"blue","default_duration_minutes":$minutes,"enabled":$enabled,"version":1}"""

    /** The routes a standing screen reads: the trainer, the offered types and the trainer's own card (staff id `s1`). */
    fun program(fake: FakeApi, vararg series: String, types: List<String> = listOf(typeJson("t1"), typeJson("t2", "couples_session", 90))) {
        fake.on("GET", PROVIDERS, page(listOf(StaffFixtures.providerJson("s1", "trainer"))))
        fake.on("GET", TYPES, page(types))
        fake.on("GET", CARD, FakeAnswer.ok(StaffFixtures.cardOk))
        fake.on("GET", SERIES, list(*series))
    }
}
