package dev.omni.pilot.api

/** A minimal valid `Me` body, as the server sends it. */
object MeFixtures {
    fun withAdmission(admission: String): String =
        """{"account_id":"a1","account_version":3,"language":"he","form_of_address":"feminine",""" +
            """"profile_completion_required":false,"phone_verification_required":false,"verified_phone_e164":"+972501234567",""" +
            """"desk_verification":null,"branches":[{"branch_id":"b1","admission":"$admission","member_id":"m1",""" +
            """"member_active":true,"staff_roles":[]}],"capabilities":[],"passkey_enrollment_available":false}"""
}
