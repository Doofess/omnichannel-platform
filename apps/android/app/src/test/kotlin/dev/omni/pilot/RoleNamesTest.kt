package dev.omni.pilot

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * D335: a gate follows the acting role's permissions, never its name. This fails on a comparison with one of the listed
 * role names outside the allowlist. It matches comparison shapes, not bare names (the plan's "Role names"):
 * `== ActingRole.x`, `!= ActingRole.x`, `ActingRole.x ->`, `ActingRole.x` inside `setOf(`/`listOf(`, and the same four
 * with the string literal "x". Generated code (api/model, strings/Generated.kt) is excluded by path.
 */
class RoleNamesTest {
    private val root = File("src/main/kotlin")
    private val names = listOf("manager", "receptionist", "vice_manager", "fitness_manager", "area_manager", "chain_admin")
    private val alt = names.joinToString("|")
    private val ref = """(?:ActingRole\.(?:$alt)\b|"(?:$alt)")"""
    private val lineShapes = listOf(
        Regex("""(?:==|!=)\s*$ref"""),
        Regex("""$ref\s*(?:==|!=)"""),
        Regex("""$ref\s*(?:,\s*$ref\s*)*->"""),
    )
    private val collectionOpen = Regex("""\b(?:setOf|listOf|arrayOf|mutableSetOf|mutableListOf)\(""")
    private val refRegex = Regex(ref)

    /** Files allowed a comparison, each with the reason. Nothing that gates behaviour belongs here. */
    private val allowlist = mapOf(
        "dev/omni/pilot/api/ActingRole.kt" to "declares the enum and its wire names; it compares nothing",
        "dev/omni/pilot/staff/StaffRules.kt" to "the grant rule and rank table port mayGrant and ROLE_RANK (role-ordering rules, not gates)",
        "dev/omni/pilot/account/SettingsScreen.kt" to "maps each role to its account.role.* label (display)",
        "dev/omni/pilot/gate/Gate.kt" to "STAFF_ORDER lists every role to pick the default acting role and fill the switcher (display order)",
        "dev/omni/pilot/ui/RoleIcons.kt" to "maps each role to its icon (display)",
    )

    private fun sources(): List<Pair<String, String>> {
        val files = root.walkTopDown().filter { it.isFile && it.extension == "kt" }.toList()
        return files.map { it.relativeTo(root).invariantSeparatorsPath to it }
            .filterNot { (rel, _) -> rel.startsWith("dev/omni/pilot/api/model/") || rel == "dev/omni/pilot/strings/Generated.kt" }
            .map { (rel, f) -> rel to f.readText() }
    }

    /** The text of each collection literal opened in [src], up to its matching close paren. */
    private fun collections(src: String): List<Pair<Int, String>> = collectionOpen.findAll(src).map { m ->
        var depth = 1
        var i = m.range.last + 1
        while (i < src.length && depth > 0) {
            if (src[i] == '(') depth++ else if (src[i] == ')') depth--
            i++
        }
        src.substring(0, m.range.first).count { it == '\n' } + 1 to src.substring(m.range.last + 1, i)
    }.toList()

    private fun findings(rel: String, src: String): List<String> {
        val out = mutableListOf<String>()
        src.lines().forEachIndexed { n, line ->
            if (lineShapes.any { it.containsMatchIn(line) }) out += "$rel:${n + 1}: ${line.trim()}"
        }
        for ((n, body) in collections(src)) if (refRegex.containsMatchIn(body)) out += "$rel:$n: role name inside a collection literal"
        return out
    }

    @Test fun `no source file gates on a role name outside the allowlist`() {
        val all = sources()
        assertTrue("scanned only ${all.size} files; the path is wrong", all.size > 100)
        val found = all.filterNot { (rel, _) -> rel in allowlist }.flatMap { (rel, src) -> findings(rel, src) }
        assertEquals(emptyList<String>(), found)
    }

    @Test fun `the matcher catches every shape`() {
        val bad = listOf(
            "if (role == ActingRole.manager) x",
            "if (role != ActingRole.vice_manager) x",
            "ActingRole.chain_admin -> 5",
            "ActingRole.area_manager, ActingRole.fitness_manager -> 1",
            "if (role.wire == \"receptionist\") x",
            "if (\"manager\" != r) x",
            "\"manager\" -> 1",
            "val s = setOf(\n  ActingRole.manager,\n)",
            "val l = listOf(\"chain_admin\", \"x\")",
        )
        for (code in bad) assertTrue(code, findings("t.kt", code).isNotEmpty())
        val fine = listOf("val r = ActingRole.manager", "role == ActingRole.trainer", "setOf(ActingRole.trainer)", "\"manager\" in names", "x = \"managers\"")
        for (code in fine) assertEquals(code, emptyList<String>(), findings("t.kt", code))
    }

    @Test fun `every allowlist entry exists and has a reason`() {
        val present = sources().map { it.first }
        for ((file, reason) in allowlist) {
            assertTrue("$file has no reason", reason.length > 10)
            assertTrue("$file is not scanned", file in present || File(root, file).isFile)
        }
    }
}
