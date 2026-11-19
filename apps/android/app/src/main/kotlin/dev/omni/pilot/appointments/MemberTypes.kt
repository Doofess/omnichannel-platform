package dev.omni.pilot.appointments

import androidx.compose.runtime.Composable
import dev.omni.pilot.api.model.AppointmentType
import dev.omni.pilot.api.model.AppointmentTypeKind
import dev.omni.pilot.api.model.Member
import dev.omni.pilot.api.model.MemberCredit
import dev.omni.pilot.strings.K
import dev.omni.pilot.strings.str

/** Why a type cannot be booked for a member. The server stays the judge; this only greys the choice (D472). */
enum class TypeBlock { NO_WORKOUTS, NO_COUPLES_WORKOUTS, PARTNER_NO_COUPLES_WORKOUTS }

data class TypeOption(val type: AppointmentType, val block: TypeBlock?)

/**
 * The types offered for [member], in the order of [types]. A trainer session is always offered; a couples session only
 * for a linked member. A count that is null (the viewer may not see it) never blocks. The member's own couples block wins
 * over the partner's.
 */
fun memberTypeOptions(types: List<AppointmentType>, member: Member): List<TypeOption> = types.mapNotNull { t ->
    when (t.kind) {
        AppointmentTypeKind.TRAINER_SESSION ->
            TypeOption(t, if (member.credit?.available == 0) TypeBlock.NO_WORKOUTS else null)
        AppointmentTypeKind.COUPLES_SESSION -> if (member.couple_id == null) null else TypeOption(
            t,
            when {
                member.couples_credit?.available == 0 -> TypeBlock.NO_COUPLES_WORKOUTS
                member.partner?.couples_available == 0 -> TypeBlock.PARTNER_NO_COUPLES_WORKOUTS
                else -> null
            },
        )
        else -> TypeOption(t, null)
    }
}

/** The only unblocked type, or null when none or several are usable (D449, D472). */
fun preselectedType(options: List<TypeOption>): AppointmentType? =
    options.filter { it.block == null }.takeIf { it.size == 1 }?.single()?.type

@Composable
fun TypeBlock.reason(): String = when (this) {
    TypeBlock.NO_WORKOUTS -> str(K.APPOINTMENTS_WORKOUTS_LEFT, "n" to 0)
    TypeBlock.NO_COUPLES_WORKOUTS -> str(K.MEMBER_COUPLES_LEFT, "n" to 0)
    TypeBlock.PARTNER_NO_COUPLES_WORKOUTS -> str(K.BOOKING_PARTNER_NO_COUPLES)
}

/**
 * The refusal code when no workout can be used: PACKAGE_EXPIRED when workouts are left only in expired packages
 * (the server's own reason, D142), else NO_CREDIT (also for an unknown credit).
 */
fun noCreditCode(credit: MemberCredit?): String =
    if (credit != null && credit.available == 0 && credit.expired_unused > 0) "PACKAGE_EXPIRED" else "NO_CREDIT"
