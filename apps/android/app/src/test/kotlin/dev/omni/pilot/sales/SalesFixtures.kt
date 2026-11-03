package dev.omni.pilot.sales

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.appointments.ActingContext
import dev.omni.pilot.appointments.member.MemberFixtures
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi

/** Sales answers and acting contexts (synthetic data), for the Sales tests. */
object SalesFixtures {
    const val MONTHLY = "/branches/b1/reports/monthly"

    val MANAGER_PERMISSIONS = arrayOf("reports.branch_totals", "price_list.read", "history.read_counts", "history.read_amounts")
    val RECEPTION_PERMISSIONS = arrayOf("price_list.read", "history.read_counts", "history.read_amounts")

    fun manager(fake: FakeApi) =
        ActingContext(fake.api, "b1", ActingRole.manager, MemberFixtures.meAllowing(ActingRole.manager, *MANAGER_PERMISSIONS))

    fun receptionist(fake: FakeApi) =
        ActingContext(fake.api, "b1", ActingRole.receptionist, MemberFixtures.meAllowing(ActingRole.receptionist, *RECEPTION_PERMISSIONS))

    /** One month as the server sends it: personal and couples (packages, agorot) and the free workouts. */
    fun month(ym: String, p: Pair<Int, Int> = 0 to 0, c: Pair<Int, Int> = 0 to 0, f: Pair<Int, Int> = 0 to 0): String =
        """{"month":"$ym","personal":{"packages":${p.first},"total_minor":${p.second}},"couples":{"packages":${c.first},"total_minor":${c.second}},""" +
            """"free_workouts":{"personal":${f.first},"couples":${f.second}}}"""

    /** The monthly reply, oldest month first as the server sends it. */
    fun report(vararg months: String): Answer = Answer.ok("""{"months":[${months.joinToString(",")}]}""")
}
