package dev.omni.pilot.shell

import androidx.compose.material3.Text
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.navigation.NavController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** A double tap on a member row or the members button must not push the same page twice. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h800dp")
class SingleTopTest {
    @get:Rule val rule = createComposeRule()

    private fun host(): NavController {
        lateinit var nav: NavController
        rule.setContent {
            nav = rememberNavController()
            NavHost(nav, startDestination = Tab.Home.key) {
                composable(Tab.Home.key) { Text("home") }
                composable(Tab.Appointments.key) { Text("appointments") }
                composable(MEMBERS) { Text("members") }
                composable(MEMBER) { Text("member") }
                composable(APPOINTMENT) { Text("appointment") }
                composable(TOUR) { Text("tour") }
                composable(TOUR_NEW) { Text("new tour") }
                composable(REQUEST_DETAIL) { Text("request") }
            }
        }
        rule.waitForIdle()
        return nav
    }

    private fun NavController.count(route: String) = currentBackStack.value.count { it.destination.route == route }

    @Test fun `opening the same member twice leaves one page`() {
        val nav = host()
        rule.runOnUiThread { nav.openMember("m1"); nav.openMember("m1") }
        rule.waitForIdle()
        assertEquals(1, nav.count(MEMBER))
    }

    @Test fun `the members list opened twice leaves one page`() {
        val nav = host()
        rule.runOnUiThread { nav.navigate(Tab.Appointments.key); nav.openMembers(); nav.openMembers() }
        rule.waitForIdle()
        assertEquals(1, nav.count(MEMBERS))
    }

    @Test fun `an appointment, a tour, a request or the new-tour form opened twice leaves one page`() {
        val nav = host()
        rule.runOnUiThread { nav.openAppointment("a1"); nav.openAppointment("a1") }
        rule.waitForIdle()
        assertEquals(1, nav.count(APPOINTMENT))
        rule.runOnUiThread { nav.openTour("t1"); nav.openTour("t1") }
        rule.waitForIdle()
        assertEquals(1, nav.count(TOUR))
        rule.runOnUiThread { nav.openRequest("r1"); nav.openRequest("r1") }
        rule.waitForIdle()
        assertEquals(1, nav.count(REQUEST_DETAIL))
        rule.runOnUiThread { nav.newTour(); nav.newTour() }
        rule.waitForIdle()
        assertEquals(1, nav.count(TOUR_NEW))
    }

    @Test fun `another appointment still opens on top of the first`() {
        val nav = host()
        rule.runOnUiThread { nav.openAppointment("a1"); nav.openAppointment("a2") }
        rule.waitForIdle()
        assertEquals(2, nav.count(APPOINTMENT))
        assertEquals("a2", nav.currentBackStackEntry!!.arguments?.getString("id"))
    }

    @Test fun `opening another member gives that member its own entry`() {
        val nav = host()
        rule.runOnUiThread { nav.openMember("m1") }
        rule.waitForIdle()
        val first = nav.currentBackStackEntry!!
        rule.runOnUiThread { nav.openMember("m2") }
        rule.waitForIdle()
        val second = nav.currentBackStackEntry!!
        assertEquals("m2", second.arguments?.getString("id"))
        // The retained page model is keyed by the entry id: a reused id would hand m2 the page model of m1.
        assertNotEquals(first.id, second.id)
    }

    @Test fun `a partner link still pushes the other member's page`() {
        val nav = host()
        rule.runOnUiThread { nav.openMember("m1"); nav.pushMember("m2") }
        rule.waitForIdle()
        assertEquals(2, nav.count(MEMBER))
    }

    @Test fun `a double tap on the partner link pushes the partner page once`() {
        val nav = host()
        rule.runOnUiThread { nav.openMember("m1"); nav.pushMember("m2"); nav.pushMember("m2") }
        rule.waitForIdle()
        assertEquals(2, nav.count(MEMBER))
        assertEquals("m2", nav.currentBackStackEntry!!.arguments?.getString("id"))
    }
}
