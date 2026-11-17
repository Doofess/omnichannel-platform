package dev.omni.pilot.ui

import org.junit.Assert.assertEquals
import org.junit.Test

class TitleIconsTest {
    private val all = listOf(
        TitleIcons.Home, TitleIcons.DateRange, TitleIcons.Place, TitleIcons.Notifications, TitleIcons.Settings,
        TitleIcons.Group, TitleIcons.Person, TitleIcons.GroupAdd, TitleIcons.History, TitleIcons.EventRepeat,
        TitleIcons.Badge, TitleIcons.ReceiptLong, TitleIcons.HowToReg, TitleIcons.TaskAlt, TitleIcons.EventAvailable,
        TitleIcons.Event, TitleIcons.EditCalendar, TitleIcons.Storefront, TitleIcons.PhotoLibrary, TitleIcons.Visibility,
        TitleIcons.ContactPage, TitleIcons.WorkspacePremium, TitleIcons.Map,
        TitleIcons.WbTwilight, TitleIcons.WbSunny, TitleIcons.NightsStay, TitleIcons.Bedtime,
    )

    @Test fun `all 27 icons build with a 24 by 24 viewport`() {
        assertEquals(27, all.size)
        assertEquals(27, all.map { it.name }.toSet().size)
        for (i in all) {
            assertEquals(i.name, 24f, i.viewportWidth, 0f)
            assertEquals(i.name, 24f, i.viewportHeight, 0f)
            assertEquals(i.name, 24f, i.defaultWidth.value, 0f)
        }
    }
}
