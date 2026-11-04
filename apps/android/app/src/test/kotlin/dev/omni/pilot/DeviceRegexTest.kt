package dev.omni.pilot

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * Android's `java.util.regex` is ICU, not the JVM engine Robolectric runs, so a pattern the unit tests accept can throw
 * `PatternSyntaxException` on a phone. ICU has no `UNICODE_CHARACTER_CLASS`: the inline `(?U)` flag (alone or mixed,
 * as in `(?iU)`) and the Java flag constant both fail there. A top-level `private val` holding one throws in the class
 * initialiser, which crashed every sign-in in plan 35's `SalesRules.kt` (found in the plan 37 walkthrough).
 * Spell the characters out instead, as `SalesRules.kt` does for JavaScript's `\s`.
 */
class DeviceRegexTest {
    private val root = File("src/main/kotlin")
    private val inlineUnicodeFlag = Regex("""\(\?[a-zA-Z]*U[a-zA-Z]*[:)]""")

    @Test fun `no regex in the app uses a flag Android's ICU engine rejects`() {
        val found = root.walkTopDown().filter { it.isFile && it.extension == "kt" }.flatMap { f ->
            val rel = f.relativeTo(root).invariantSeparatorsPath
            f.readLines().mapIndexedNotNull { n, line ->
                if (inlineUnicodeFlag.containsMatchIn(line) || "UNICODE_CHARACTER_CLASS" in line) "$rel:${n + 1}: ${line.trim()}" else null
            }
        }.toList()
        assertEquals("JVM-only regex flags (they throw on Android):\n" + found.joinToString("\n"), emptyList<String>(), found)
    }
}
