package dev.omni.pilot.branch.edit

import java.util.regex.Pattern
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Every case of `packages/client-core/test/parseMapsLink.test.ts`, with the same inputs and outputs. */
class MapsLinkTest {
    private val ok = MapsParse.Ok(32.0718, 34.7867, null)
    private fun failed(reason: String) = MapsParse.Failed(reason)

    @Test fun `reads at lat lng zoom`() {
        assertEquals(ok, parseMapsLink("https://www.google.com/maps/place/X/@32.0718,34.7867,17z/data=1"))
    }

    @Test fun `reads q equals lat lng`() {
        assertEquals(ok, parseMapsLink("https://www.google.com/maps?q=32.0718,34.7867"))
    }

    @Test fun `reads an encoded query equals lat percent 2C lng`() {
        assertEquals(ok, parseMapsLink("https://www.google.com/maps/search/?api=1&query=32.0718%2C34.7867"))
    }

    @Test fun `reads 3d 4d`() {
        assertEquals(ok, parseMapsLink("https://www.google.com/maps/place/X/data=!4m2!3d32.0718!4d34.7867"))
    }

    @Test fun `reads plain lat comma lng`() {
        assertEquals(ok, parseMapsLink("32.0718, 34.7867"))
    }

    @Test fun `short links give short`() {
        assertEquals(failed("short"), parseMapsLink("https://maps.app.goo.gl/abc"))
        assertEquals(failed("short"), parseMapsLink("https://goo.gl/maps/abc"))
    }

    @Test fun `lat 95 gives range`() {
        assertEquals(failed("range"), parseMapsLink("95, 34.7867"))
        assertEquals(failed("range"), parseMapsLink("91, 10"))
    }

    @Test fun `random text gives unrecognised`() {
        assertEquals(failed("unrecognised"), parseMapsLink("random text"))
    }

    @Test fun `a lone number is refused as unrecognised`() {
        assertEquals(failed("unrecognised"), parseMapsLink("32.0718"))
    }

    @Test fun `a place link with both 3d 4d and at takes the place coordinates`() {
        assertEquals(ok, parseMapsLink("https://www.google.com/maps/place/X/@32.0001,34.0001,17z/data=!4m2!3d32.0718!4d34.7867"))
    }

    @Test fun `reads a link the desktop browser gives`() {
        val link =
            "https://www.google.com/maps/place/%D7%92%D7%95%D7%9C%D7%93%D7%A1+%D7%92%D7%99%D7%9D/@32.0718,34.7867,17z/data=!3m1!4b1!4m6!3m5!1s0x151d4b9c0c0c0c0d:0x1!8m2!3d32.0718!4d34.7867!16s%2Fg%2F1"
        assertEquals(ok.copy(placeRef = "cid:1"), parseMapsLink(link)) // the fixture's own CID is 0x1
        assertEquals(ok, parseMapsLink("https://www.google.com/maps/place/Gym/@32.0718,34.7867,17z/data=1"))
    }

    @Test fun `the check link opens the pin in Google Maps`() {
        assertEquals("https://www.google.com/maps/search/?api=1&query=32.0718,34.7867", googleMapsCheckHref(32.0718, 34.7867, null))
    }

    private val goldsLink =
        "https://www.google.com/maps/place/Gold's+Gym+Landmark/@32.0707627,34.7749377,15z/data=!3m1!4b1!4m6!3m5!1s0x151d4b006353851b:0xa74ce7bc37f1352f!8m2!3d32.0707449!4d34.7852374!16s%2Fg%2F11xf_m5btf?entry=ttu&g_ep=EgoyMDI2MTAyMC4wIKXMDSoASAFQAw%3D%3D"

    @Test fun `a place link carries the place reference as its CID`() {
        assertEquals(MapsParse.Ok(32.0707449, 34.7852374, "cid:12055265098142397743"), parseMapsLink(goldsLink))
    }

    @Test fun `the CID reads hex parts of any length`() {
        assertEquals(MapsParse.Ok(1.0, 2.0, "cid:255"), parseMapsLink("https://www.google.com/maps/place/X/data=!1s0x1:0xff!3d1!4d2"))
    }

    @Test fun `plain coordinates and an at-only link carry no place reference`() {
        assertNull((parseMapsLink("32.0718, 34.7867") as MapsParse.Ok).placeRef)
        assertNull((parseMapsLink("https://www.google.com/maps/place/Gym/@32.0718,34.7867,17z/data=1") as MapsParse.Ok).placeRef)
    }

    @Test fun `a query_place_id or place_id link carries that id`() {
        assertEquals(
            MapsParse.Ok(32.0718, 34.7867, "ChIJabc_DEF-1"),
            parseMapsLink("https://www.google.com/maps/search/?api=1&query=32.0718%2C34.7867&query_place_id=ChIJabc_DEF-1"),
        )
        val second = parseMapsLink("https://www.google.com/maps/place/X/@32.0718,34.7867,17z/data=!4m2!3d32.0718!4d34.7867?q=place_id:ChIJxyz") as MapsParse.Ok
        assertEquals("ChIJxyz", second.placeRef)
    }

    @Test fun `the check link opens the place by CID when there is one`() {
        assertEquals("https://maps.google.com/?cid=12055265098142397743", googleMapsCheckHref(32.0707449, 34.7852374, "cid:12055265098142397743"))
        assertEquals("https://www.google.com/maps/search/?api=1&query=1,2&query_place_id=ChIJabc", googleMapsCheckHref(1.0, 2.0, "ChIJabc"))
        assertEquals("https://www.google.com/maps/search/?api=1&query=1,2", googleMapsCheckHref(1.0, 2.0, "cid:12x"))
    }

    @Test fun `a stray percent falls back to the raw text`() {
        assertEquals(ok, parseMapsLink("https://www.google.com/maps/place/100%/@32.0718,34.7867,17z"))
        assertEquals(ok, parseMapsLink("https://www.google.com/maps?q=32.0718,34.7867&x=%E0%A4%A"))
    }

    @Test fun `a plus in the link is not turned into a space`() {
        // decodeURIComponent keeps "+", unlike a form decoder: the text before the coordinates must stay as written.
        assertEquals(ok, parseMapsLink("https://www.google.com/maps/place/Gold+Gym/%D7%92/@32.0718,34.7867,17z"))
    }

    @Test fun `the check link writes whole numbers and small ones as JavaScript does`() {
        assertEquals("https://www.google.com/maps/search/?api=1&query=0.000001,-34.5", googleMapsCheckHref(0.000001, -34.5, null))
        assertEquals("https://www.google.com/maps/search/?api=1&query=0,0", googleMapsCheckHref(0.0, -0.0, null))
    }

    // Android's regex engine (ICU) gives `\d` every Unicode decimal digit; JavaScript and the JVM give it 0-9 only, so the
    // JVM tests compile the patterns with UNICODE_CHARACTER_CLASS to see what Android sees. Arabic-Indic digits (an Arabic
    // keyboard's default) must stay unread: `toDouble()` refuses them, and a pattern that let them in would throw.
    private fun androidDigits(regex: String) = Pattern.compile(regex, Pattern.UNICODE_CHARACTER_CLASS)

    @Test fun `the link number takes ASCII digits only, also under Android's Unicode digit class`() {
        assertTrue(androidDigits(LINK_NUMBER).matcher("32.5").matches())
        assertFalse(androidDigits(LINK_NUMBER).matcher("\u0663\u0662.\u0665").matches())
    }

    @Test fun `the cid check takes ASCII digits only, also under Android's Unicode digit class`() {
        assertTrue(androidDigits(CID_REF.pattern).matcher("cid:123").matches())
        assertFalse(androidDigits(CID_REF.pattern).matcher("cid:\u0661\u0662\u0663").matches())
    }

    @Test fun `Arabic-Indic digits are unrecognised`() {
        assertEquals(failed("unrecognised"), parseMapsLink("\u0663\u0662,\u0663\u0664"))
    }
}
