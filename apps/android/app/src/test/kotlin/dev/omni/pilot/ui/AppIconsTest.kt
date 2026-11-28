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
        AppIcons.DownloadSimple, AppIcons.Moon, AppIcons.DeviceMobile, AppIcons.Desktop, AppIcons.GenderMale, AppIcons.GenderFemale,
        AppIcons.Barbell, AppIcons.ClipboardText, AppIcons.Waiter, AppIcons.Briefcase, AppIcons.ShieldCheck, AppIcons.Medal,
        AppIcons.GlobeHemisphereEast, AppIcons.Crown, AppIcons.List,
        AppIcons.CalendarDot, AppIcons.CalendarWeek, AppIcons.CalendarDots, AppIcons.ListBullets,
    )

    @Test fun `all 52 icons build on a 256 grid at 24 dp`() {
        assertEquals(52, all.size)
        assertEquals(52, all.map { it.name }.toSet().size)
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

    @Test fun `a vector that is not exactly two paths is refused, naming the icon`() {
        val one = androidx.compose.ui.graphics.vector.ImageVector.Builder("Odd", androidx.compose.ui.unit.Dp(24f), androidx.compose.ui.unit.Dp(24f), 256f, 256f)
            .addPath(pathData = androidx.compose.ui.graphics.vector.addPathNodes("M0,0H8V8Z"), fill = androidx.compose.ui.graphics.SolidColor(androidx.compose.ui.graphics.Color.Black))
            .build()
        val e = org.junit.Assert.assertThrows(IllegalArgumentException::class.java) { AppIcons.outline(one) }
        assertTrue(e.message, e.message!!.contains("Odd"))
        assertTrue(e.message, e.message!!.contains("two paths"))
    }

    @Test fun `previous and next mirror in right-to-left`() {
        assertTrue(AppIcons.CaretLeft.autoMirror)
        assertTrue(AppIcons.CaretRight.autoMirror)
        assertFalse(AppIcons.House.autoMirror)
    }

    @Test fun `the bulleted list mirrors in right-to-left and the calendar views do not`() {
        assertTrue(AppIcons.ListBullets.autoMirror)
        for (i in listOf(AppIcons.CalendarDot, AppIcons.CalendarWeek, AppIcons.CalendarDots)) assertFalse(i.name, i.autoMirror)
    }
}
