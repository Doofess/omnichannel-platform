package dev.omni.pilot.onboarding

import android.content.SharedPreferences
import android.util.Base64
import dev.omni.pilot.auth.SecretBox
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/**
 * An open desk sign-in request. The server shows [pickupToken] once and keeps only its digest, so a process that dies
 * must find it again: the ticket lives in sealed prefs ([DeskTicketStore]). The token is a credential for the sign-in,
 * so it never reaches `toString`, a log or an error text.
 */
@Serializable
data class DeskTicket(val pickupToken: String, val reference: String, val phone: String, val expiresAt: String) {
    override fun toString(): String = "DeskTicket(pickupToken=<redacted>, reference=$reference, phone=$phone, expiresAt=$expiresAt)"
}

/**
 * The open desk ticket, sealed by a [SecretBox] before it reaches [prefs] (the `omni.desk` file). A blob that cannot be
 * opened reads as no ticket and is removed. Writes use `commit()`, so the ticket is on disk before the screen shows it.
 */
class DeskTicketStore(private val prefs: SharedPreferences, private val box: SecretBox) {
    private val json = Json { ignoreUnknownKeys = true }

    fun load(): DeskTicket? {
        val text = prefs.getString(KEY, null) ?: return null
        return try {
            val plain = box.open(Base64.decode(text, Base64.NO_WRAP))
            json.decodeFromString(DeskTicket.serializer(), String(plain, Charsets.UTF_8))
        } catch (_: Exception) {
            clear()
            null
        }
    }

    fun save(ticket: DeskTicket) {
        val sealed = box.seal(json.encodeToString(DeskTicket.serializer(), ticket).toByteArray(Charsets.UTF_8))
        prefs.edit().putString(KEY, Base64.encodeToString(sealed, Base64.NO_WRAP)).commit()
    }

    fun clear() {
        prefs.edit().remove(KEY).commit()
    }

    private companion object {
        const val KEY = "desk.ticket.sealed.v1"
    }
}
