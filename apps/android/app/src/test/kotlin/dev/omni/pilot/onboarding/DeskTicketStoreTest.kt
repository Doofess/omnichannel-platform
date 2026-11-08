package dev.omni.pilot.onboarding

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import dev.omni.pilot.auth.FakeSecretBox
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class DeskTicketStoreTest {
    private val prefs = ApplicationProvider.getApplicationContext<Context>().getSharedPreferences("desk-test", Context.MODE_PRIVATE)
    private val store = DeskTicketStore(prefs, FakeSecretBox())
    private val ticket = DeskTicket(
        pickupToken = "fake-pickup-token-for-tests",
        reference = "A1B2C3",
        phone = "+972509700001",
        expiresAt = "2026-11-08T10:00:00Z",
    )

    @Test fun `round_trip`() {
        assertNull(store.load())
        store.save(ticket)
        assertEquals(ticket, store.load())
        // Sealed: the token is not in the prefs in the clear.
        assertFalse(prefs.all.values.joinToString().contains("fake-pickup-token-for-tests"))
        store.clear()
        assertNull(store.load())
        assertTrue(prefs.all.isEmpty())
    }

    @Test fun `unopenable_blob_reads_as_none_and_is_removed`() {
        prefs.edit().putString("desk.ticket.sealed.v1", "not-a-sealed-ticket").commit()
        assertNull(store.load())
        assertTrue(prefs.all.isEmpty())
    }

    @Test fun `to_string_redacts_the_token`() {
        val text = ticket.toString()
        assertFalse(text.contains("fake-pickup-token-for-tests"))
        assertTrue(text.contains("pickupToken=<redacted>"))
        assertTrue(text.contains("A1B2C3"))
    }
}
