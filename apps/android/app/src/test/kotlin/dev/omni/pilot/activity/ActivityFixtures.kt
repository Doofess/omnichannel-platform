package dev.omni.pilot.activity

import dev.omni.pilot.requests.RequestFixtures
import dev.omni.pilot.testing.Answer

/** Activity items as the server sends them (synthetic data), for the Activity tests. */
object ActivityFixtures {
    const val PATH = "/branches/b1/me/activity"
    const val COUNT = "/branches/b1/me/activity/count"
    const val NOTICES = "/branches/b1/me/notifications"

    fun notice(id: String, at: String = "2026-11-03T08:00:00Z", read: Boolean = false, title: String = "Title $id", targetKind: String = "appointment"): String =
        """{"type":"notice","id":"$id","at":"$at","attention":${!read},"notice":{"id":"$id","kind":"appointment","title":"$title","body":"Body $id",""" +
            """"target":{"kind":"$targetKind","id":"a1"},"created_at":"$at","read_at":${if (read) "\"$at\"" else "null"}},"request":null,"notice_ids":[]}"""

    /** A request row: [state] decides which of its two times is [at] (the caller passes the right one). */
    fun request(
        id: String,
        at: String = "2026-11-03T07:00:00Z",
        state: String = "open",
        attention: Boolean = state == "open",
        noticeIds: List<String> = emptyList(),
        by: String = "other",
        member: String = "Dana",
        kind: String = "free_workout",
        version: Int = 1,
    ): String =
        """{"type":"request","id":"$id","at":"$at","attention":$attention,"notice":null,"request":""" +
            RequestFixtures.json(id = id, state = state, by = by, member = member, kind = kind, createdAt = at, version = version, decidedAt = if (state == "open") null else at) +
            ""","notice_ids":[${noticeIds.joinToString(",") { "\"$it\"" }}]}"""

    fun page(items: List<String>, next: String? = null): Answer =
        Answer.Reply(
            200,
            """{"data":[${items.joinToString(",")}],"page":{"next_cursor":${next?.let { "\"$it\"" }},"has_more":${next != null},""" +
                """"as_of":"2026-11-03T08:00:00Z"},"request_id":"r"}""",
        )

    fun count(n: Int): Answer = Answer.ok("""{"count":$n}""")
}
