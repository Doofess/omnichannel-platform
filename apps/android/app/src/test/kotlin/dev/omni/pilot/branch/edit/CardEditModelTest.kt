package dev.omni.pilot.branch.edit

import dev.omni.pilot.api.ActingRole
import dev.omni.pilot.api.model.SocialPlatformInput
import dev.omni.pilot.branch.edit.EditFixtures.body
import dev.omni.pilot.branch.edit.EditFixtures.cardAnswer
import dev.omni.pilot.branch.edit.EditFixtures.cardJson
import dev.omni.pilot.branch.edit.EditFixtures.cardPath
import dev.omni.pilot.branch.edit.EditFixtures.waitFor
import dev.omni.pilot.strings.K
import dev.omni.pilot.testing.Answer
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.coroutines.CoroutineContext
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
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
class CardEditModelTest {
    private lateinit var h: EditHarness

    @Before fun start() { h = EditHarness() }
    @After fun stop() { h.close() }

    private val patch get() = h.fake.requestsTo("PATCH", cardPath())

    private fun owner(json: String = cardJson()): CardEditModel {
        h.fake.on("GET", cardPath(), cardAnswer(json))
        return h.model(h.acting(ActingRole.trainer, "s1")).also { runBlocking { it.load() } }
    }

    private fun manager(json: String = cardJson()): CardEditModel {
        h.fake.on("GET", cardPath(), cardAnswer(json))
        return h.model(h.acting(ActingRole.vice_manager, "s9", "cards.manage")).also { runBlocking { it.load() } }
    }

    @Test fun `load starts the draft from the card, one link row per network`() {
        val m = owner(cardJson(links = listOf("instagram" to "https://instagram.com/noa"), phoneVisible = true))
        val s = m.state.value
        assertEquals("Hello", s.draft.bio)
        assertTrue(s.draft.phoneVisible)
        assertEquals(8, s.draft.links.size)
        assertEquals("https://instagram.com/noa", s.draft.links.first { it.platform == SocialPlatformInput.instagram }.url)
        assertEquals(CardViewer.Owner, s.viewer)
        assertTrue(s.mayUpload)
        assertFalse(s.mediaLocked)
    }

    // The owner's save ----------------------------------------------------------------------------------------------

    @Test fun `owner save sends a blank bio as null, one upload and the removed background as null, and no reason`() {
        val m = owner()
        h.fake.on("PATCH", cardPath(), cardAnswer(cardJson(version = 4, bio = null)))
        h.okPut()
        m.pickAndKeep(SLOT_PHOTO, h.gallery())
        assertTrue(m.state.value.draft.photo is PictureSlot.New)
        m.removePicture(SLOT_BACKGROUND)
        m.setBio("  ")
        m.saveAndWait()

        assertEquals(1, h.reserved.get())
        val sent = body(patch.single())
        assertEquals(JsonNull, sent["bio"])
        assertEquals(JsonPrimitive("m1"), sent["photo_media_id"])
        assertEquals(JsonNull, sent["background_media_id"])
        assertEquals(JsonPrimitive(3), sent["expected_version"])
        assertFalse("an owner sends no reason", sent.containsKey("reason"))
        assertFalse(sent.containsKey("phone_visible"))
        assertFalse(sent.containsKey("social_links"))
        assertEquals(1, h.saved.size)
        assertEquals(4, h.saved.single().version)
        assertEquals(K.CARD_EDIT_SAVED, dev.omni.pilot.ui.Feedback.message.value)
        assertTrue(m.state.value.done)
        assertTrue("the temp files are gone after a save", h.leftovers().isEmpty())
    }

    @Test fun `a stored photo cannot be removed removePicture keeps it and Save sends no photo_media_id`() {
        val m = owner()
        h.fake.on("PATCH", cardPath(), cardAnswer(cardJson(version = 4, bio = "Edited")))
        m.removePicture(SLOT_PHOTO)
        assertEquals(PictureSlot.Keep, m.state.value.draft.photo)
        m.setBio("Edited")
        m.saveAndWait()
        val sent = body(patch.single())
        assertEquals(setOf("bio", "expected_version"), sent.keys)
    }

    @Test fun `a picked photo dropped returns to the stored one`() {
        val m = owner()
        m.pickAndKeep(SLOT_PHOTO, h.gallery())
        assertTrue(m.state.value.draft.photo is PictureSlot.New)
        m.removePicture(SLOT_PHOTO)
        assertEquals(PictureSlot.Keep, m.state.value.draft.photo)
        assertTrue("the dropped pick's files are gone", h.leftovers().isEmpty())
        assertFalse(m.state.value.hasChanges())
    }

    @Test fun `nothing changed sends nothing`() {
        val m = owner()
        m.saveAndWait()
        assertTrue(patch.isEmpty())
        assertFalse(m.state.value.hasChanges())
    }

    @Test fun `only changed fields are sent`() {
        val m = owner()
        h.fake.on("PATCH", cardPath(), cardAnswer(cardJson(version = 4)))
        m.setLink(SocialPlatformInput.instagram, " https://instagram.com/noa ")
        m.saveAndWait()
        val sent = body(patch.single())
        assertEquals(setOf("social_links", "expected_version"), sent.keys)
        assertTrue(sent["social_links"].toString().contains("\"url\":\"https://instagram.com/noa\""))
    }

    @Test fun `the owner can turn the phone on when it is off`() {
        val m = owner(cardJson(phoneVisible = false))
        h.fake.on("PATCH", cardPath(), cardAnswer(cardJson(version = 4, phoneVisible = true)))
        m.setPhoneVisible(true)
        assertTrue(m.state.value.draft.phoneVisible)
        m.saveAndWait()
        assertEquals(JsonPrimitive(true), body(patch.single())["phone_visible"])
    }

    // A manager on someone else's card -----------------------------------------------------------------------------

    @Test fun `a manager without a reason sends nothing and the reason is marked missing`() {
        val m = manager()
        m.setBio("New bio")
        m.saveAndWait()
        assertTrue(patch.isEmpty())
        assertTrue(m.state.value.reasonMissing)
        assertFalse(m.state.value.done)
    }

    @Test fun `a manager with a reason sends it`() {
        val m = manager()
        h.fake.on("PATCH", cardPath(), cardAnswer(cardJson(version = 4, bio = "New bio")))
        m.setBio("New bio")
        m.setReason("  Fixing a typo ")
        m.saveAndWait()
        val sent = body(patch.single())
        assertEquals(JsonPrimitive("Fixing a typo"), sent["reason"])
        assertEquals(JsonPrimitive("New bio"), sent["bio"])
        assertEquals("vice_manager", patch.single().headers["x-acting-role"])
    }

    @Test fun `a manager cannot turn the phone on, and while it is on can only turn it off`() {
        val off = manager(cardJson(phoneVisible = false))
        off.setPhoneVisible(true)
        assertFalse(off.state.value.draft.phoneVisible)
        assertFalse(phoneSwitchOffered(off.state.value.viewer, off.state.value.draft.phoneVisible))

        val on = manager(cardJson(phoneVisible = true))
        assertTrue(phoneSwitchOffered(on.state.value.viewer, on.state.value.draft.phoneVisible))
        on.setPhoneVisible(false)
        assertFalse(on.state.value.draft.phoneVisible)
        on.setPhoneVisible(true)
        assertFalse("once off it stays off for a manager", on.state.value.draft.phoneVisible)
    }

    // Failures ------------------------------------------------------------------------------------------------------

    @Test fun `LINK_INVALID marks the row the field error names, keeps the draft and does not finish`() {
        val m = owner()
        h.fake.on(
            "PATCH", cardPath(),
            Answer.problem(400, "LINK_INVALID", """"field_errors":[{"field":"social_links.1.url","message":"bad"}]"""),
        )
        m.setLink(SocialPlatformInput.instagram, "https://instagram.com/noa")
        m.setLink(SocialPlatformInput.website, "https://example.com/x")
        m.setBio("Edited")
        m.saveAndWait()
        val s = m.state.value
        assertEquals("the second link sent is the website", listOf(false, true), listOf(
            s.draft.links.first { it.platform == SocialPlatformInput.instagram }.invalid,
            s.draft.links.first { it.platform == SocialPlatformInput.website }.invalid,
        ))
        assertEquals("Edited", s.draft.bio)
        assertFalse(s.done)
        assertNull("the marked row says it, no banner", s.error)
        // Editing the row clears its mark.
        m.setLink(SocialPlatformInput.website, "https://example.com/y")
        assertFalse(m.state.value.draft.links.first { it.platform == SocialPlatformInput.website }.invalid)
    }

    @Test fun `an address that is not https is refused before anything is sent`() {
        val m = owner()
        m.setLink(SocialPlatformInput.website, "example.com")
        m.saveAndWait()
        assertTrue(patch.isEmpty())
        assertTrue(m.state.value.draft.links.first { it.platform == SocialPlatformInput.website }.invalid)
    }

    @Test fun `VERSION_CONFLICT reads the card again, keeps the draft and the next save sends the new version`() {
        h.fake.on("GET", cardPath(), cardAnswer(cardJson(version = 3)), cardAnswer(cardJson(version = 4, bio = "Someone else")))
        val m = h.model(h.acting(ActingRole.trainer, "s1")).also { runBlocking { it.load() } }
        h.fake.on("PATCH", cardPath(), Answer.problem(409, "VERSION_CONFLICT"), cardAnswer(cardJson(version = 5, bio = "Mine")))
        h.okPut()
        m.pickAndKeep(SLOT_PHOTO, h.gallery())
        m.setBio("Mine")
        m.saveAndWait()

        val s = m.state.value
        assertEquals(4, s.card!!.version)
        assertEquals("Mine", s.draft.bio)
        assertTrue(s.draft.photo is PictureSlot.New)
        assertEquals("VERSION_CONFLICT", s.error)
        assertFalse(s.done)
        m.saveAndWait()
        assertEquals(2, patch.size)
        assertEquals(JsonPrimitive(4), body(patch.last())["expected_version"])
        assertEquals("the finished upload was not repeated", 1, h.reserved.get())
        assertTrue(m.state.value.done)
    }

    @Test fun `a second load adopts a field the owner of the card changed and the draft stays untouched there`() {
        h.fake.on("GET", cardPath(), cardAnswer(cardJson(version = 3)), cardAnswer(cardJson(version = 4, bio = "Owner new")))
        val m = h.model(h.acting(ActingRole.vice_manager, "s9", "cards.manage")).also { runBlocking { it.load() } }
        m.setReason("Fix")
        assertFalse(m.state.value.hasChanges())
        runBlocking { m.load() }
        val s = m.state.value
        assertEquals(4, s.card!!.version)
        assertEquals("the untouched bio follows the newer card", "Owner new", s.draft.bio)
        assertFalse("nothing the user changed, so nothing to save", s.hasChanges())
        m.saveAndWait()
        assertTrue(patch.isEmpty())
    }

    @Test fun `a second load keeps a field the user changed and adopts the rest`() {
        h.fake.on(
            "GET", cardPath(),
            cardAnswer(cardJson(version = 3)),
            cardAnswer(cardJson(version = 4, bio = "Owner new", links = listOf("instagram" to "https://instagram.com/noa"))),
        )
        val m = h.model(h.acting(ActingRole.trainer, "s1")).also { runBlocking { it.load() } }
        h.fake.on("PATCH", cardPath(), cardAnswer(cardJson(version = 5)))
        m.setPhoneVisible(true)
        runBlocking { m.load() }
        val s = m.state.value
        assertEquals("Owner new", s.draft.bio)
        assertTrue(s.draft.phoneVisible)
        assertEquals("https://instagram.com/noa", s.draft.links.first { it.platform == SocialPlatformInput.instagram }.url)
        m.saveAndWait()
        val sent = body(patch.single())
        assertEquals(setOf("phone_visible", "expected_version"), sent.keys)
        assertEquals("a reload under the user's change keeps the version the change started from", JsonPrimitive(3), sent["expected_version"])
    }

    @Test fun `a reload under a change keeps the old version so the save meets the conflict, then sends the new one`() {
        h.fake.on(
            "GET", cardPath(),
            cardAnswer(cardJson(version = 3)),
            cardAnswer(cardJson(version = 4, links = listOf("instagram" to "https://instagram.com/noa"))),
        )
        val m = h.model(h.acting(ActingRole.trainer, "s1")).also { runBlocking { it.load() } }
        h.fake.on("PATCH", cardPath(), Answer.problem(409, "VERSION_CONFLICT"), cardAnswer(cardJson(version = 5)))
        m.setBio("Mine")
        runBlocking { m.load() }
        assertEquals("the untouched link follows the newer card", "https://instagram.com/noa", m.state.value.draft.links.first { it.platform == SocialPlatformInput.instagram }.url)
        assertEquals(3, m.state.value.card!!.version)
        m.saveAndWait()
        assertEquals(JsonPrimitive(3), body(patch[0])["expected_version"])
        waitFor(what = "the conflict read") { m.state.value.card?.version == 4 }
        assertEquals("VERSION_CONFLICT", m.state.value.error)
        assertEquals("Mine", m.state.value.draft.bio)
        m.saveAndWait()
        assertEquals(JsonPrimitive(4), body(patch.last())["expected_version"])
        assertTrue(m.state.value.done)
    }

    @Test fun `a prepared photo keeps the old version through a locked read and the next complete one`() {
        h.fake.on(
            "GET", cardPath(),
            cardAnswer(cardJson(version = 3)),
            cardAnswer(cardJson(version = 4, mediaComplete = false)),
            cardAnswer(cardJson(version = 4)),
        )
        val m = h.model(h.acting(ActingRole.trainer, "s1")).also { runBlocking { it.load() } }
        h.fake.on("PATCH", cardPath(), Answer.problem(409, "VERSION_CONFLICT"))
        h.okPut()
        m.pickAndKeep(SLOT_PHOTO, h.gallery())
        runBlocking { m.load() }
        assertTrue(m.state.value.mediaLocked)
        runBlocking { m.load() }
        assertEquals("the prepared photo is still the user's change", 3, m.state.value.card!!.version)
        m.saveAndWait()
        assertEquals(JsonPrimitive(3), body(patch[0])["expected_version"])
    }

    @Test fun `a reload with no change takes the newer version`() {
        h.fake.on("GET", cardPath(), cardAnswer(cardJson(version = 3)), cardAnswer(cardJson(version = 4, bio = "Owner new")))
        val m = h.model(h.acting(ActingRole.trainer, "s1")).also { runBlocking { it.load() } }
        h.fake.on("PATCH", cardPath(), cardAnswer(cardJson(version = 5)))
        runBlocking { m.load() }
        assertEquals(4, m.state.value.card!!.version)
        m.setBio("Mine")
        m.saveAndWait()
        assertEquals(JsonPrimitive(4), body(patch.single())["expected_version"])
    }

    @Test fun `after a conflict the retry sends only what the user changed, not the other side's fields back`() {
        h.fake.on(
            "GET", cardPath(),
            cardAnswer(cardJson(version = 3)),
            cardAnswer(cardJson(version = 4, bio = "Owner new", links = listOf("instagram" to "https://instagram.com/noa"))),
        )
        val m = h.model(h.acting(ActingRole.trainer, "s1")).also { runBlocking { it.load() } }
        h.fake.on("PATCH", cardPath(), Answer.problem(409, "VERSION_CONFLICT"), cardAnswer(cardJson(version = 5)))
        h.okPut()
        m.pickAndKeep(SLOT_PHOTO, h.gallery())
        m.saveAndWait()
        assertEquals("VERSION_CONFLICT", m.state.value.error)
        m.saveAndWait()
        val sent = body(patch.last())
        assertEquals(setOf("photo_media_id", "expected_version"), sent.keys)
        assertEquals(JsonPrimitive(4), sent["expected_version"])
        assertTrue(m.state.value.done)
    }

    @Test fun `an upload failure then a retry reserves again only for the failed file`() {
        val m = owner()
        h.fake.on("PATCH", cardPath(), cardAnswer(cardJson(version = 4)))
        h.okPut()
        h.failedPut()
        m.pickAndKeep(SLOT_PHOTO, h.gallery())
        m.pickAndKeep(SLOT_BACKGROUND, h.gallery())
        m.saveAndWait()
        assertEquals(K.MEDIA_UPLOAD_FAILED, m.state.value.error)
        assertEquals(2, h.reserved.get())
        assertTrue(patch.isEmpty())

        h.okPut()
        m.saveAndWait()
        assertEquals("one new reservation, for the failed file only", 3, h.reserved.get())
        val sent = body(patch.single())
        assertEquals(JsonPrimitive("m1"), sent["photo_media_id"])
        assertEquals(JsonPrimitive("m3"), sent["background_media_id"])
        assertTrue(m.state.value.done)
    }

    @Test fun `a lost answer to the PATCH is resent with the same key and no new reservation`() {
        val m = owner()
        h.fake.on("PATCH", cardPath(), Answer.NetworkFailure, cardAnswer(cardJson(version = 4)))
        h.okPut()
        h.okPut()
        m.pickAndKeep(SLOT_PHOTO, h.gallery())
        m.pickAndKeep(SLOT_BACKGROUND, h.gallery())
        m.saveAndWait()
        assertEquals(2, h.reserved.get())
        assertEquals(1, patch.size)
        assertEquals(K.COMMON_NETWORK_ERROR, m.state.value.error)

        m.saveAndWait()
        assertEquals("no new reservation", 2, h.reserved.get())
        assertEquals(2, patch.size)
        assertEquals(patch[0].headers["idempotency-key"], patch[1].headers["idempotency-key"])
        assertEquals(patch[0].body, patch[1].body)
        assertTrue(m.state.value.done)
    }

    // Locks ---------------------------------------------------------------------------------------------------------

    @Test fun `media_complete false locks the pictures but the text still saves`() {
        val m = owner(cardJson(mediaComplete = false))
        assertTrue(m.state.value.mediaLocked)
        h.fake.on("PATCH", cardPath(), cardAnswer(cardJson(version = 4, bio = "Edited")))
        m.picked(SLOT_PHOTO, h.gallery())
        m.removePicture(SLOT_BACKGROUND)
        assertNull(m.state.value.cropping)
        assertEquals(PictureSlot.Keep, m.state.value.draft.photo)
        assertEquals(PictureSlot.Keep, m.state.value.draft.background)
        m.setBio("Edited")
        m.saveAndWait()
        val sent = body(patch.single())
        assertEquals(setOf("bio", "expected_version"), sent.keys)
        assertEquals(0, h.reserved.get())
    }

    @Test fun `a receptionist owner may upload a photo but not a background, and a background pick is dropped`() {
        h.fake.on("GET", cardPath(), cardAnswer(cardJson()))
        h.fake.on("PATCH", cardPath(), cardAnswer(cardJson(version = 4, bio = "Edited")))
        val m = h.model(h.acting(ActingRole.receptionist, "s1")).also { runBlocking { it.load() } }
        assertTrue(m.state.value.mayUpload)
        assertFalse(m.state.value.mayBackground)
        val capture = h.capture()
        m.picked(SLOT_BACKGROUND, capture)
        assertNull(m.state.value.cropping)
        assertTrue("the dropped capture is deleted", h.leftovers().isEmpty())
        m.removePicture(SLOT_BACKGROUND)
        assertEquals(PictureSlot.Keep, m.state.value.draft.background)
        m.picked(SLOT_PHOTO, h.gallery())
        EditFixtures.waitFor(what = "the crop") { m.state.value.cropping != null }
    }

    @Test fun `a receptionist owner may still save text`() {
        h.fake.on("GET", cardPath(), cardAnswer(cardJson()))
        h.fake.on("PATCH", cardPath(), cardAnswer(cardJson(version = 4, bio = "Edited")))
        val m = h.model(h.acting(ActingRole.receptionist, "s1")).also { runBlocking { it.load() } }
        m.setBio("Edited")
        m.saveAndWait()
        assertEquals(setOf("bio", "expected_version"), body(patch.single()).keys)
    }

    @Test fun `a trainer owner may upload a background`() {
        h.fake.on("GET", cardPath(), cardAnswer(cardJson()))
        val m = h.model(h.acting(ActingRole.trainer, "s1")).also { runBlocking { it.load() } }
        assertTrue(m.state.value.mayBackground)
    }

    @Test fun `a picture chosen before the card is loaded is kept, and the crop opens once it is`() {
        h.fake.on("GET", cardPath(), cardAnswer(cardJson()))
        val m = h.model(h.acting(ActingRole.trainer, "s1"))
        val capture = h.capture()
        m.picked(SLOT_PHOTO, capture)
        assertEquals(1, h.capturesDir.listFiles().orEmpty().size)
        assertFalse(m.state.value.preparing)
        assertNull(m.state.value.cropping)
        runBlocking { m.load() }
        waitFor(what = "the crop") { m.state.value.cropping != null }
        assertEquals(SLOT_PHOTO, m.state.value.cropping!!.slot)
        m.cropCancelled()
        assertTrue(h.leftovers().isEmpty())
    }

    // Temp files ---------------------------------------------------------------------------------------------------

    @Test fun `a gallery pick is staged first and the crop opens on the staged copy`() {
        val m = owner()
        m.picked(SLOT_PHOTO, h.gallery())
        waitFor(what = "the crop") { m.state.value.cropping != null }
        val crop = m.state.value.cropping!!
        assertEquals("file", crop.uri.scheme)
        assertTrue("the crop source is a copy inside media-prep", crop.uri.path!!.contains("media-prep"))
        assertEquals(SLOT_PHOTO, crop.slot)
        m.cropCancelled()
        assertNull(m.state.value.cropping)
        assertTrue("backing out of the crop deletes the copy", h.leftovers().isEmpty())
        assertEquals(PictureSlot.Keep, m.state.value.draft.photo)
    }

    @Test fun `a camera capture is deleted once its copy is made`() {
        val m = owner()
        val capture = h.capture()
        assertEquals(1, h.capturesDir.listFiles()!!.size)
        m.picked(SLOT_BACKGROUND, capture)
        waitFor(what = "the crop") { m.state.value.cropping != null }
        assertEquals(0, h.capturesDir.listFiles()!!.size)
        m.close()
        assertTrue(h.leftovers().isEmpty())
    }

    @Test fun `close deletes every prepared file, the crop copy and the captures`() {
        val m = owner()
        m.pickAndKeep(SLOT_PHOTO, h.capture())
        assertTrue(m.state.value.draft.photo is PictureSlot.New)
        m.picked(SLOT_BACKGROUND, h.capture())
        waitFor(what = "the crop") { m.state.value.cropping != null }
        assertFalse(h.leftovers().isEmpty())

        m.close()
        assertEquals(emptyList<String>(), h.leftovers())
        assertNull(m.state.value.cropping)
    }

    @Test fun `closing in the middle of a copy leaves nothing behind`() {
        val m = owner()
        val gate = CountDownLatch(1)
        h.gate = gate
        val capture = h.capture()
        m.picked(SLOT_PHOTO, capture)
        waitFor(what = "the copy to start") { m.state.value.preparing }
        m.close()
        gate.countDown()
        waitFor(what = "the pick to clean up") { h.leftovers().isEmpty() }
        Thread.sleep(200)
        assertEquals(emptyList<String>(), h.leftovers())
        assertNull(m.state.value.cropping)
        assertNotNull(m.state.value.card)
    }

    /** The pick job is queued here and runs only when a test says so: a close can come before the job's first line. */
    private class QueuedDispatcher : CoroutineDispatcher() {
        val queue = ConcurrentLinkedQueue<Runnable>()
        override fun dispatch(context: CoroutineContext, block: Runnable) { queue.add(block) }
        fun runAll() { while (true) (queue.poll() ?: return).run() }
    }

    @Test fun `closing before the copy has begun still deletes the capture`() {
        val queued = QueuedDispatcher()
        h.fake.on("GET", cardPath(), cardAnswer(cardJson()))
        val m = h.model(h.acting(ActingRole.trainer, "s1"), modelScope = CoroutineScope(SupervisorJob() + queued))
        runBlocking { m.load() }
        queued.runAll()
        m.picked(SLOT_PHOTO, h.capture())
        assertTrue(m.state.value.preparing)
        m.close()
        // The job's later steps resume through the queue too, so keep running it while the copy is read and deleted.
        waitFor(what = "the pick to clean up") { queued.runAll(); h.leftovers().isEmpty() }
        assertEquals(emptyList<String>(), h.leftovers())
        assertNull(m.state.value.cropping)
    }

    @Test fun `closing while the copy is being read leaves nothing behind`() {
        val m = owner()
        val gate = CountDownLatch(1)
        val reading = CountDownLatch(1)
        h.gate = gate
        h.reading = reading
        m.picked(SLOT_PHOTO, h.capture())
        assertTrue("the copy reached the read", reading.await(15, TimeUnit.SECONDS))
        m.close()
        gate.countDown()
        waitFor(what = "the pick to clean up") { h.leftovers().isEmpty() }
        Thread.sleep(200)
        assertEquals(emptyList<String>(), h.leftovers())
    }

    @Test fun `replacing a prepared picture deletes the old file and uploads only the new one`() {
        val m = owner()
        h.fake.on("PATCH", cardPath(), cardAnswer(cardJson(version = 4)))
        h.okPut()
        m.pickAndKeep(SLOT_PHOTO, h.gallery())
        val first = (m.state.value.draft.photo as PictureSlot.New).file.file
        m.pickAndKeep(SLOT_PHOTO, h.gallery())
        val second = (m.state.value.draft.photo as PictureSlot.New).file.file
        assertFalse(first.exists())
        assertTrue(second.exists())
        m.saveAndWait()
        assertEquals(1, h.reserved.get())
    }

    @Test fun `an unreadable pick shows media unreadable and leaves nothing`() {
        val m = owner()
        m.picked(SLOT_PHOTO, h.gallery(ByteArray(2000) { 7 }))
        waitFor(what = "the failure") { m.state.value.error != null }
        assertEquals(K.MEDIA_UNREADABLE, m.state.value.error)
        assertFalse(m.state.value.preparing)
        assertNull(m.state.value.cropping)
        // the model sets the error first and deletes the staged copy just after it
        waitFor(what = "the copy to be deleted") { h.leftovers().isEmpty() }
    }
}
