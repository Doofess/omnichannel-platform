package dev.omni.pilot.members

import dev.omni.pilot.api.OmniJson
import dev.omni.pilot.api.model.Member

/** Member bodies for the member page tests (the list tests use `appointments.member.MemberFixtures`). */
object MemberPageFixtures {
    private fun credit(n: Int?) = n?.let { """{"available":$it,"expired_unused":0,"override_consumptions":0}""" } ?: "null"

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
        partner: Pair<String, String>? = null,
        form: String? = null,
        version: Int = 1,
    ): String =
        """{"id":"$id","branch_id":"b1","display_name":"$name","form_of_address":${form?.let { "\"$it\"" } ?: "null"},
        |"phone_e164":"+972501234567","active":$active,"membership_expires_on":${expires?.let { "\"$it\"" } ?: "null"},
        |"membership_current":true,"bookable":$bookable,"admission_state":"admitted",
        |"assigned_trainer":${trainer?.let { """{"staff_id":"$it","display_name":"Noa"}""" } ?: "null"},
        |"credit":${credit(credit)},"couples_credit":null,"counselling_credit":${credit(counselling)},
        |"assigned_consultant":${consultant?.let { """{"staff_id":"$it","display_name":"Gal"}""" } ?: "null"},
        |"couple_id":${partner?.let { "\"c1\"" } ?: "null"},
        |"partner":${partner?.let { """{"member_id":"${it.first}","display_name":"${it.second}"}""" } ?: "null"},
        |"open_couple_request":null,"version":$version}""".trimMargin().replace("\n", "")

    fun member(
        trainer: String? = "s1",
        consultant: String? = null,
        active: Boolean = true,
        bookable: Boolean = active,
        partner: Pair<String, String>? = null,
    ): Member = OmniJson.json.decodeFromString(
        Member.serializer(),
        json(trainer = trainer, consultant = consultant, active = active, bookable = bookable, partner = partner),
    )
}
