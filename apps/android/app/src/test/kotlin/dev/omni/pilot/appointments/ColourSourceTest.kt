package dev.omni.pilot.appointments

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The server resolves colour precedence into `appt.colour`; no app source may read the type's colour or a snapshot (as Expo's `colour.test.ts`). */
class ColourSourceTest {
    private fun sourceRoot(): File {
        var dir: File? = File("").absoluteFile
        while (dir != null) {
            File(dir, "src/main/kotlin").takeIf { it.isDirectory }?.let { return it }
            File(dir, "app/src/main/kotlin").takeIf { it.isDirectory }?.let { return it }
            dir = dir.parentFile
        }
        error("src/main/kotlin not found")
    }

    // `.color` read off a type (`type.color`, `appt.type.color`, `it.type?.color`) or any colour snapshot. `colour` and theme `.color` stay clear.
    private val bad = Regex("""[tT]ype\??\.color\b|color_snapshot|colorSnapshot""")

    @Test fun `no source outside api model reads the type colour or a colour snapshot`() {
        val root = sourceRoot()
        val files = root.walkTopDown().filter { it.isFile && it.extension == "kt" && !it.invariantSeparatorsPath.contains("/api/model/") }.toList()
        assertTrue("scanned ${files.size} files", files.size > 50)
        val offenders = files.filter { bad.containsMatchIn(it.readText()) }.map { it.relativeTo(root).path }
        assertEquals(emptyList<String>(), offenders)
    }

    @Test fun `the pattern catches what it is meant to`() {
        assertTrue(bad.containsMatchIn("val c = appt.type.color"))
        assertTrue(bad.containsMatchIn("it.type?.color"))
        assertTrue(bad.containsMatchIn("x.color_snapshot"))
        assertTrue(!bad.containsMatchIn("appt.colour.key"))
    }
}
