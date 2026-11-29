package dev.omni.pilot.members

import dev.omni.pilot.api.OmniJson
import dev.omni.pilot.api.model.Member

/** Member bodies for the member page tests (the list tests use `appointments.member.MemberFixtures`). */
object MemberPageFixtures {
    private fun credit(n: Int?, expiredUnused: Int = 0) =
        n?.let { """{"available":$it,"expired_unused":$expiredUnused,"override_consumptions":0,"bought":${it > 0 || expiredUnused > 0}}""" } ?: "null"

    /** A package row as the packages route returns it. */
    fun packageJson(
        id: String = "p1",
        kind: String = "personal",
        count: Int = 10,
        used: Int = 3,
        expires: String? = "2026-12-15",
        expiredNow: Boolean = false,
        version: Int = 4,
    ): String =
        """{"id":"$id","member_id":"m1","count":$count,"used":$used,"remaining":${count - used},
        |"expires_on":${expires?.let { "\"$it\"" } ?: "null"},"expired_now":$expiredNow,"price_per_workout_minor":null,
        |"kind":"$kind","couple_purchase_id":null,"purchased_at":"2026-01-01T08:00:00Z","version":$version}""".trimMargin().replace("\n", "")

    fun json(
        id: String = "m1",
        name: String = "Dana",
        trainer: String? = "s1",
        consultant: String? = null,
        active: Boolean = true,
        bookable: Boolean = active,
        expires: String? = null,
        credit: Int? = 5,
        counselling: Int? = null,
        expiredUnused: Int = 0,
        partner: Pair<String, String>? = null,
        form: String? = null,
        version: Int = 1,
        clientNumber: String? = null,
        nameHe: String? = null,
        nameEn: String? = null,
        couples: Int? = null,
        partnerCouples: Int? = null,
        gender: String? = null,
        age: Int? = null,
        birthDate: String? = null,
        email: String? = null,
        firstHe: String? = null,
        lastHe: String? = null,
        firstEn: String? = null,
        lastEn: String? = null,
    ): String =
        """{"id":"$id","branch_id":"b1","display_name":"$name","client_number":${clientNumber?.let { "\"$it\"" } ?: "null"},"form_of_address":${form?.let { "\"$it\"" } ?: "null"},
        |"phone_e164":"+972501234567","active":$active,"membership_expires_on":${expires?.let { "\"$it\"" } ?: "null"},
        |"membership_current":true,"bookable":$bookable,"admission_state":"admitted",
        |"assigned_trainer":${trainer?.let { """{"staff_id":"$it","display_name":"Noa"}""" } ?: "null"},
        |"credit":${credit(credit, expiredUnused)},"couples_credit":${credit(couples)},"counselling_credit":${credit(counselling)},
        |"assigned_consultant":${consultant?.let { """{"staff_id":"$it","display_name":"Gal"}""" } ?: "null"},
        |"couple_id":${partner?.let { "\"c1\"" } ?: "null"},
        |"partner":${partner?.let { """{"member_id":"${it.first}","display_name":"${it.second}"${partnerCouples?.let { n -> ""","couples_available":$n""" } ?: ""}}""" } ?: "null"},
        |"name_he":${nameHe?.let { "\"$it\"" } ?: "null"},"name_en":${nameEn?.let { "\"$it\"" } ?: "null"},
        |"version":$version${gender?.let { ""","gender":"$it"""" } ?: ""}${age?.let { ""","age":$it""" } ?: ""}${birthDate?.let { ""","birth_date":"$it"""" } ?: ""}${email?.let { ""","email":"$it"""" } ?: ""}${firstHe?.let { ""","first_name_he":"$it"""" } ?: ""}${lastHe?.let { ""","last_name_he":"$it"""" } ?: ""}${firstEn?.let { ""","first_name_en":"$it"""" } ?: ""}${lastEn?.let { ""","last_name_en":"$it"""" } ?: ""}}""".trimMargin().replace("\n", "")

    fun member(
        trainer: String? = "s1",
        consultant: String? = null,
        active: Boolean = true,
        bookable: Boolean = active,
        partner: Pair<String, String>? = null,
        form: String? = null,
        version: Int = 1,
        clientNumber: String? = null,
        membershipExpiresOn: String? = null,
        nameHe: String? = null,
        nameEn: String? = null,
        gender: String? = null,
        birthDate: String? = null,
        firstHe: String? = null,
        lastHe: String? = null,
        firstEn: String? = null,
        lastEn: String? = null,
    ): Member = OmniJson.json.decodeFromString(
        Member.serializer(),
        json(
            trainer = trainer, consultant = consultant, active = active, bookable = bookable, expires = membershipExpiresOn,
            partner = partner, form = form, version = version, clientNumber = clientNumber, nameHe = nameHe, nameEn = nameEn, gender = gender, birthDate = birthDate,
            firstHe = firstHe, lastHe = lastHe, firstEn = firstEn, lastEn = lastEn,
        ),
    )
}
