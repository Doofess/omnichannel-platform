package dev.omni.pilot.shell

import androidx.activity.ComponentActivity
import androidx.compose.material3.Text
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.Lifecycle
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * A write that ends while the activity is paused but still drawing (a system sheet over it) finishes its screen's work
 * once; the entry is only STARTED then, and the pop must still go through. Back presses keep the RESUMED guard.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class PopEntryTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private lateinit var nav: NavHostController
    private var form: NavBackStackEntry? = null

    private fun host() {
        rule.setContent {
            nav = rememberNavController()
            NavHost(nav, "list") {
                composable("list") { Text("list") }
                composable("form") { entry ->
                    form = entry
                    Text("form")
                }
            }
        }
        rule.runOnUiThread { nav.navigate("form") }
        rule.waitForIdle()
    }

    private fun route(): String? {
        var r: String? = null
        rule.runOnUiThread { r = nav.currentBackStackEntry?.destination?.route }
        return r
    }

    @Test fun `a completion pop goes through when the entry is only started, a back press does not`() {
        host()
        assertEquals("form", route())
        rule.activityRule.scenario.moveToState(Lifecycle.State.STARTED)
        rule.waitForIdle()
        rule.runOnUiThread {
            assertEquals(Lifecycle.State.STARTED, nav.currentBackStackEntry?.lifecycle?.currentState)
            assertFalse("Back is still held until the entry has settled", nav.popResumed())
        }
        assertEquals("form", route())
        rule.runOnUiThread { assertTrue(nav.popEntry(form!!)) }
        rule.waitForIdle()
        assertEquals("list", route())
    }

    @Test fun `popLost removes the entry while it is only started, and is a no-op once it is gone`() {
        host()
        rule.activityRule.scenario.moveToState(Lifecycle.State.STARTED)
        rule.waitForIdle()
        rule.runOnUiThread { assertTrue(nav.popLost("form")) }
        rule.waitForIdle()
        assertEquals("list", route())
        rule.runOnUiThread { assertFalse(nav.popLost("form")) }
        rule.waitForIdle()
        assertEquals("list", route())
    }

    @Test fun `a completion pop does not take the entry below once its own entry has gone`() {
        host()
        rule.runOnUiThread {
            assertTrue(nav.popEntry(form!!))
            // The effect runs again, or a late callback arrives: the form is no longer the top entry.
            assertFalse(nav.popEntry(form!!))
        }
        rule.waitForIdle()
        assertEquals("list", route())
        assertTrue(nav.currentBackStackEntry != null)
    }
}
