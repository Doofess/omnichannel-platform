package dev.omni.pilot.appointments.staff

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.Me
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.member.MemberFixtures.page
import dev.omni.pilot.testing.Answer

/** Server bodies and `/me` values for the receptionist-tour tests (synthetic data only). */
object ToursFixtures {
    const val BASE = "/branches/b1/tours"
    const val GIVERS = "/branches/b1/tour-givers"
    val ALL_ACTIONS = listOf("move", "cancel", "edit_guest", "mark", "prepared_whatsapp")

    /** [role] holding [permissions] and the staff id [staffId] at b1. */
    fun me(role: ActingRole, staffId: String, vararg permissions: String): Me =
        MemberFixtures.meAllowing(role, *permissions).let { m -> m.copy(branches = m.branches.map { it.copy(staff_id = staffId) }) }

    fun receptionist(staffId: String = "g1"): Me =
        me(ActingRole.receptionist, staffId, "appointments.manage_consultant_meetings", "tours.read", "tours.manage_own")

    fun manager(staffId: String = "m9"): Me =
        me(ActingRole.manager, staffId, "appointments.manage_workouts", "appointments.manage_consultant_meetings", "tours.read", "tours.manage")

    fun fitnessManager(staffId: String = "f9"): Me =
        me(ActingRole.fitness_manager, staffId, "appointments.manage_workouts", "tours.read")

    fun trainer(staffId: String = "s1"): Me = me(ActingRole.trainer, staffId, "appointments.manage_workouts")

    fun tour(
        id: String = "t1",
        giver: String = "g1",
        giverName: String = "Dana R",
        startsAt: String = "2026-11-02T08:00:00Z",
        endsAt: String = "2026-11-02T08:10:00Z",
        guest: Pair<String, String>? = "Guy" to "+972501112222",
        status: String = "confirmed",
        attended: Boolean? = null,
        joined: Boolean = false,
        joinedSource: String? = null,
        cancelReason: String? = null,
        cancelNote: String? = null,
        version: Int = 1,
        actions: List<String> = if (guest == null) listOf("move", "cancel", "mark") else ALL_ACTIONS,
        outside: Boolean? = null,
        providerAccessOff: Boolean? = null,
    ): String {
        fun str(s: String?) = s?.let { "\"$it\"" } ?: "null"
        val g = guest?.let { """{"name":"${it.first}","phone_e164":"${it.second}"}""" } ?: "null"
        val o = outside?.let { ""","outside_branch_hours":$it""" }.orEmpty() +
            providerAccessOff?.let { ""","provider_access_off":$it""" }.orEmpty()
        return """{"id":"$id","branch_id":"b1","giver_staff_id":"$giver","giver_name":"$giverName","starts_at":"$startsAt","ends_at":"$endsAt",
            |"status":"$status","guest":$g,"guest_erased":${guest == null},"attended":${attended ?: "null"},"joined":$joined,
            |"joined_source":${str(joinedSource)},"cancel_reason":${str(cancelReason)},"cancel_note":${str(cancelNote)}$o,
            |"created_by_name":"Rina","version":$version,"allowed_actions":[${actions.joinToString(",") { "\"$it\"" }}],"colour":{"key":"violet"}}"""
            .trimMargin().replace("\n", "")
    }

    fun giver(id: String, name: String = id, free: Boolean? = null) =
        """{"staff_id":"$id","display_name":"$name"${free?.let { ""","free":$it""" }.orEmpty()}}"""

    fun tourList(vararg rows: String): Answer.Reply = page(rows.toList())

    fun prepared(url: String = "https://wa.me/972501112222?text=hi") =
        Answer.ok("""{"whatsapp_url":"$url","prepared_text":"hi","delivery_status":"not_tracked"}""")
}
