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

    val CHAIN_ADMIN_PERMISSIONS = arrayOf("price_list.read", "price_list.edit", "history.read_counts", "history.read_amounts")

    const val PRICES = "/branches/b1/price-list"

    fun chainAdmin(fake: FakeApi) =
        ActingContext(fake.api, "b1", ActingRole.chain_admin, MemberFixtures.meAllowing(ActingRole.chain_admin, *CHAIN_ADMIN_PERMISSIONS))

    /** One price entry as the server sends it. */
    fun entry(id: String, kind: String, size: Int, level: Int, minor: Int, version: Int = 1): String =
        """{"price_id":"$id","kind":"$kind","size":$size,"level":$level,"price_minor":$minor,"version":$version}"""

    /** The price list reply. */
    fun priceList(vararg entries: String): Answer = Answer.ok("""{"prices":[${entries.joinToString(",")}]}""")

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

    const val PURCHASES = "/branches/b1/members/m1/purchases"

    /** One purchase row as the server sends it; [priceMinor] null leaves the key out (a trainer's reply). */
    fun purchase(
        id: String, source: String = "sale", kind: String = "personal", size: Int = 12, level: Int? = 2, priceMinor: Int? = 108000,
        soldOn: String = "2026-11-03", soldBy: String? = "Noa Seller", reason: String? = null, partner: String? = null,
    ): String =
        "{\"sale_id\":\"$id\",\"source\":\"$source\",\"kind\":\"$kind\",\"size\":$size,\"level\":${level ?: "null"}," +
            (if (priceMinor != null) "\"price_minor\":$priceMinor," else "") +
            "\"sold_on\":\"$soldOn\",\"sold_by\":${if (soldBy != null) "{\"staff_id\":\"S9\",\"display_name\":\"$soldBy\"}" else "null"}," +
            "\"reason\":${if (reason != null) "\"$reason\"" else "null"}," +
            "\"partner\":${if (partner != null) "{\"member_id\":\"M3\",\"display_name\":\"$partner\"}" else "null"}}"

    /** One kind's totals; [totalMinor] null leaves the key out. */
    fun kindTotals(packages: Int, workouts: Int, totalMinor: Int?): String =
        "{\"packages\":$packages,\"workouts\":$workouts" + (if (totalMinor != null) ",\"total_minor\":$totalMinor" else "") + "}"

    /** The purchase history reply. */
    fun history(rows: List<String>, personal: String = kindTotals(2, 36, 108000), couples: String = kindTotals(1, 6, 90000), free: Pair<Int, Int> = 1 to 2): Answer =
        Answer.ok("{\"sales\":[${rows.joinToString(",")}],\"totals\":{\"personal\":$personal,\"couples\":$couples,\"free_workouts\":{\"personal\":${free.first},\"couples\":${free.second}}}}")

    /** A member's page permissions for the acting role: the purchases permissions of the consultant (amounts) or the trainer (counts only). */
    fun consultantFor(fake: FakeApi, vararg permissions: String = arrayOf("history.read_counts", "history.read_amounts")) =
        ActingContext(fake.api, "b1", ActingRole.consultant, MemberFixtures.meAllowing(ActingRole.consultant, *permissions))

    fun trainerFor(fake: FakeApi, vararg permissions: String = arrayOf("history.read_counts")) =
        ActingContext(fake.api, "b1", ActingRole.trainer, MemberFixtures.meAllowing(ActingRole.trainer, *permissions))
}
