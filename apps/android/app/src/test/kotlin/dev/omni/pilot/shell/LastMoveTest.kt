package dev.omni.pilot.shell

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LastMoveTest {
    private val move = LastMove()

    @Test fun `the first page is not a return`() {
        move.topIs("home", under = null)
        assertFalse(move.returned)
    }

    @Test fun `a page opened over another is not a return, going back to the page under it is`() {
        move.topIs("home", under = null)
        move.topIs("staff", under = "home")
        assertFalse(move.returned)
        move.topIs("home", under = null)
        assertTrue(move.returned)
    }

    @Test fun `a tab that takes another tab's place is not a return`() {
        move.topIs("home", under = null)
        move.topIs("appointments", under = "home")
        move.topIs("account", under = "home")
        assertFalse(move.returned)
    }

    @Test fun `a page opened after a return is not a return`() {
        move.topIs("list", under = "home")
        move.topIs("detail", under = "list")
        move.topIs("list", under = "home")
        assertTrue(move.returned)
        move.topIs("detail-2", under = "list")
        assertFalse(move.returned)
    }

    @Test fun `the same top reported again changes nothing`() {
        move.topIs("list", under = "home")
        move.topIs("detail", under = "list")
        move.topIs("list", under = "home")
        move.topIs("list", under = "home")
        assertTrue(move.returned)
        move.topIs(null, under = null)
        assertTrue(move.returned)
    }

    @Test fun `a new instance told the stack as it stands knows the next return`() {
        // After the activity is recreated the controller reports the restored top once.
        move.topIs("detail", under = "list")
        assertFalse(move.returned)
        move.topIs("list", under = "home")
        assertTrue(move.returned)
    }

    @Test fun `a jump back over several pages is not a return to the page under`() {
        move.topIs("tab", under = "home")
        move.topIs("list", under = "tab")
        move.topIs("detail", under = "list")
        move.topIs("tab", under = "home")
        assertFalse(move.returned)
    }
}
