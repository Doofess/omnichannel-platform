package dev.omni.pilot.appointments.staff

import dev.omni.pilot.api.model.AppointmentType
import dev.omni.pilot.api.model.AppointmentTypeKind
import dev.omni.pilot.api.model.Provider
import dev.omni.pilot.api.model.ProviderProviderProfile
import dev.omni.pilot.api.model.ProviderProviderProfileKind

/** Providers, types and server bodies for the staff calendar tests. */
object StaffFixtures {
    fun profile(kind: String, enabled: Boolean = true, branch: String = "b1") =
        ProviderProviderProfile("p-$kind-$branch", branch, ProviderProviderProfileKind(kind), enabled)

    fun provider(id: String, vararg profiles: ProviderProviderProfile, name: String = id) =
        Provider(id = id, display_name = name, provider_profiles = profiles.toList())

    fun trainer(id: String, name: String = id) = provider(id, profile("trainer"), name = name)
    fun consultant(id: String, name: String = id) = provider(id, profile("consultant"), name = name)

    fun type(id: String, kind: String, enabled: Boolean = true, nameHe: String = id) =
        AppointmentType(id, "b1", AppointmentTypeKind(kind), nameHe, null, "blue", 60, enabled, 1)

    fun providerJson(id: String, kind: String, name: String = id) =
        """{"id":"$id","display_name":"$name","provider_profiles":[{"id":"p-$id","branch_id":"b1","kind":"$kind","enabled":true}]}"""

    fun typeJson(id: String, kind: String) =
        """{"id":"$id","branch_id":"b1","kind":"$kind","name_he":"$id","name_en":null,"color":"blue","default_duration_minutes":60,"enabled":true,"version":1}"""

    fun freeJson(startsAt: String, endsAt: String) =
        """{"period_id":"p1","state":"published_locked","window_id":"w1","period_version":1,"starts_at":"$startsAt","ends_at":"$endsAt"}"""

    fun availabilityJson(free: List<String>, starts: List<String>) =
        """{"provider_staff_id":"s1","appointment_type_id":"t1","duration_minutes":60,"timezone":"Asia/Jerusalem",
        |"from":"2026-10-31T22:00:00Z","to":"2026-11-14T22:00:00Z","free_windows":[${free.joinToString(",")}],
        |"offered_starts":[${starts.joinToString(",")}],"eligibility":{"bookable":true,"reason_codes":[]}}""".trimMargin().replace("\n", "")

    val cardOk = """{"card":{"staff_id":"s1","display_name":"Noa","roles":["trainer"],"bio":null,"photo":null,"background":null,""" +
        """"certificates":[],"social_links":[],"phone":null,"version":0}}"""
}
