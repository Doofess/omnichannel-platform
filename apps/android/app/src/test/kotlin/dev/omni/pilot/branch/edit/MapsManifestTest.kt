package dev.omni.pilot.branch.edit

import java.io.File
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The location editor's map must not crash the app when Google Play services loads its legacy map renderer (it does so
 * when no renderer is requested, as on the emulator, and on phones without the latest one). That renderer fetches tiles
 * with Apache HTTP classes, which Android 9 and later give only to apps that declare the library; without it the tile
 * thread throws NoClassDefFoundError for org.apache.http.ProtocolVersion and the app closes. Not required, so the app
 * still installs where the library is absent.
 */
class MapsManifestTest {
    @Test
    fun `the application declares the Apache HTTP legacy library as optional`() {
        val xml = File("src/main/AndroidManifest.xml").readText()
        val application = Regex("""<application\b.*?</application>""", RegexOption.DOT_MATCHES_ALL).find(xml)?.value ?: ""
        assertTrue(
            "missing <uses-library org.apache.http.legacy required=false> inside <application>",
            Regex("""<uses-library\s+android:name="org\.apache\.http\.legacy"\s+android:required="false"\s*/>""").containsMatchIn(application),
        )
    }
}
