package dev.omni.pilot.shell

import androidx.activity.ComponentActivity
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import dev.omni.pilot.desk.DeskApprovalsModel
import dev.omni.pilot.desk.DeskApprovalsScreen
import dev.omni.pilot.desk.DeskFixtures
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.setOmni
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The reception route follows its permission like STAFF: losing `members.desk_verify` pops it, never a blank page. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class DeskRouteTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private lateinit var nav: NavHostController

    private fun route(): String? {
        var r: String? = null
        rule.runOnUiThread { r = nav.currentBackStackEntry?.destination?.route }
        return r
    }

    @Test fun desk_route_pops_when_desk_verify_is_lost() {
        val fake = FakeApi()
        fake.on("GET", DeskFixtures.BASE, DeskFixtures.list())
        val model = DeskApprovalsModel(fake.api, DeskFixtures.acting(fake))
        var allowed by mutableStateOf(true)
        rule.setOmni {
            nav = rememberNavController()
            NavHost(nav, "list") {
                composable("list") { Text("list") }
                composable(DESK) { DeskApprovalsScreen(model, allowed = allowed, onBack = {}, onLost = { nav.popLost(DESK) }) }
            }
        }
        rule.runOnUiThread { nav.navigate(DESK) }
        rule.waitForIdle()
        assertEquals(DESK, route())
        rule.runOnUiThread { allowed = false }
        rule.waitForIdle()
        assertEquals("list", route())
    }
}
