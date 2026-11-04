package dev.omni.pilot.branch.edit

import dev.omni.pilot.branch.edit.BranchEditFixtures.GALLERY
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
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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
class GalleryEditModelTest {
    private lateinit var h: EditHarness
    private lateinit var kit: BranchKit

    @Before fun start() {
        h = EditHarness()
        kit = BranchKit(h)
    }

    @After fun stop() { h.close() }

    private val put get() = h.fake.requestsTo("PUT", GALLERY)

    private fun ids(m: GalleryEditModel) = m.state.value.items.map { (it as? GalleryItem.Existing)?.ref?.media_id ?: "new" }

    private fun sentIds(i: Int = 0) = (body(put[i])["media_ids"] as JsonArray).map { (it as JsonPrimitive).content }

    @Test fun `onMediaExpired reads the branch at most once per 60 seconds and keeps the list`() = runBlocking {
        val m = kit.loadedGallery()
        m.onMediaExpired()
        m.onMediaExpired()
        assertEquals(2, h.fake.requestsTo("GET", READ).size)
        kit.now += 61_000
        m.onMediaExpired()
        assertEquals(3, h.fake.requestsTo("GET", READ).size)
        assertEquals(listOf("e1", "e2"), ids(m))
    }

    // The list ------------------------------------------------------------------------------------------------------

    @Test fun `load lists the stored pictures in order and nothing is changed`() {
        val m = kit.loadedGallery()
        assertEquals(listOf("e1", "e2"), ids(m))
        assertFalse(m.state.value.hasChanges())
        assertFalse(m.state.value.full)
    }

    @Test fun `a new photo moved earlier uploads once and the whole ordered list is sent with the version`() {
        val m = kit.loadedGallery()
        h.fake.on("PUT", GALLERY, answer(info(version = 2, gallery = listOf("e1", "m1", "e2"))))
        h.okPut()
        m.pickAndKeep(h.gallery())
        assertEquals(listOf("e1", "e2", "new"), ids(m))
        m.moveEarlier(2)
        assertEquals(listOf("e1", "new", "e2"), ids(m))
        m.saveAndWait()

        assertEquals(1, h.reserved.get())
        assertEquals(listOf("e1", "m1", "e2"), sentIds())
        assertEquals(JsonPrimitive(1), body(put.single())["expected_version"])
        assertEquals(listOf("e1", "m1", "e2"), m.state.value.items.map { it.key })
        assertEquals(2, kit.saved.single().version)
        assertEquals(K.BRANCH_EDIT_SAVED, dev.omni.pilot.ui.Feedback.message.value)
        assertTrue(m.state.value.done)
        assertTrue("the temp files are gone after a save", h.leftovers().isEmpty())
    }

    @Test fun `the gallery pick is a square crop under the branch_gallery purpose`() {
        val m = kit.loadedGallery()
        h.fake.on("PUT", GALLERY, answer(info(version = 2)))
        h.okPut()
        m.picked(SLOT_GALLERY, h.gallery())
        waitFor(what = "the crop") { m.state.value.pick.cropping != null }
        val purpose = m.state.value.pick.cropping!!.purpose
        assertEquals(PhotoPurpose.Gallery, purpose)
        assertEquals(CropShape.Square, purpose.cropShape)
        m.cropApplied(null)
        waitFor(what = "the item") { !m.state.value.pick.preparing }
        m.saveAndWait()
        val reservation = body(h.fake.requestsTo("POST", "/branches/b1/media-uploads").single())
        assertEquals(JsonPrimitive("branch_gallery"), reservation["purpose"])
    }

    @Test fun `earlier and later swap with the neighbour, the ends stay`() {
        val m = kit.loadedGallery(info(gallery = listOf("a", "b", "c")))
        m.moveEarlier(0)
        m.moveLater(2)
        assertEquals(listOf("a", "b", "c"), ids(m))
        m.moveLater(0)
        assertEquals(listOf("b", "a", "c"), ids(m))
        m.moveEarlier(2)
        assertEquals(listOf("b", "c", "a"), ids(m))
        assertTrue(m.state.value.hasChanges())
    }

    @Test fun `remove needs no confirmation, drops a new photo's files and saves the shorter list`() {
        val m = kit.loadedGallery()
        h.fake.on("PUT", GALLERY, answer(info(version = 2, gallery = listOf("e2"))))
        m.pickAndKeep(h.gallery())
        assertFalse(h.leftovers().isEmpty())
        m.remove(2)
        assertEquals(listOf("e1", "e2"), ids(m))
        assertTrue("the removed new photo's file is deleted", h.leftovers().isEmpty())
        m.remove(0)
        assertEquals(listOf("e2"), ids(m))
        m.saveAndWait()
        assertEquals(listOf("e2"), sentIds())
        assertEquals(0, h.reserved.get())
    }

    @Test fun `at eight photos the gallery is full and a pick is dropped`() {
        val m = kit.loadedGallery(info(gallery = List(8) { "e$it" }))
        assertTrue(m.state.value.full)
        m.picked(SLOT_GALLERY, h.capture())
        assertNull(m.state.value.pick.cropping)
        assertFalse(m.state.value.pick.preparing)
        assertTrue("the dropped capture is deleted", h.leftovers().isEmpty())
        m.remove(7)
        assertFalse(m.state.value.full)
    }

    // Retries -------------------------------------------------------------------------------------------------------

    @Test fun `a failure on the second of two new photos, then a retry, makes one new reservation`() {
        val m = kit.loadedGallery()
        h.fake.on("PUT", GALLERY, answer(info(version = 2)))
        h.okPut()
        h.failedPut()
        m.pickAndKeep(h.gallery())
        m.pickAndKeep(h.gallery())
        m.saveAndWait()
        assertEquals(K.MEDIA_UPLOAD_FAILED, m.state.value.error)
        assertEquals(2, h.reserved.get())
        assertTrue(put.isEmpty())

        h.okPut()
        m.saveAndWait()
        assertEquals("one new reservation, for the failed photo only", 3, h.reserved.get())
        assertEquals(listOf("e1", "e2", "m1", "m3"), sentIds())
        assertTrue(m.state.value.done)
    }

    @Test fun `a lost answer to the PUT is resent with the same key and body and no new reservation`() {
        val m = kit.loadedGallery()
        h.fake.on("PUT", GALLERY, Answer.NetworkFailure, answer(info(version = 2)))
        h.okPut()
        m.pickAndKeep(h.gallery())
        m.saveAndWait()
        assertEquals(K.COMMON_NETWORK_ERROR, m.state.value.error)
        m.saveAndWait()
        assertEquals(1, h.reserved.get())
        assertEquals(2, put.size)
        assertEquals(put[0].headers["idempotency-key"], put[1].headers["idempotency-key"])
        assertEquals(put[0].body, put[1].body)
        assertTrue(m.state.value.done)
    }

    // Conflicts -----------------------------------------------------------------------------------------------------

    @Test fun `VERSION_CONFLICT keeps the user's list as one field, refreshes the stored links and sends the new version`() {
        val m = kit.loadedGallery()
        h.fake.on("PUT", GALLERY, Answer.problem(409, "VERSION_CONFLICT"), answer(info(version = 3)))
        h.fake.on("GET", READ, answer(info(version = 2, gallery = listOf("e1", "e2", "e3"))))
        m.moveLater(0)
        m.saveAndWait()
        waitFor(what = "the conflict read") { m.state.value.info?.version == 2 }
        assertEquals("VERSION_CONFLICT", m.state.value.error)
        assertEquals("the user's order stays", listOf("e2", "e1"), ids(m))
        assertFalse(m.state.value.done)
        m.saveAndWait()
        assertEquals(JsonPrimitive(2), body(put.last())["expected_version"])
        assertEquals(listOf("e2", "e1"), sentIds(1))
        assertTrue(m.state.value.done)
    }

    @Test fun `a reload under a change keeps the old version and the list, then the conflict path takes the new one`() {
        val m = kit.loadedGallery(info(version = 3))
        h.fake.on("GET", READ, answer(info(version = 4, gallery = listOf("e1", "e2", "e3"))))
        h.fake.on("PUT", GALLERY, Answer.problem(409, "VERSION_CONFLICT"), answer(info(version = 5)))
        m.moveLater(0)
        runBlocking { m.load() }
        assertEquals(listOf("e2", "e1"), ids(m))
        assertEquals(3, m.state.value.info!!.version)
        m.saveAndWait()
        assertEquals(JsonPrimitive(3), body(put[0])["expected_version"])
        waitFor(what = "the conflict read") { m.state.value.info?.version == 4 }
        assertEquals("VERSION_CONFLICT", m.state.value.error)
        assertEquals(listOf("e2", "e1"), ids(m))
        m.saveAndWait()
        assertEquals(JsonPrimitive(4), body(put.last())["expected_version"])
        assertTrue(m.state.value.done)
    }

    @Test fun `a reload under a change refreshes the stored pictures signed links`() {
        val m = kit.loadedGallery(info(version = 3))
        val newer = info(version = 4, gallery = listOf("e1", "e2", "e3"))
        h.fake.on("GET", READ, answer(newer.copy(gallery = newer.gallery.map { it.copy(url = it.url + "?fresh") })))
        m.moveLater(0)
        runBlocking { m.load() }
        val urls = m.state.value.items.map { (it as GalleryItem.Existing).ref.url }
        assertEquals(listOf("https://x.test/e2?fresh", "https://x.test/e1?fresh"), urls)
    }

    @Test fun `a reload with no change takes the newer version`() {
        val m = kit.loadedGallery(info(version = 3))
        h.fake.on("GET", READ, answer(info(version = 4, gallery = listOf("e1", "e2", "e3"))))
        h.fake.on("PUT", GALLERY, answer(info(version = 5)))
        runBlocking { m.load() }
        assertEquals(4, m.state.value.info!!.version)
        m.moveLater(0)
        m.saveAndWait()
        assertEquals(JsonPrimitive(4), body(put.single())["expected_version"])
    }

    @Test fun `the conflict rebase drops a stored picture the newer branch lacks and keeps a new one`() {
        val m = kit.loadedGallery(info(version = 3))
        h.fake.on("GET", READ, answer(info(version = 4, gallery = listOf("e1"))))
        h.fake.on("PUT", GALLERY, Answer.problem(409, "VERSION_CONFLICT"), answer(info(version = 5)))
        h.okPut()
        m.pickAndKeep(h.gallery())
        m.saveAndWait()
        waitFor(what = "the conflict read") { m.state.value.info?.version == 4 }
        assertEquals(listOf("e1", "new"), ids(m))
    }

    @Test fun `a conflict read that could not sign every picture keeps the stored pictures it left out`() {
        val m = kit.loadedGallery(info(version = 3))
        // media_complete false: the server leaves out the pictures it could not sign; they were not removed
        h.fake.on("GET", READ, answer(info(version = 4, gallery = emptyList(), mediaComplete = false)))
        h.fake.on("PUT", GALLERY, Answer.problem(409, "VERSION_CONFLICT"))
        h.okPut()
        m.pickAndKeep(h.gallery())
        m.saveAndWait()
        waitFor(what = "the conflict read") { m.state.value.info?.version == 4 }
        assertEquals(listOf("e1", "e2", "new"), ids(m))
        assertTrue(m.state.value.mediaLocked)
    }

    @Test fun `a complete reload of the version the draft holds drops a stored picture it no longer has`() {
        val m = kit.loadedGallery(info(version = 3))
        h.fake.on(
            "GET", READ,
            answer(info(version = 4, gallery = emptyList(), mediaComplete = false)),
            answer(info(version = 4, gallery = listOf("e1"))),
        )
        h.fake.on("PUT", GALLERY, Answer.problem(409, "VERSION_CONFLICT"))
        h.okPut()
        m.pickAndKeep(h.gallery())
        m.saveAndWait()
        waitFor(what = "the conflict read") { m.state.value.info?.version == 4 }
        runBlocking { m.load() }
        assertEquals("version 4 already counts e2's removal, so the draft drops it", listOf("e1", "new"), ids(m))
        assertEquals(4, m.state.value.info!!.version)
    }

    @Test fun `a reload under a change keeps a stored picture the newer branch lacks`() {
        val m = kit.loadedGallery(info(version = 3))
        h.fake.on("GET", READ, answer(info(version = 4, gallery = listOf("e1"))))
        m.moveLater(0)
        runBlocking { m.load() }
        assertEquals(listOf("e2", "e1"), ids(m))
    }

    @Test fun `a second read with no change by the user takes the newer list`() {
        val m = kit.loadedGallery()
        h.fake.on("GET", READ, answer(info(version = 2, gallery = listOf("e1", "e2", "e3"))))
        runBlocking { m.load() }
        assertEquals(listOf("e1", "e2", "e3"), ids(m))
        assertEquals(2, m.state.value.info?.version)
        assertFalse(m.state.value.hasChanges())
    }

    // The media lock ------------------------------------------------------------------------------------------------

    @Test fun `media_complete false locks the whole editor`() {
        val m = kit.loadedGallery(info(mediaComplete = false))
        assertTrue(m.state.value.mediaLocked)
        val capture = h.capture()
        m.picked(SLOT_GALLERY, capture)
        m.moveLater(0)
        m.remove(1)
        assertEquals(listOf("e1", "e2"), ids(m))
        assertNull(m.state.value.pick.cropping)
        assertTrue("the dropped capture is deleted", h.leftovers().isEmpty())
        m.saveAndWait()
        assertTrue(put.isEmpty())
    }

    // Picks and temp files ------------------------------------------------------------------------------------------

    @Test fun `a photo chosen before the branch is loaded is held and replayed when it arrives`() {
        h.fake.on("GET", READ, answer(info()))
        val m = kit.galleryModel()
        m.picked(SLOT_GALLERY, h.capture())
        assertEquals(1, h.capturesDir.listFiles().orEmpty().size)
        assertFalse(m.state.value.pick.preparing)
        runBlocking { m.load() }
        waitFor(what = "the crop") { m.state.value.pick.cropping != null }
        assertEquals(0, h.capturesDir.listFiles().orEmpty().size)
        m.cropCancelled()
        assertTrue(h.leftovers().isEmpty())
    }

    @Test fun `closing while a pick is held discards it`() {
        val m = kit.galleryModel()
        m.picked(SLOT_GALLERY, h.capture())
        m.close()
        assertTrue(h.leftovers().isEmpty())
        h.fake.on("GET", READ, answer(info()))
        runBlocking { m.load() }
        Thread.sleep(100)
        assertNull(m.state.value.pick.cropping)
        assertTrue(h.leftovers().isEmpty())
    }

    @Test fun `close deletes every added photo, the open crop and the captures`() {
        val m = kit.loadedGallery()
        m.pickAndKeep(h.capture())
        m.pickAndKeep(h.gallery())
        m.picked(SLOT_GALLERY, h.capture())
        waitFor(what = "the crop") { m.state.value.pick.cropping != null }
        assertFalse(h.leftovers().isEmpty())
        m.close()
        assertEquals(emptyList<String>(), h.leftovers())
        assertNull(m.state.value.pick.cropping)
    }

    @Test fun `closing in the middle of a copy leaves nothing behind`() {
        val m = kit.loadedGallery()
        val gate = CountDownLatch(1)
        h.gate = gate
        m.picked(SLOT_GALLERY, h.capture())
        waitFor(what = "the copy to start") { m.state.value.pick.preparing }
        m.close()
        gate.countDown()
        waitFor(what = "the pick to clean up") { h.leftovers().isEmpty() }
        Thread.sleep(200)
        assertEquals(emptyList<String>(), h.leftovers())
        assertNull(m.state.value.pick.cropping)
    }

    @Test fun `an unreadable pick shows its failure only after its copy is gone`() {
        val m = kit.loadedGallery()
        m.picked(SLOT_GALLERY, h.gallery(ByteArray(2000) { 7 }))
        waitFor(what = "the failure") { m.state.value.pick.error != null }
        assertEquals(K.MEDIA_UNREADABLE, m.state.value.pick.error)
        assertTrue(h.leftovers().isEmpty())
        assertFalse(m.state.value.pick.preparing)
    }

    @Test fun `close twice is harmless`() {
        val m = kit.loadedGallery()
        m.close()
        m.close()
    }
}
