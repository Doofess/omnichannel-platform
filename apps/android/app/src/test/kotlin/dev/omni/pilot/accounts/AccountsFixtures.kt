package dev.omni.pilot.accounts

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.requests.RequestFixtures
import dev.omni.pilot.testing.FakeApi

/** The acting context and routes of the sign-out and number-change tests (synthetic data). */
object AccountsFixtures {
    const val MEMBER_REVOKE = "/branches/b1/members/m1/sessions/revoke"
    const val STAFF_REVOKE = "/branches/b1/staff/s2/sessions/revoke"
    const val RECOVERIES = "/branches/b1/recoveries"
    const val REVOKED = """{"revoked_sessions":2,"revoked_devices":1}"""
    const val STARTED = """{"recovery_id":"r1","state":"awaiting_verification","revoked_sessions":2,"revoked_devices":1}"""

    val PERMISSIONS = arrayOf("staff.admin", "members.sessions_revoke", "staff.sessions_revoke", "accounts.recover")

    fun acting(fake: FakeApi, role: ActingRole = ActingRole.manager, staffId: String? = "s1", vararg permissions: String = PERMISSIONS) =
        ActingContext(fake.api, "b1", role, RequestFixtures.me(role, staffId, *permissions))

    val member = AccountSubject.Member("m1", "Dana Levi")
    val staff = AccountSubject.Staff("s2", "Avi Cohen")
}
