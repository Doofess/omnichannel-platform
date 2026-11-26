package dev.omni.pilot.staff

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.requests.RequestFixtures
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi

/** Staff answers and acting contexts (synthetic data), for the Staff tests. */
object StaffFixtures {
    const val STAFF = "/branches/b1/staff"

    /** [role] acting with its staff permissions from ROLE_PERMISSIONS and the staff id [staffId]. */
    fun acting(fake: FakeApi, role: ActingRole, staffId: String? = "s1"): ActingContext =
        ActingContext(fake.api, "b1", role, RequestFixtures.me(role, staffId, *adminPermissions(role)))

    private fun adminPermissions(role: ActingRole): Array<String> = when (role) {
        ActingRole.vice_manager -> arrayOf("staff.admin")
        ActingRole.manager -> arrayOf("staff.admin", "staff.access")
        ActingRole.area_manager, ActingRole.chain_admin -> arrayOf("staff.admin", "staff.grant_branch_manager", "staff.access")
        else -> emptyArray()
    }

    /** One staff row as the server sends it. */
    fun row(id: String, number: Int, name: String, roles: List<String>, state: String = "active", phone: String? = "+972501234567", version: Int = 1, nameHe: String? = null, nameEn: String? = null, gender: String? = null, birthDate: String? = null, access: String? = null, startedOn: String? = null, photo: String? = null, photoType: String = "image/png", photoHidden: Boolean? = null, email: String? = null, address: String? = null, branches: List<Pair<String, String?>>? = null, phoneVerified: Boolean? = null, detailsHidden: Boolean? = null): String =
        """{"staff_id":"$id","staff_number":$number,"display_name":"$name","phone_e164":${if (phone == null) "null" else "\"$phone\""},"state":"$state",""" +
            """"roles":[${roles.joinToString(",") { "\"$it\"" }}],"version":$version""" +
            (if (nameHe != null) ""","name_he":"$nameHe"""" else "") + (if (nameEn != null) ""","name_en":"$nameEn"""" else "") +
            (if (gender != null) ""","gender":"$gender"""" else "") + (if (birthDate != null) ""","birth_date":"$birthDate"""" else "") +
            (if (access != null) ""","access":"$access"""" else "") +
            (if (startedOn != null) ""","started_on":"$startedOn"""" else "") +
            (if (photo != null) ""","photo":{"media_id":"m-$id","url":"https://img.test/$photo/full","small_url":"https://img.test/$photo/small","expires_at":"2026-11-25T12:00:00Z","content_type":"$photoType","byte_size":10}""" else "") +
            (if (photoHidden != null) ""","photo_hidden":$photoHidden""" else "") +
            (if (email != null) ""","email":"$email"""" else "") + (if (address != null) ""","home_address":$address""" else "") +
            (if (phoneVerified != null) ""","phone_verified":$phoneVerified""" else "") + (if (detailsHidden != null) ""","details_hidden":$detailsHidden""" else "") +
            (if (branches != null)""","branches":[${branches.mapIndexed { i, (he, en) -> """{"id":"br$i","name_he":"$he","name_en":${if (en == null) "null" else "\"$en\""}}""" }.joinToString(",")}]""" else "") + "}"

    fun list(vararg rows: String): Answer = Answer.ok("""{"staff":[${rows.joinToString(",")}]}""")
}
