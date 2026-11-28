package dev.omni.pilot.appointments.search

import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.appointments.staff.ToursFixtures
import dev.omni.pilot.testing.Answer

/** Search answers for the S31 tests: hits of the appointment-search endpoint, synthetic data only. */
object SearchFixtures {
    const val PATH = "/branches/b1/appointment-search"

    fun appointmentHit(id: String, upcoming: Boolean = true, startsAt: String = "2026-11-02T07:00:00.000Z", endsAt: String = "2026-11-02T08:00:00.000Z") =
        """{"kind":"appointment","upcoming":$upcoming,"appointment":${MemberFixtures.appointment(id, startsAt, endsAt)}}"""

    fun tourHit(id: String, upcoming: Boolean = true, startsAt: String = "2026-11-02T08:00:00Z", endsAt: String = "2026-11-02T08:10:00Z") =
        """{"kind":"tour","upcoming":$upcoming,"tour":${ToursFixtures.tour(id = id, startsAt = startsAt, endsAt = endsAt)}}"""

    /** A hit of a kind this app does not know yet. */
    fun unknownHit() = """{"kind":"class","upcoming":true}"""

    fun page(rows: List<String>, next: String? = null): Answer = MemberFixtures.page(rows, next)
}
