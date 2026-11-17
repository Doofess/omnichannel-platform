package dev.omni.pilot.ui

import androidx.compose.ui.graphics.vector.VectorPath
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class AppIconsTest {
    private val all = listOf(
        AppIcons.House, AppIcons.CalendarBlank, AppIcons.MapPin, AppIcons.Bell, AppIcons.GearSix, AppIcons.Users,
        AppIcons.SealCheck, AppIcons.Receipt, AppIcons.UserCircleGear, AppIcons.SunHorizon, AppIcons.Sun,
        AppIcons.CloudMoon, AppIcons.MoonStars, AppIcons.User, AppIcons.Link, AppIcons.ClockCounterClockwise,
        AppIcons.Repeat, AppIcons.UserCheck, AppIcons.CalendarCheck, AppIcons.Swap, AppIcons.Buildings, AppIcons.Images,
        AppIcons.Eye, AppIcons.IdentificationCard, AppIcons.Certificate, AppIcons.MapTrifold, AppIcons.Plus,
        AppIcons.PencilSimple, AppIcons.PhoneCall, AppIcons.Check, AppIcons.X, AppIcons.CaretLeft, AppIcons.CaretRight,
        AppIcons.DownloadSimple,
    )

    @Test fun `all 34 icons build on a 256 grid at 24 dp`() {
        assertEquals(34, all.size)
        assertEquals(34, all.map { it.name }.toSet().size)
        for (i in all) {
            assertEquals(i.name, 256f, i.viewportWidth, 0f)
            assertEquals(i.name, 256f, i.viewportHeight, 0f)
            assertEquals(i.name, 24f, i.defaultWidth.value, 0f)
            assertEquals(i.name, 24f, i.defaultHeight.value, 0f)
        }
    }

    @Test fun `every icon draws its tone at a fifth of the colour, then its outline`() {
        for (i in all) {
            assertEquals(i.name, 2, i.root.size)
            val tone = i.root[0] as VectorPath
            val line = i.root[1] as VectorPath
            assertEquals(i.name, 0.2f, tone.fillAlpha, 0f)
            assertEquals(i.name, 1f, line.fillAlpha, 0f)
        }
    }

    @Test fun `the outline of an icon is its second path alone, built once`() {
        for (i in all) {
            val o = AppIcons.outline(i)
            assertEquals(i.name, 1, o.root.size)
            val path = o.root[0] as VectorPath
            assertEquals(i.name, 1f, path.fillAlpha, 0f)
            assertEquals(i.name, (i.root[1] as VectorPath).pathData, path.pathData)
            assertEquals(i.name, i.autoMirror, o.autoMirror)
            assertSame(i.name, o, AppIcons.outline(i))
        }
    }

    @Test fun `previous and next mirror in right-to-left`() {
        assertTrue(AppIcons.CaretLeft.autoMirror)
        assertTrue(AppIcons.CaretRight.autoMirror)
        assertFalse(AppIcons.House.autoMirror)
    }
}
