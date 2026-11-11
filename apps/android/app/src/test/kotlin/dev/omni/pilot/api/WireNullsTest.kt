package dev.omni.pilot.api

import dev.omni.pilot.api.model.BranchInfoBody
import dev.omni.pilot.api.model.CardBody
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class WireNullsTest {
    @Test fun `a named optional field that is absent becomes an explicit null`() {
        val out = withNulls(CardBody(expected_version = 3), CardBody.serializer(), setOf("photo_media_id"))
        assertEquals(JsonNull, out["photo_media_id"])
        assertFalse(out.containsKey("background_media_id"))
        assertEquals("3", out["expected_version"]!!.jsonPrimitive.content)
    }

    @Test fun `a name that is already set keeps its value`() {
        val out = withNulls(CardBody(bio = "Hi", expected_version = 3), CardBody.serializer(), setOf("bio"))
        assertEquals("Hi", out["bio"]!!.jsonPrimitive.content)
    }

    @Test fun `an unknown name throws`() {
        try {
            withNulls(CardBody(expected_version = 3), CardBody.serializer(), setOf("photo"))
            fail("expected IllegalArgumentException")
        } catch (e: IllegalArgumentException) {
            assertTrue(e.message!!.contains("photo"))
        }
    }

    @Test fun `an empty set changes nothing and a required null field is sent when named`() {
        val body = BranchInfoBody("a", "b", null, null, null, 1)
        assertFalse(withNulls(body, BranchInfoBody.serializer(), emptySet()).containsKey("customer_service_phone_e164"))
        assertEquals(JsonNull, withNulls(body, BranchInfoBody.serializer(), setOf("customer_service_phone_e164"))["customer_service_phone_e164"])
    }
}
