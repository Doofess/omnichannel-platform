package dev.omni.pilot.api

import dev.omni.pilot.api.model.Admission
import dev.omni.pilot.api.model.Me
import dev.omni.pilot.api.model.MeDeskVerificationState
import dev.omni.pilot.api.model.PermissionState
import dev.omni.pilot.api.model.Platform
import dev.omni.pilot.api.model.RegisterDeviceBody
import dev.omni.pilot.api.model.Transport
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ModelsTest {
    @Test fun `unknown enum value decodes to its string`() {
        val me = OmniJson.json.decodeFromString(Me.serializer(), MeFixtures.withAdmission("paused"))
        assertEquals("paused", me.branches.single().admission?.value)
        assertFalse(me.branches.single().admission == Admission.ADMITTED)
        val known = OmniJson.json.decodeFromString(Me.serializer(), MeFixtures.withAdmission("admitted"))
        assertEquals(Admission.ADMITTED, known.branches.single().admission)
    }

    @Test fun `unknown keys are ignored and absent optionals are null`() {
        val me = OmniJson.json.decodeFromString(
            Me.serializer(),
            """{"account_id":"a","account_version":1,"language":"he","profile_completion_required":false,"phone_verification_required":true,"branches":[],"capabilities":[],"passkey_enrollment_available":false,"future_field":{"x":1}}""",
        )
        assertNull(me.verified_phone_e164)
        assertNull(me.desk_verification)
    }

    @Test fun `the desk verification union decodes into one class with an open state`() {
        val json = MeFixtures.withAdmission("pending").replace(
            """"desk_verification":null""",
            """"desk_verification":{"state":"open","branch_id":"b1","phone_e164":"+972501234567","requested_at":"t","reference":"R1"}""",
        )
        val desk = OmniJson.json.decodeFromString(Me.serializer(), json).desk_verification
        assertNotNull(desk)
        assertEquals(MeDeskVerificationState.OPEN, desk!!.state)
        assertEquals("R1", desk.reference)
        assertNull(desk.decided_at)
    }

    @Test fun `a request omits absent optionals and never sends nulls`() {
        val body = RegisterDeviceBody(platform = Platform.android, transport = Transport.fcm, token = "t".repeat(40), permission_state = PermissionState.granted)
        assertEquals(
            """{"platform":"android","transport":"fcm","token":"${"t".repeat(40)}","permission_state":"granted"}""",
            OmniJson.json.encodeToString(RegisterDeviceBody.serializer(), body),
        )
    }

    @Test fun `secrets do not appear in toString`() {
        val body = RegisterDeviceBody(platform = Platform.android, transport = Transport.fcm, token = "super-secret-token", permission_state = PermissionState.granted)
        assertFalse(body.toString().contains("super-secret-token"))
        assertTrue(body.toString().contains("redacted"))
    }
}
