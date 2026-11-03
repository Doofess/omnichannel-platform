package dev.omni.pilot.api

import dev.omni.pilot.api.model.Admission
import dev.omni.pilot.api.model.CoupleResult
import dev.omni.pilot.api.model.LinkCoupleBody
import dev.omni.pilot.api.model.DurationBody
import dev.omni.pilot.api.model.Me
import dev.omni.pilot.api.model.MeDeskVerificationState
import dev.omni.pilot.api.model.Package
import dev.omni.pilot.api.model.PackageKind
import dev.omni.pilot.api.model.PermissionState
import dev.omni.pilot.api.model.Platform
import dev.omni.pilot.api.model.RegisterDeviceBody
import dev.omni.pilot.api.model.StandingSeriesState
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

    @Test fun `a tuple reads as a list and an object union as one class`() {
        val ids = OmniJson.json.encodeToString(LinkCoupleBody.serializer(), LinkCoupleBody(member_ids = listOf("m1", "m2"), expected_member_versions = listOf(3, 4)))
        assertEquals("""{"member_ids":["m1","m2"],"expected_member_versions":[3,4]}""", ids)
        val result = OmniJson.json.decodeFromString(
            CoupleResult.serializer(),
            """{"couple":{"id":"c1","member_a":{"member_id":"m1","display_name":"A"},"member_b":{"member_id":"m2","display_name":"B"},"linked_at":"t","unlinked_at":null,"version":1},"members":[${member("m1")},${member("m2")}]}""",
        )
        assertEquals(listOf("m1", "m2"), result.members.map { it.id })
        assertEquals("A", result.couple.member_a.display_name)
    }

    private fun packageJson(kind: String) =
        """{"id":"p","member_id":"m","count":1,"used":0,"remaining":1,"expires_on":null,"expired_now":false,"price_per_workout_minor":null,"kind":"$kind","couple_purchase_id":null,"purchased_at":null,"version":1}"""

    @Test fun `an unknown package kind decodes to its string and keeps the package`() {
        val pkg = OmniJson.json.decodeFromString(Package.serializer(), packageJson("family"))
        assertEquals("family", pkg.kind.value)
        assertFalse(pkg.kind == PackageKind.PERSONAL)
        assertEquals(1, pkg.remaining)
        // It encodes back to the same text, so a value the app passes on is not lost.
        assertTrue(OmniJson.json.encodeToString(Package.serializer(), pkg).contains("\"kind\":\"family\""))
    }

    @Test fun `a known package kind and an open series state decode to their constants`() {
        val pkg = OmniJson.json.decodeFromString(
            Package.serializer(),
            """{"id":"p","member_id":"m","count":1,"used":0,"remaining":1,"expires_on":null,"expired_now":false,"price_per_workout_minor":null,"kind":"counselling","couple_purchase_id":null,"purchased_at":null,"version":1}""",
        )
        assertEquals(PackageKind.COUNSELLING, pkg.kind)
        assertEquals("paused", StandingSeriesState("paused").value)
        assertFalse(StandingSeriesState("paused") == StandingSeriesState.ACTIVE)
    }

    @Test fun `DurationBody encodes without a null overlap token`() {
        val json = OmniJson.json.encodeToString(
            DurationBody.serializer(),
            DurationBody(duration_minutes = 45, expected_version = 3, confirmed = true, reason = "longer"),
        )
        assertFalse(json.contains("overlap_confirmation"))
        assertFalse(json.contains("null"))
        assertTrue(json.contains("\"duration_minutes\":45"))
    }

    private fun member(id: String) =
        """{"id":"$id","branch_id":"b","display_name":"D","form_of_address":null,"phone_e164":"+972501234567","active":true,"membership_expires_on":null,"membership_current":true,"bookable":true,"admission_state":"registered","assigned_trainer":null,"credit":null,"couples_credit":null,"counselling_credit":null,"assigned_consultant":null,"couple_id":null,"partner":{"member_id":"m9","display_name":"P"},"version":1}"""
}
