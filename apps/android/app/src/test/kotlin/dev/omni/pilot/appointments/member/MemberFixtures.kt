package dev.omni.pilot.appointments.member

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.MeFixtures
import dev.omni.pilot.api.OmniJson
import dev.omni.pilot.api.model.Me
import dev.omni.pilot.api.model.MeBranchRolePermission
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import java.net.URLDecoder
import java.time.LocalDate
import kotlinx.coroutines.delay

/** Server bodies for the member appointment tests. */
object MemberFixtures {
    val me: Me = OmniJson.json.decodeFromString(Me.serializer(), MeFixtures.withAdmission("admitted"))

    /** [me] where [role] holds [permissions] at every branch (the `/me` role_permissions list). */
    fun meAllowing(role: ActingRole, vararg permissions: String): Me =
        me.copy(branches = me.branches.map { it.copy(role_permissions = listOf(MeBranchRolePermission(role.wire, permissions.toList()))) })

    /** [me] with [role]'s full ROLE_PERMISSIONS entry (a member holds none). */
    fun meFor(role: ActingRole): Me =
        if (role == ActingRole.member) me else meAllowing(role, *dev.omni.pilot.staff.rolePermissions(role).toTypedArray())

    /** [me] where [role] holds the appointment permissions of ROLE_PERMISSIONS (manage_workouts, manage_consultant_meetings). */
    fun meStaff(role: ActingRole): Me {
        val family = setOf(ActingRole.manager, ActingRole.vice_manager, ActingRole.fitness_manager, ActingRole.area_manager, ActingRole.chain_admin)
        val perms = buildList {
            if (role in family) add("appointments.manage_workouts")
            if (role in family || role == ActingRole.receptionist) add("appointments.manage_consultant_meetings")
        }
        return meAllowing(role, *perms.toTypedArray())
    }

    fun acting(fake: FakeApi) = ActingContext(fake.api, "b1", ActingRole.member, me)

    /** A Sunday; the week of 2026-11-01 is Jerusalem winter time (UTC+2). */
    val today: LocalDate = LocalDate.of(2026, 11, 1)

    fun member(
        trainer: Boolean = true,
        bookable: Boolean = true,
        credit: Int = 5,
        id: String = "m1",
        name: String = "Dana",
        partner: String? = null,
        couplesCredit: Int? = null,
        partnerCouples: Int? = null,
        expiredUnused: Int = 0,
    ): String =
        """{"id":"$id","branch_id":"b1","display_name":"$name","form_of_address":null,"phone_e164":"+972501234567","active":true,
        |"membership_expires_on":null,"membership_current":true,"bookable":$bookable,"admission_state":"admitted",
        |"assigned_trainer":${if (trainer) """{"staff_id":"s1","display_name":"Noa"}""" else "null"},
        |"credit":{"available":$credit,"expired_unused":$expiredUnused,"override_consumptions":0,"bought":${credit > 0 || expiredUnused > 0}},
        |"couples_credit":${couplesCredit?.let { """{"available":$it,"expired_unused":0,"override_consumptions":0,"bought":true}""" } ?: "null"},"counselling_credit":null,
        |"assigned_consultant":null,"couple_id":${if (partner != null) "\"cp1\"" else "null"},
        |"partner":${if (partner != null) """{"member_id":"p1","display_name":"$partner"${partnerCouples?.let { ""","couples_available":$it""" } ?: ""}}""" else "null"},"version":1}""".trimMargin().replace("\n", "")

    fun branch(whatsappUrl: String?): String =
        """{"branch":{"branch_id":"b1","name_he":"x","name_en":"y","address_he":"a","address_en":"b","location":null,"map_links":null,
        |"phones":{"reception":null,"customer_service":null,"whatsapp":null},"whatsapp_url":${whatsappUrl?.let { "\"$it\"" } ?: "null"},
        |"background":null,"gallery":[],"hours":{"timezone":"Asia/Jerusalem","days":[]},"version":1}}""".trimMargin().replace("\n", "")

    fun type(id: String = "t1", kind: String = "trainer_session") =
        """{"id":"$id","branch_id":"b1","kind":"$kind","name_he":"אימון","name_en":"Session","color":"blue","default_duration_minutes":60,"enabled":true,"version":1}"""

    fun provider(id: String = "s1", name: String = "Noa", takingBookings: Boolean? = null) =
        """{"id":"$id","display_name":"$name",${if (takingBookings == null) "" else "\"taking_bookings\":$takingBookings,"}"provider_profiles":[{"id":"p1","branch_id":"b1","kind":"trainer","enabled":true}]}"""

    fun start(startsAt: String, state: String = "published_locked") =
        """{"starts_at":"$startsAt","state":"$state","period_id":"p1","window_id":"w1"}"""

    fun availability(starts: List<String>, bookable: Boolean = true, reasons: List<String> = emptyList()): String =
        """{"provider_staff_id":"s1","appointment_type_id":"t1","duration_minutes":60,"timezone":"Asia/Jerusalem",
        |"from":"2026-10-31T22:00:00Z","to":"2026-11-14T22:00:00Z","free_windows":[],"offered_starts":[${starts.joinToString(",")}],
        |"eligibility":{"bookable":$bookable,"reason_codes":[${reasons.joinToString(",") { "\"$it\"" }}]}}""".trimMargin().replace("\n", "")

    fun appointment(id: String, startsAt: String = "2026-11-02T07:00:00.000Z", endsAt: String = "2026-11-02T08:00:00.000Z") =
        """{"id":"$id","branch_id":"b1","member":{"id":"m1","display_name":"Dana"},"couple_id":null,"partner_member_id":null,
        |"partner_display_name":null,"provider":{"staff_id":"s1","display_name":"Noa","kind":"trainer"},
        |"type":{"id":"t1","name_he":"אימון","name_en":"Session","color":"blue"},"colour":{"key":"blue","source":"default"},
        |"starts_at":"$startsAt","ends_at":"$endsAt","duration_minutes":60,"status":"confirmed","version":1,"history":false,
        |"unfunded_legacy":false,"allowed_actions":["contact"]}""".trimMargin().replace("\n", "")

    fun page(rows: List<String>, next: String? = null) = Answer.Reply(
        200,
        """{"data":[${rows.joinToString(",")}],"page":{"next_cursor":${next?.let { "\"$it\"" }},"has_more":${next != null},""" +
            """"as_of":"2026-11-01T08:00:00Z"},"request_id":"r"}""",
    )

    /** The query string of a recorded request as decoded `name=value` pairs. */
    fun query(raw: String): Map<String, String> =
        raw.split('&').filter { it.isNotEmpty() }.associate { part ->
            val kv = part.split('=', limit = 2)
            URLDecoder.decode(kv[0], "UTF-8") to URLDecoder.decode(kv.getOrElse(1) { "" }, "UTF-8")
        }
}

/** Waits (real time: the fake answers on other threads) until [condition] holds. */
suspend fun awaitUntil(timeoutMs: Long = 5_000, condition: () -> Boolean) {
    val end = System.currentTimeMillis() + timeoutMs
    while (!condition()) {
        check(System.currentTimeMillis() < end) { "timed out" }
        delay(10)
    }
}
