package dev.omni.pilot.appointments

import dev.omni.pilot.api.model.AppointmentType
import dev.omni.pilot.api.model.AppointmentTypeKind
import dev.omni.pilot.api.model.CouplePartner
import dev.omni.pilot.api.model.AdmissionState
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.api.model.MemberCredit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class MemberTypesTest {
    private fun type(id: String, kind: AppointmentTypeKind) = AppointmentType(
        id = id, branch_id = "b", kind = kind, name_he = id, name_en = null, color = "#000000",
        default_duration_minutes = 60, enabled = true, version = 1,
    )

    private val session = type("s", AppointmentTypeKind.TRAINER_SESSION)
    private val couples = type("c", AppointmentTypeKind.COUPLES_SESSION)
    private val meeting = type("m", AppointmentTypeKind.CONSULTANT_MEETING)
    private val both = listOf(session, couples)

    @Test fun `noCreditCode is PACKAGE_EXPIRED when workouts are left only in expired packages`() {
        assertEquals("PACKAGE_EXPIRED", noCreditCode(MemberCredit(available = 0, expired_unused = 3, override_consumptions = 0, bought = true)))
    }

    @Test fun `noCreditCode is NO_CREDIT at zero, and for null credit`() {
        assertEquals("NO_CREDIT", noCreditCode(MemberCredit(available = 0, expired_unused = 0, override_consumptions = 0, bought = false)))
        assertEquals("NO_CREDIT", noCreditCode(null))
    }

    private fun credit(n: Int?) = n?.let { MemberCredit(available = it, expired_unused = 0, override_consumptions = 0, bought = it > 0) }

    private fun member(
        personal: Int? = 3,
        own: Int? = 2,
        linked: Boolean = true,
        partner: Int? = null,
    ) = Member(
        id = "m1", branch_id = "b", display_name = "A", form_of_address = null, phone_e164 = "+972501234567",
        active = true, membership_expires_on = null, membership_current = true, bookable = true,
        admission_state = AdmissionState.REGISTERED, assigned_trainer = null, credit = credit(personal),
        couples_credit = credit(own), counselling_credit = null, assigned_consultant = null,
        couple_id = if (linked) "cp" else null,
        partner = if (linked) CouplePartner("p1", "P", partner) else null, version = 1,
    )

    private fun blocks(m: Member, types: List<AppointmentType> = both) = memberTypeOptions(types, m).map { it.type.id to it.block }

    @Test fun `unlinked member gets one option and no step`() {
        val o = memberTypeOptions(both, member(linked = false))
        assertEquals(listOf("s"), o.map { it.type.id })
        assertEquals("s", preselectedType(o)?.id)
    }

    @Test fun `linked member gets both in type order`() {
        assertEquals(listOf("s", "c"), memberTypeOptions(both, member()).map { it.type.id })
        assertEquals(listOf("c", "s"), memberTypeOptions(both.reversed(), member()).map { it.type.id })
    }

    @Test fun `zero personal blocks the session and preselects couples`() {
        val o = memberTypeOptions(both, member(personal = 0))
        assertEquals(listOf("s" to TypeBlock.NO_WORKOUTS, "c" to null), o.map { it.type.id to it.block })
        assertEquals("c", preselectedType(o)?.id)
    }

    @Test fun `zero couples blocks couples and preselects the session`() {
        val o = memberTypeOptions(both, member(own = 0))
        assertEquals(listOf("s" to null, "c" to TypeBlock.NO_COUPLES_WORKOUTS), o.map { it.type.id to it.block })
        assertEquals("s", preselectedType(o)?.id)
    }

    @Test fun `both usable preselects nothing`() {
        assertNull(preselectedType(memberTypeOptions(both, member())))
    }

    @Test fun `both zero blocks both and preselects nothing`() {
        val o = memberTypeOptions(both, member(personal = 0, own = 0))
        assertEquals(listOf("s" to TypeBlock.NO_WORKOUTS, "c" to TypeBlock.NO_COUPLES_WORKOUTS), o.map { it.type.id to it.block })
        assertNull(preselectedType(o))
    }

    @Test fun `partner at zero couples blocks couples with the partner block`() {
        val o = memberTypeOptions(both, member(own = 2, partner = 0))
        assertEquals(listOf("s" to null, "c" to TypeBlock.PARTNER_NO_COUPLES_WORKOUTS), o.map { it.type.id to it.block })
        assertEquals("s", preselectedType(o)?.id)
    }

    @Test fun `own zero couples wins over the partner block`() {
        assertEquals("c" to TypeBlock.NO_COUPLES_WORKOUTS, blocks(member(own = 0, partner = 0))[1])
    }

    @Test fun `null credit never blocks`() {
        assertEquals(listOf("s" to null, "c" to null), blocks(member(personal = null, own = null, partner = null)))
        assertEquals(listOf("s" to null, "c" to null), blocks(member(partner = null)))
    }

    @Test fun `consultant meeting passes unblocked`() {
        assertEquals(listOf("m" to null), blocks(member(personal = 0, own = 0), listOf(meeting)))
    }
}
