package dev.omni.pilot.branch.edit

import dev.omni.pilot.branch.edit.BranchEditFixtures.INFO
import dev.omni.pilot.branch.edit.BranchEditFixtures.READ
import dev.omni.pilot.branch.edit.BranchEditFixtures.answer
import dev.omni.pilot.branch.edit.BranchEditFixtures.info
import dev.omni.pilot.branch.edit.EditFixtures.body
import dev.omni.pilot.branch.edit.EditFixtures.waitFor
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.upload.CropShape
import dev.omni.pilot.upload.PhotoPurpose
import dev.omni.pilot.upload.cropShape
import java.util.concurrent.CountDownLatch
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35])
class BranchInfoEditModelTest {
    private lateinit var h: EditHarness
    private lateinit var kit: BranchKit

    @Before fun start() {
        h = EditHarness()
        kit = BranchKit(h)
    }

    @After fun stop() { h.close() }

    private val put get() = h.fake.requestsTo("PUT", INFO)

    // The wire ------------------------------------------------------------------------------------------------------

    @Test fun `load starts the draft from the branch`() {
        val m = kit.loadedInfo()
        val s = m.state.value
        assertEquals("רחוב הבדיקה 1", s.draft.addressHe)
        assertEquals("1 Test St", s.draft.addressEn)
        assertEquals("+97238888888", s.draft.service)
        assertEquals("+972501234567", s.draft.whatsapp)
        assertEquals(PictureSlot.Keep, s.draft.background)
        assertFalse(s.mediaLocked)
        assertFalse(s.hasChanges())
    }

    @Test fun `a local WhatsApp number is sent as E164, an empty customer service as an explicit null, and no reception key`() {
        val m = kit.loadedInfo()
        h.fake.on("PUT", INFO, answer(info(version = 2)))
        m.setPhone(BranchPhone.Whatsapp, "050-1234567")
        m.setPhone(BranchPhone.Service, "")
        m.saveAndWait()
        val sent = body(put.single())
        assertFalse("D411: the reception number is not sent", sent.containsKey("reception_phone_e164"))
        assertEquals(JsonNull, sent["customer_service_phone_e164"])
        assertTrue("the key is present, not dropped", sent.containsKey("customer_service_phone_e164"))
        assertEquals(JsonPrimitive("+972501234567"), sent["whatsapp_phone_e164"])
        assertEquals(JsonPrimitive("רחוב הבדיקה 1"), sent["address_he"])
        assertEquals(JsonPrimitive(1), sent["expected_version"])
        assertFalse("an untouched background sends no key", sent.containsKey("background_media_id"))
        assertTrue(put.single().body.contains("\"customer_service_phone_e164\":null"))
        assertEquals(2, kit.saved.single().version)
        assertEquals(K.BRANCH_EDIT_SAVED, dev.omni.pilot.ui.Feedback.message.value)
        assertTrue(m.state.value.done)
    }

    // Validation ----------------------------------------------------------------------------------------------------

    @Test fun `an empty WhatsApp number shows phoneInvalid and sends nothing`() {
        val m = kit.loadedInfo()
        m.setPhone(BranchPhone.Whatsapp, "  ")
        m.saveAndWait()
        assertTrue(put.isEmpty())
        assertEquals(setOf(BranchPhone.Whatsapp), m.state.value.invalidPhones)
        m.setPhone(BranchPhone.Whatsapp, "050-1234567")
        assertTrue("editing the field clears its mark", m.state.value.invalidPhones.isEmpty())
    }

    @Test fun `a customer service number of 12 shows phoneInvalid and sends nothing`() {
        val m = kit.loadedInfo()
        m.setPhone(BranchPhone.Service, "12")
        m.saveAndWait()
        assertTrue(put.isEmpty())
        assertEquals(setOf(BranchPhone.Service), m.state.value.invalidPhones)
    }

    @Test fun `an address of 301 characters is refused and not cut`() {
        val m = kit.loadedInfo()
        m.setAddressHe("א".repeat(301))
        assertEquals(301, m.state.value.draft.addressHe.length)
        assertFalse(m.state.value.addressesOk())
        m.saveAndWait()
        assertTrue(put.isEmpty())
        m.setAddressHe("א".repeat(300))
        assertTrue(m.state.value.addressesOk())
        m.setAddressHe("   ")
        assertFalse("an empty address is refused too", m.state.value.addressesOk())
    }

    // The background ------------------------------------------------------------------------------------------------

    @Test fun `a removed background sends null`() {
        val m = kit.loadedInfo()
        h.fake.on("PUT", INFO, answer(info(version = 2, background = false)))
        m.removeBackground()
        assertEquals(PictureSlot.Remove, m.state.value.draft.background)
        m.saveAndWait()
        val sent = body(put.single())
        assertEquals(JsonNull, sent["background_media_id"])
        assertTrue(sent.containsKey("background_media_id"))
    }

    @Test fun `a new background uses the branch_background purpose with the wide crop, uploads once and is sent by id`() {
        val m = kit.loadedInfo()
        h.fake.on("PUT", INFO, answer(info(version = 2)))
        h.okPut()
        m.picked(SLOT_BACKGROUND, h.gallery())
        waitFor(what = "the crop") { m.state.value.pick.cropping != null }
        val crop = m.state.value.pick.cropping!!
        assertEquals(PhotoPurpose.BranchBackground, crop.purpose)
        assertEquals(CropShape.Wide, crop.purpose.cropShape)
        m.cropApplied(null)
        waitFor(what = "the prepared picture") { !m.state.value.pick.preparing }
        assertEquals("branch_background", (m.state.value.draft.background as PictureSlot.New).file.purpose)
        m.saveAndWait()
        assertEquals(1, h.reserved.get())
        val reservation = body(h.fake.requestsTo("POST", "/branches/b1/media-uploads").single())
        assertEquals(JsonPrimitive("branch_background"), reservation["purpose"])
        assertEquals(JsonPrimitive("m1"), body(put.single())["background_media_id"])
        assertTrue("the temp files are gone after a save", h.leftovers().isEmpty())
    }

    // Conflicts and retries -----------------------------------------------------------------------------------------

    @Test fun `VERSION_CONFLICT keeps the changed fields, takes the rest from the newer branch and sends its version next`() {
        val m = kit.loadedInfo()
        h.fake.on("PUT", INFO, Answer.problem(409, "VERSION_CONFLICT"), answer(info(version = 3)))
        // The read after the conflict.
        h.fake.on("GET", READ, answer(info(version = 2, addressHe = "כתובת חדשה", whatsapp = "+972509999999", addressEn = "Newer St")))
        m.setAddressEn("My St")
        m.saveAndWait()
        waitFor(what = "the conflict read") { m.state.value.info?.version == 2 }
        val s = m.state.value
        assertEquals("VERSION_CONFLICT", s.error)
        assertEquals("the user's field stays", "My St", s.draft.addressEn)
        assertEquals("a field the user did not touch follows the newer branch", "כתובת חדשה", s.draft.addressHe)
        assertEquals("+972509999999", s.draft.whatsapp)
        assertFalse(s.done)

        m.saveAndWait()
        val second = body(put.last())
        assertEquals(JsonPrimitive(2), second["expected_version"])
        assertEquals(JsonPrimitive("My St"), second["address_en"])
        assertEquals(JsonPrimitive("כתובת חדשה"), second["address_he"])
        assertEquals(JsonPrimitive("+972509999999"), second["whatsapp_phone_e164"])
        assertTrue(m.state.value.done)
    }

    @Test fun `a reload under a change keeps the old version so the save meets the conflict, then sends the new one`() {
        val m = kit.loadedInfo(info(version = 3))
        h.fake.on("GET", READ, answer(info(version = 4, addressEn = "Newer St")))
        h.fake.on("PUT", INFO, Answer.problem(409, "VERSION_CONFLICT"), answer(info(version = 5)))
        m.setAddressHe("Mine He")
        runBlocking { m.load() }
        assertEquals("the untouched field follows the newer branch", "Newer St", m.state.value.draft.addressEn)
        assertEquals(3, m.state.value.info!!.version)
        m.saveAndWait()
        assertEquals(JsonPrimitive(3), body(put[0])["expected_version"])
        waitFor(what = "the conflict read") { m.state.value.info?.version == 4 }
        assertEquals("VERSION_CONFLICT", m.state.value.error)
        assertEquals("Mine He", m.state.value.draft.addressHe)
        m.saveAndWait()
        assertEquals(JsonPrimitive(4), body(put.last())["expected_version"])
        assertTrue(m.state.value.done)
    }

    // A save made by the gallery or location editor opened over this one (D413) ------------------------------------

    @Test fun `after the gallery editor saved, a Save from the edit screen sends the new version and keeps the typed text`() {
        val m = kit.loadedInfo(info(version = 1))
        h.fake.on("PUT", INFO, answer(info(version = 3)))
        m.setAddressEn("Typed St")
        m.adopt(info(version = 2, gallery = listOf("e1", "e2", "e3")))
        assertEquals(2, m.state.value.info!!.version)
        assertEquals("the typed text stays", "Typed St", m.state.value.draft.addressEn)
        assertTrue(m.state.value.hasChanges())
        m.saveAndWait()
        assertEquals(JsonPrimitive(2), body(put.single())["expected_version"])
        assertEquals(JsonPrimitive("Typed St"), body(put.single())["address_en"])
        assertNull(m.state.value.error)
        assertTrue(m.state.value.done)
    }

    @Test fun `the screen reads the branch again when it returns and the adopted version stays`() {
        val m = kit.loadedInfo(info(version = 1))
        h.fake.on("GET", READ, answer(info(version = 2)))
        h.fake.on("PUT", INFO, answer(info(version = 3)))
        m.setAddressEn("Typed St")
        m.adopt(info(version = 2))
        runBlocking { m.load() }
        assertEquals(2, m.state.value.info!!.version)
        m.saveAndWait()
        assertEquals(JsonPrimitive(2), body(put.single())["expected_version"])
        assertTrue(m.state.value.done)
    }

    @Test fun `a read that came first and kept the old version still gives way to the adopted one`() {
        val m = kit.loadedInfo(info(version = 1))
        h.fake.on("GET", READ, answer(info(version = 2)))
        h.fake.on("PUT", INFO, answer(info(version = 3)))
        m.setAddressEn("Typed St")
        runBlocking { m.load() }
        assertEquals("a read under a change keeps the version the user started from", 1, m.state.value.info!!.version)
        m.adopt(info(version = 2))
        assertEquals(2, m.state.value.info!!.version)
        m.saveAndWait()
        assertEquals(JsonPrimitive(2), body(put.single())["expected_version"])
        assertTrue(m.state.value.done)
    }

    @Test fun `an adopted branch that is not newer, or one adopted before the first read, changes nothing`() {
        val m = kit.loadedInfo(info(version = 2))
        m.setAddressEn("Typed St")
        m.adopt(info(version = 2, addressEn = "Other"))
        m.adopt(info(version = 1, addressEn = "Older"))
        assertEquals(2, m.state.value.info!!.version)
        assertEquals("Typed St", m.state.value.draft.addressEn)
        val early = kit.infoModel()
        early.adopt(info(version = 9))
        assertNull(early.state.value.info)
    }

    @Test fun `a prepared background keeps the old version through a locked read and the next complete one`() {
        val m = kit.loadedInfo(info(version = 3))
        h.fake.on("GET", READ, answer(info(version = 4, mediaComplete = false)), answer(info(version = 4)))
        h.fake.on("PUT", INFO, Answer.problem(409, "VERSION_CONFLICT"))
        h.okPut()
        m.pickAndKeep(h.gallery())
        runBlocking { m.load() }
        assertTrue(m.state.value.mediaLocked)
        runBlocking { m.load() }
        assertEquals("the prepared background is still the user's change", 3, m.state.value.info!!.version)
        m.saveAndWait()
        assertEquals(JsonPrimitive(3), body(put[0])["expected_version"])
    }

    @Test fun `a reload with no change takes the newer version`() {
        val m = kit.loadedInfo(info(version = 3))
        h.fake.on("GET", READ, answer(info(version = 4, addressEn = "Newer St")))
        h.fake.on("PUT", INFO, answer(info(version = 5)))
        runBlocking { m.load() }
        assertEquals(4, m.state.value.info!!.version)
        m.setAddressHe("Mine He")
        m.saveAndWait()
        assertEquals(JsonPrimitive(4), body(put.single())["expected_version"])
    }

    @Test fun `an upload failure then a retry reserves again for the failed file only`() {
        val m = kit.loadedInfo()
        h.fake.on("PUT", INFO, answer(info(version = 2)))
        h.failedPut()
        m.pickAndKeep(h.gallery())
        m.saveAndWait()
        assertEquals(K.MEDIA_UPLOAD_FAILED, m.state.value.error)
        assertEquals(1, h.reserved.get())
        assertTrue(put.isEmpty())
        h.okPut()
        m.saveAndWait()
        assertEquals(2, h.reserved.get())
        assertEquals(JsonPrimitive("m2"), body(put.single())["background_media_id"])
        assertTrue(m.state.value.done)
    }

    @Test fun `a lost answer to the PUT is resent with the same key and no new reservation`() {
        val m = kit.loadedInfo()
        h.fake.on("PUT", INFO, Answer.NetworkFailure, answer(info(version = 2)))
        h.okPut()
        m.pickAndKeep(h.gallery())
        m.saveAndWait()
        assertEquals(K.COMMON_NETWORK_ERROR, m.state.value.error)
        assertEquals(1, put.size)
        m.saveAndWait()
        assertEquals("no new reservation", 1, h.reserved.get())
        assertEquals(2, put.size)
        assertEquals(put[0].headers["idempotency-key"], put[1].headers["idempotency-key"])
        assertEquals(put[0].body, put[1].body)
        assertTrue(m.state.value.done)
    }

    // The media lock ------------------------------------------------------------------------------------------------

    @Test fun `media_complete false locks the background but the text still saves`() {
        val m = kit.loadedInfo(info(mediaComplete = false))
        assertTrue(m.state.value.mediaLocked)
        h.fake.on("PUT", INFO, answer(info(version = 2)))
        val capture = h.capture()
        m.picked(SLOT_BACKGROUND, capture)
        m.removeBackground()
        assertNull(m.state.value.pick.cropping)
        assertEquals(PictureSlot.Keep, m.state.value.draft.background)
        assertTrue("the dropped capture is deleted", h.leftovers().isEmpty())
        m.setAddressEn("Edited")
        m.saveAndWait()
        val sent = body(put.single())
        assertEquals(JsonPrimitive("Edited"), sent["address_en"])
        assertFalse(sent.containsKey("background_media_id"))
        assertEquals(0, h.reserved.get())
    }

    // Picks and temp files ------------------------------------------------------------------------------------------

    @Test fun `a picture chosen before the branch is loaded is held, replayed when it arrives, and a camera capture is dropped after its copy`() {
        h.fake.on("GET", READ, answer(info()))
        val m = kit.infoModel()
        val capture = h.capture()
        m.picked(SLOT_BACKGROUND, capture)
        assertEquals(1, h.capturesDir.listFiles().orEmpty().size)
        assertFalse(m.state.value.pick.preparing)
        assertNull(m.state.value.pick.cropping)
        runBlocking { m.load() }
        waitFor(what = "the crop") { m.state.value.pick.cropping != null }
        assertEquals(0, h.capturesDir.listFiles().orEmpty().size)
        m.cropCancelled()
        assertTrue(h.leftovers().isEmpty())
    }

    @Test fun `closing while a pick is held discards it, and nothing is replayed into a closed editor`() {
        val m = kit.infoModel()
        m.picked(SLOT_BACKGROUND, h.capture())
        assertEquals(1, h.capturesDir.listFiles().orEmpty().size)
        m.close()
        assertTrue(h.leftovers().isEmpty())
        h.fake.on("GET", READ, answer(info()))
        runBlocking { m.load() }
        Thread.sleep(100)
        assertNull(m.state.value.pick.cropping)
        assertTrue(h.leftovers().isEmpty())
    }

    @Test fun `close deletes the prepared file, the open crop and the captures`() {
        val m = kit.loadedInfo()
        m.pickAndKeep(h.capture())
        assertTrue(m.state.value.draft.background is PictureSlot.New)
        m.picked(SLOT_BACKGROUND, h.capture())
        waitFor(what = "the crop") { m.state.value.pick.cropping != null }
        assertFalse(h.leftovers().isEmpty())
        m.close()
        assertEquals(emptyList<String>(), h.leftovers())
        assertNull(m.state.value.pick.cropping)
    }

    @Test fun `closing in the middle of a copy leaves nothing behind`() {
        val m = kit.loadedInfo()
        val gate = CountDownLatch(1)
        h.gate = gate
        m.picked(SLOT_BACKGROUND, h.capture())
        waitFor(what = "the copy to start") { m.state.value.pick.preparing }
        m.close()
        gate.countDown()
        waitFor(what = "the pick to clean up") { h.leftovers().isEmpty() }
        Thread.sleep(200)
        assertEquals(emptyList<String>(), h.leftovers())
        assertNull(m.state.value.pick.cropping)
        assertNotNull(m.state.value.info)
    }

    @Test fun `a replaced background is deleted before the new one is shown`() {
        val m = kit.loadedInfo()
        m.pickAndKeep(h.gallery())
        val first = (m.state.value.draft.background as PictureSlot.New).file.file
        assertTrue(first.exists())
        m.picked(SLOT_BACKGROUND, h.gallery())
        waitFor(what = "the crop") { m.state.value.pick.cropping != null }
        m.cropApplied(null)
        waitFor(what = "the replacement") { (m.state.value.draft.background as? PictureSlot.New)?.file?.file != first }
        assertFalse("the replaced file is gone by the time the new picture shows", first.exists())
    }

    @Test fun `an unreadable pick shows its failure only after its copy is gone`() {
        val m = kit.loadedInfo()
        m.picked(SLOT_BACKGROUND, h.gallery(ByteArray(2000) { 7 }))
        waitFor(what = "the failure") { m.state.value.pick.error != null }
        assertEquals(K.MEDIA_UNREADABLE, m.state.value.pick.error)
        assertTrue("the copy is already deleted when the failure shows", h.leftovers().isEmpty())
        assertFalse(m.state.value.pick.preparing)
        assertNull(m.state.value.pick.cropping)
    }

    @Test fun `close twice is harmless`() {
        val m = kit.loadedInfo()
        m.close()
        m.close()
    }
}
