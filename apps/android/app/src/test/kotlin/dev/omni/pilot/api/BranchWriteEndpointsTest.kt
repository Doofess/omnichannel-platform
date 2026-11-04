package dev.omni.pilot.api

import dev.omni.pilot.api.model.BranchGalleryBody
import dev.omni.pilot.api.model.BranchInfoBody
import dev.omni.pilot.api.model.BranchLocationBody
import dev.omni.pilot.api.model.BranchLocationBodyLocation
import dev.omni.pilot.api.model.CardBody
import dev.omni.pilot.api.model.CertificateBody
import dev.omni.pilot.api.model.CertificateDeleteBody
import dev.omni.pilot.api.model.CertificatePatchBody
import dev.omni.pilot.api.model.ContentType
import dev.omni.pilot.api.model.Purpose
import dev.omni.pilot.api.model.Target
import dev.omni.pilot.api.model.UploadBody
import dev.omni.pilot.api.model.VisibilityBody
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.testing.FakeApi
import dev.omni.pilot.testing.Recorded
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class BranchWriteEndpointsTest {
    private val fake = FakeApi()
    private val branch = "b1"
    private val key = Mutation("k".repeat(32))
    private val cardPath = "/branches/$branch/staff/s1/card"
    private val gid = "11111111-1111-4111-8111-111111111111"

    private fun media(id: String, type: String = "image/jpeg") =
        """{"media_id":"$id","url":"https://files.example/$id?sig=x","expires_at":"2026-11-04T10:15:00.000Z","content_type":"$type","byte_size":1234}"""

    private val certificate =
        """{"id":"c1","title":"Level 1","file":${media("f1", "application/pdf")},"preview":${media("p1")},"position":1,"version":1}"""
    private val card =
        """{"staff_id":"s1","display_name":"Noa","roles":["trainer"],"bio":null,"photo":null,"background":null,"certificates":[$certificate],
        |"social_links":[],"phone":null,"version":4,"media_complete":true}""".trimMargin().replace("\n", "")
    private val branchJson =
        """{"branch_id":"b1","name_he":"x","name_en":"y","address_he":"a","address_en":"b","location":null,"map_links":null,
        |"phones":{"reception":null,"customer_service":null,"whatsapp":null},"whatsapp_url":null,"background":null,"gallery":[],
        |"hours":{"timezone":"Asia/Jerusalem","days":[]},"version":2}""".trimMargin().replace("\n", "")

    private fun last(method: String, path: String) = fake.requestsTo(method, path).single()

    private fun assertHeaders(r: Recorded, role: String) {
        assertEquals(role, r.headers["x-acting-role"])
        assertEquals("k".repeat(32), r.headers["idempotency-key"])
        assertTrue(r.headers["authorization"]!!.startsWith("Bearer "))
    }

    @Test fun `reserveUpload posts the body and parses the 201`() = runBlocking {
        fake.on(
            "POST",
            "/branches/$branch/media-uploads",
            Answer.Reply(201, """{"data":{"media_id":"m1","upload_url":"http://127.0.0.1:54321/storage/v1/object/upload/sign/x?token=t","expires_at":"2026-11-04T10:15:00.000Z"},"request_id":"r"}"""),
        )
        val out = fake.api.reserveUpload(branch, ActingRole.trainer, UploadBody(Purpose.staff_photo, ContentType.IMAGE_JPEG, 1234), key)
        assertEquals("m1", out.media_id)
        val r = last("POST", "/branches/$branch/media-uploads")
        assertHeaders(r, "trainer")
        assertEquals("""{"purpose":"staff_photo","content_type":"image/jpeg","byte_size":1234}""", r.body)
    }

    @Test fun `saveCard sends an explicit null only for the named field`() = runBlocking {
        fake.on("PATCH", cardPath, Answer.ok("""{"card":$card}"""))
        val out = fake.api.saveCard(branch, "s1", ActingRole.trainer, CardBody(expected_version = 3), setOf("photo_media_id"), key)
        assertEquals(4, out.version)
        val r = last("PATCH", cardPath)
        assertHeaders(r, "trainer")
        assertTrue(r.body, r.body.contains("\"photo_media_id\":null"))
        assertFalse(r.body, r.body.contains("background_media_id"))
        assertFalse(r.body, r.body.contains("\"bio\""))
    }

    @Test fun `saveCard with no nulls and a set photo sends the id`() = runBlocking {
        fake.on("PATCH", cardPath, Answer.ok("""{"card":$card}"""))
        fake.api.saveCard(branch, "s1", ActingRole.manager, CardBody(photo_media_id = gid, expected_version = 3, reason = "fix"), emptySet(), key)
        val body = last("PATCH", cardPath).body
        assertTrue(body, body.contains("\"photo_media_id\":\"$gid\""))
        assertTrue(body, body.contains("\"reason\":\"fix\""))
    }

    @Test fun `addCertificate returns the card of the 201`() = runBlocking {
        fake.on("POST", "$cardPath/certificates", Answer.Reply(201, """{"data":{"certificate":$certificate,"card":$card},"request_id":"r"}"""))
        val out = fake.api.addCertificate(branch, "s1", ActingRole.trainer, CertificateBody("Level 1", gid, gid), key)
        assertEquals("s1", out.staff_id)
        assertEquals(1, out.certificates.size)
        assertHeaders(last("POST", "$cardPath/certificates"), "trainer")
    }

    @Test fun `patchCertificate uses PATCH on the certificate path`() = runBlocking {
        fake.on("PATCH", "$cardPath/certificates/c1", Answer.ok("""{"card":$card}"""))
        fake.api.patchCertificate(branch, "s1", "c1", ActingRole.consultant, CertificatePatchBody(title = "New", expected_version = 1), key)
        val r = last("PATCH", "$cardPath/certificates/c1")
        assertHeaders(r, "consultant")
        assertEquals("""{"title":"New","expected_version":1}""", r.body)
    }

    @Test fun `removeCertificate posts to remove`() = runBlocking {
        fake.on("POST", "$cardPath/certificates/c1/remove", Answer.ok("""{"card":$card}"""))
        fake.api.removeCertificate(branch, "s1", "c1", ActingRole.manager, CertificateDeleteBody(expected_version = 1, reason = "dup"), key)
        val r = last("POST", "$cardPath/certificates/c1/remove")
        assertHeaders(r, "manager")
        assertEquals("""{"expected_version":1,"reason":"dup"}""", r.body)
    }

    @Test fun `cardVisibility sends certificate_id for a certificate and omits it for the card`() = runBlocking {
        fake.on("POST", "$cardPath/visibility", Answer.ok("""{"card":$card}"""), Answer.ok("""{"card":$card}"""))
        fake.api.cardVisibility(branch, "s1", ActingRole.manager, VisibilityBody(Target.certificate, gid, true, "why", 1), key)
        fake.api.cardVisibility(branch, "s1", ActingRole.manager, VisibilityBody(Target.card, null, false, "why", 4), key)
        val (a, b) = fake.requestsTo("POST", "$cardPath/visibility")
        assertHeaders(a, "manager")
        assertTrue(a.body, a.body.contains("\"certificate_id\":\"$gid\""))
        assertTrue(a.body, a.body.contains("\"target\":\"certificate\""))
        assertFalse(b.body, b.body.contains("certificate_id"))
    }

    @Test fun `saveBranchInfo always sends the three phones and omits the background by default`() = runBlocking {
        fake.on("PUT", "/branches/$branch/branch-info", Answer.ok("""{"branch":$branchJson}"""))
        val out = fake.api.saveBranchInfo(branch, ActingRole.manager, BranchInfoBody("a", "b", null, "+972501234567", null, null, 1), false, key)
        assertEquals(2, out.version)
        val r = last("PUT", "/branches/$branch/branch-info")
        assertHeaders(r, "manager")
        assertTrue(r.body, r.body.contains("\"reception_phone_e164\":null"))
        assertTrue(r.body, r.body.contains("\"customer_service_phone_e164\":\"+972501234567\""))
        assertTrue(r.body, r.body.contains("\"whatsapp_phone_e164\":null"))
        assertFalse(r.body, r.body.contains("background_media_id"))
    }

    @Test fun `saveBranchInfo with clearBackground sends a null background`() = runBlocking {
        fake.on("PUT", "/branches/$branch/branch-info", Answer.ok("""{"branch":$branchJson}"""))
        fake.api.saveBranchInfo(branch, ActingRole.manager, BranchInfoBody("a", "b", null, null, "+972501234567", null, 1), true, key)
        val body = last("PUT", "/branches/$branch/branch-info").body
        assertTrue(body, body.contains("\"background_media_id\":null"))
    }

    @Test fun `saveBranchLocation sends location null to clear the pin`() = runBlocking {
        fake.on("PUT", "/branches/$branch/branch-info/location", Answer.ok("""{"branch":$branchJson}"""), Answer.ok("""{"branch":$branchJson}"""))
        fake.api.saveBranchLocation(branch, ActingRole.manager, BranchLocationBody(null, 2), key)
        fake.api.saveBranchLocation(branch, ActingRole.manager, BranchLocationBody(BranchLocationBodyLocation(32.0853, 34.7818), 2), key)
        val (a, b) = fake.requestsTo("PUT", "/branches/$branch/branch-info/location")
        assertTrue(a.body, a.body.contains("\"location\":null"))
        assertTrue(a.body, a.body.contains("\"expected_version\":2"))
        assertTrue(b.body, b.body.contains("\"location\":{\"lat\":32.0853,\"lng\":34.7818}"))
    }

    @Test fun `saveBranchGallery puts the ids in order`() = runBlocking {
        fake.on("PUT", "/branches/$branch/branch-info/gallery", Answer.ok("""{"branch":$branchJson}"""))
        fake.api.saveBranchGallery(branch, ActingRole.manager, BranchGalleryBody(listOf("g2", "g1"), 2), key)
        assertEquals("""{"media_ids":["g2","g1"],"expected_version":2}""", last("PUT", "/branches/$branch/branch-info/gallery").body)
    }

    @Test fun `a 409 VERSION_CONFLICT carries the current version`() = runBlocking {
        fake.on("PATCH", cardPath, Answer.problem(409, "VERSION_CONFLICT", "\"current_version\":7"))
        try {
            fake.api.saveCard(branch, "s1", ActingRole.trainer, CardBody(expected_version = 3), emptySet(), key)
            fail("expected ApiProblem")
        } catch (p: ApiProblem) {
            assertEquals("VERSION_CONFLICT", p.code)
            assertEquals(409, p.status)
            assertEquals(7, p.currentVersion)
        }
    }
}
