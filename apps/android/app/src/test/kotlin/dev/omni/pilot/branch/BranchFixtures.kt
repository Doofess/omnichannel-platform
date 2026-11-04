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
import dev.omni.pilot.api.model.BranchInfoPhonesReception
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
            reception = BranchInfoPhonesReception("+97231234567", "tel:+97231234567"),
            customer_service = BranchInfoPhonesCustomerService("+97239876543", "tel:+97239876543"),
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
    fun json(nameEn: String = "Test Branch"): String {
        val dayJson = days().joinToString(",") { d ->
            val w = d.windows.joinToString(",") { """{"local_start":"${it.local_start}","local_end":"${it.local_end}"}""" }
            """{"local_date":"${d.local_date}","weekday":${d.weekday},"closed":${d.closed},"windows":[$w],"special":${d.special}}"""
        }
        return """{"branch":{"branch_id":"b1","name_he":"סניף","name_en":"$nameEn","address_he":"כתובת","address_en":"Addr",""" +
            """"location":null,"map_links":null,"phones":{"reception":null,"customer_service":null,"whatsapp":null},""" +
            """"whatsapp_url":null,"background":null,"gallery":[],"hours":{"timezone":"Asia/Jerusalem","days":[$dayJson]},"version":1}}"""
    }
}
