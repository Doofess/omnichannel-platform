package dev.omni.pilot.api

import dev.omni.pilot.api.model.Appointment
import dev.omni.pilot.api.model.AppointmentColourSource
import dev.omni.pilot.api.model.Key
import dev.omni.pilot.ui.theme.Palette
import org.junit.Assert.assertEquals
import org.junit.Test

class ColourWireTest {
    private fun appointment(colour: String) = OmniJson.json.decodeFromString(
        Appointment.serializer(),
        """{"id":"a1","branch_id":"b1","member":{"id":"m1","display_name":"Dana"},"couple_id":null,"partner_member_id":null,
        |"partner_display_name":null,"provider":{"staff_id":"s1","display_name":"Noa","kind":"trainer"},
        |"type":{"id":"t1","name_he":"Session","name_en":"Session","color":"blue"},"colour":$colour,
        |"starts_at":"2026-11-02T07:00:00.000Z","ends_at":"2026-11-02T08:00:00.000Z","duration_minutes":60,"status":"confirmed",
        |"version":3,"history":false,"unfunded_legacy":false,"allowed_actions":["move","cancel"]}""".trimMargin().replace("\n", ""),
    )

    @Test fun `a trainee colour with an unknown key and an inherited one decodes and draws graphite`() {
        val c = appointment("""{"key":"plum","source":"trainee","inherited":"petrol"}""").colour
        assertEquals(AppointmentColourSource.TRAINEE, c.source)
        assertEquals(Key("plum"), c.key)
        assertEquals(Key.PETROL, c.inherited)
        assertEquals(Palette.swatch("graphite", false), Palette.swatch(c.key.value, false))
    }

    @Test fun `a couple colour decodes`() {
        val c = appointment("""{"key":"plum","source":"couple","inherited":"petrol"}""").colour
        assertEquals(AppointmentColourSource.COUPLE, c.source)
        assertEquals(Palette.swatch("graphite", false), Palette.swatch(c.key.value, false))
    }

    @Test fun `an unknown source decodes`() {
        val c = appointment("""{"key":"blue","source":"group"}""").colour
        assertEquals("group", c.source.value)
        assertEquals(null, c.inherited)
    }
}
