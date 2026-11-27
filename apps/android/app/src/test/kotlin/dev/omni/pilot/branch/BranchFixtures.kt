package dev.omni.pilot.branch

import dev.omni.pilot.api.model.BranchInfo
import dev.omni.pilot.api.model.BranchInfoBackground
import dev.omni.pilot.api.model.BranchInfoBackgroundContentType
import dev.omni.pilot.api.model.BranchInfoGallery
import dev.omni.pilot.api.model.BranchInfoGalleryContentType
import dev.omni.pilot.api.model.BranchInfoHours
import dev.omni.pilot.api.model.BranchInfoHoursDay
import dev.omni.pilot.api.model.BranchInfoHoursDayWindow
import dev.omni.pilot.api.model.BranchInfoMapLinks
import dev.omni.pilot.api.model.BranchInfoPhones
import dev.omni.pilot.api.model.BranchInfoPhonesCustomerService
import dev.omni.pilot.testing.Answer
import java.time.LocalDate

/** Synthetic branch data. Sunday 2026-11-01 starts the 14 days; Wednesday 2026-11-04 is a special day with no windows. */
object BranchFixtures {
    const val PATH = "/public/branches/b1"
    val SUNDAY: LocalDate = LocalDate.of(2026, 11, 1)

    private fun win(a: String, b: String) = BranchInfoHoursDayWindow(a, b)

    fun days(): List<BranchInfoHoursDay> = List(14) { i ->
        val date = SUNDAY.plusDays(i.toLong())
        val weekday = i % 7
        val windows = when (weekday) {
            5 -> listOf(win("07:00", "17:00"))
            6 -> listOf(win("08:00", "13:00"), win("17:00", "22:00"))
            else -> listOf(win("06:00", "23:00"))
        }
        val special = weekday == 3 && i < 7
        BranchInfoHoursDay(date.toString(), weekday, closed = false, windows = if (special) emptyList() else windows, special = special)
    }

    fun info(
        whatsapp: String? = "https://wa.me/972500000000",
        maps: Boolean = true,
        background: Boolean = true,
        gallery: Int = 2,
        mediaComplete: Boolean? = null,
    ) = BranchInfo(
        branch_id = "b1",
        name_he = "סניף בדיקה",
        name_en = "Test Branch",
        address_he = "רחוב הבדיקה 1",
        address_en = "1 Test St",
        location = null,
        map_links = if (maps) BranchInfoMapLinks("https://maps.google.com/?q=1", "https://waze.com/ul?q=1", "https://maps.apple.com/?q=1") else null,
        phones = BranchInfoPhones(
            customer_service = BranchInfoPhonesCustomerService("+97239876543", "tel:+97239876543", "https://wa.me/97239876543"),
            whatsapp = null,
        ),
        whatsapp_url = whatsapp,
        background = if (background) BranchInfoBackground("bg1", "https://x.test/bg1", "2026-11-04T10:00:00Z", BranchInfoBackgroundContentType.IMAGE_JPEG, 10) else null,
        gallery = List(gallery) { BranchInfoGallery("g$it", "https://x.test/g$it", "2026-11-04T10:00:00Z", BranchInfoGalleryContentType.IMAGE_JPEG, 10) },
        hours = BranchInfoHours("Asia/Jerusalem", days()),
        version = 1,
        media_complete = mediaComplete,
    )

    /** The wire JSON (`data` content) of a branch with no pictures, for the fake server. */
    fun json(nameEn: String = "Test Branch", customerServiceWhatsapp: String? = null): String {
        val service = customerServiceWhatsapp?.let { """{"e164":"+97239876543","tel_url":"tel:+97239876543","whatsapp_url":"$it"}""" } ?: "null"
        val dayJson = days().joinToString(",") { d ->
            val w = d.windows.joinToString(",") { """{"local_start":"${it.local_start}","local_end":"${it.local_end}"}""" }
            """{"local_date":"${d.local_date}","weekday":${d.weekday},"closed":${d.closed},"windows":[$w],"special":${d.special}}"""
        }
        return """{"branch":{"branch_id":"b1","name_he":"סניף","name_en":"$nameEn","address_he":"כתובת","address_en":"Addr",""" +
            """"location":null,"map_links":null,"phones":{"customer_service":$service,"whatsapp":null},""" +
            """"whatsapp_url":null,"background":null,"gallery":[],"hours":{"timezone":"Asia/Jerusalem","days":[$dayJson]},"version":1}}"""
    }

    const val TEAM = "/branches/b1/team"
    fun cardPath(staffId: String) = "/branches/b1/staff/$staffId/card"

    /** A signed media reference as the server sends it. */
    fun media(id: String, url: String = "https://files.test/$id", type: String = "image/jpeg") =
        """{"media_id":"$id","url":"$url","expires_at":"2026-11-04T10:15:00.000Z","content_type":"$type","byte_size":1234}"""

    /** One team row; [roles] are wire role names, [photo] a media id or null. */
    fun teamRow(id: String, name: String, roles: List<String> = listOf("trainer"), photo: String? = null) =
        """{"staff_id":"$id","display_name":"$name","roles":[${roles.joinToString(",") { "\"$it\"" }}],"photo":${photo?.let { media(it) } ?: "null"}}"""

    /** The `team` answer (a list envelope) around [rows]. */
    fun teamAnswer(vararg rows: String) = Answer.Reply(
        200,
        """{"data":[${rows.joinToString(",")}],"page":{"next_cursor":null,"has_more":false,"as_of":"2026-11-04T00:00:00.000Z"},"request_id":"r"}""",
    )

    /** One certificate; [pdf] makes the file a PDF (the preview stays an image). [hidden] null leaves the flag out. */
    fun certificate(id: String, title: String, pdf: Boolean = false, hidden: Boolean? = null, fileUrl: String = "https://files.test/f-$id", position: Int = 0, version: Int = 1) =
        """{"id":"$id","title":"$title","file":${media("f-$id", fileUrl, if (pdf) "application/pdf" else "image/jpeg")},""" +
            """"preview":${media("p-$id")},"position":$position,"version":$version${hidden?.let { ""","hidden":$it""" } ?: ""}}"""

    /** A card's wire JSON. Flag fields are left out unless given, as the server does for a viewer who may not see them. */
    fun cardJson(
        id: String = "s1",
        name: String = "Noa",
        roles: List<String> = listOf("trainer"),
        bio: String? = "Hello",
        photo: Boolean = true,
        background: Boolean = true,
        certificates: List<String> = emptyList(),
        links: List<Pair<String, String>> = emptyList(),
        phone: Boolean = false,
        version: Int = 3,
        photoHidden: Boolean? = null,
        backgroundHidden: Boolean? = null,
    ) = """{"staff_id":"$id","display_name":"$name","roles":[${roles.joinToString(",") { "\"$it\"" }}],""" +
        """"bio":${bio?.let { "\"$it\"" } ?: "null"},"photo":${if (photo) media("ph-$id") else "null"},""" +
        """"background":${if (background) media("bg-$id") else "null"},"certificates":[${certificates.joinToString(",")}],""" +
        """"social_links":[${links.joinToString(",") { """{"platform":"${it.first}","url":"${it.second}"}""" }}],""" +
        """"phone":${if (phone) """{"e164":"+972501234567","whatsapp_url":"https://wa.me/972501234567"}""" else "null"},""" +
        """"version":$version${photoHidden?.let { ""","photo_hidden":$it""" } ?: ""}${backgroundHidden?.let { ""","background_hidden":$it""" } ?: ""}}"""

    fun cardAnswer(json: String) = Answer.ok("""{"card":$json}""")
}
