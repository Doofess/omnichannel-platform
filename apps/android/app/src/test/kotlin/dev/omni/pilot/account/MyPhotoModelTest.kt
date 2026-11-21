package dev.omni.pilot.account

import dev.omni.pilot.branch.edit.EditFixtures
import dev.omni.pilot.branch.edit.EditHarness
import dev.omni.pilot.members.MemberPageFixtures
import dev.omni.pilot.onboarding.DetailsUploads
import dev.omni.pilot.testing.Answer
import dev.omni.pilot.upload.MediaUploader
import dev.omni.pilot.upload.UploadBatch
import dev.omni.pilot.upload.storageClient
import java.util.concurrent.CountDownLatch
import java.util.concurrent.LinkedBlockingQueue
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
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The member's own photo, changed from Settings (D467): the same pick, crop and prepare steps as the details form, saved at once. */
@RunWith(RobolectricTestRunner::class)
class MyPhotoModelTest {
    private val h = EditHarness()
    private val member = "/branches/b1/members/m1"
    private val put = "/branches/b1/members/me/photo"

    @After fun tearDown() = h.close()

    private fun model(scope: CoroutineScope = h.scope) = MyPhotoModel(
        h.fake.api, "b1", "m1",
        DetailsUploads(h.prep, UploadBatch(MediaUploader(h.fake.api, storageClient(), "b1"))),
        scope,
    )

    private fun withPhoto(json: String) =
        json.replace("\"version\":6", "\"photo\":{\"url\":\"https://x/p.jpg\",\"small_url\":null,\"expires_at\":\"2030-01-01T00:00:00Z\"},\"version\":6")

    @Test fun `a member changes their photo from Settings`() = runBlocking {
        h.fake.on("GET", member, Answer.ok(MemberPageFixtures.json(version = 6)))
        h.fake.on("PUT", put, Answer.ok(withPhoto(MemberPageFixtures.json(version = 6))))
        h.okPut()
        val m = model()
        m.load()
        m.photoPicked(h.gallery())
        EditFixtures.waitFor(what = "the crop") { m.state.value.cropping != null }
        m.cropApplied(null)
        EditFixtures.waitFor(what = "the save") { h.fake.requestsTo("PUT", put).isNotEmpty() && !m.state.value.busy && !m.state.value.preparing }
        val body = EditFixtures.body(h.fake.requestsTo("PUT", put).single())
        assertEquals(JsonPrimitive(6), body["expected_version"])
        assertNotNull(body["photo_media_id"])
        assertTrue(h.fake.requestsTo("POST", "/branches/b1/media-uploads").single().body.contains("\"member_photo\""))
        assertNotNull("the stored photo shows at once", m.state.value.photo)
        assertNull(m.state.value.error)
    }

    @Test fun `removing the stored photo sends an explicit null`() = runBlocking {
        h.fake.on("GET", member, Answer.ok(withPhoto(MemberPageFixtures.json(version = 6))))
        h.fake.on("PUT", put, Answer.ok(MemberPageFixtures.json(version = 7)))
        val m = model()
        m.load()
        assertNotNull(m.state.value.photo)
        m.remove()
        EditFixtures.waitFor(what = "the removal") { h.fake.requestsTo("PUT", put).isNotEmpty() && !m.state.value.busy }
        val body = EditFixtures.body(h.fake.requestsTo("PUT", put).single())
        assertEquals(JsonNull, body["photo_media_id"])
        assertNull(m.state.value.photo)
    }

    @Test fun `a version conflict reads the member again once and retries`() = runBlocking {
        h.fake.on("GET", member, Answer.ok(MemberPageFixtures.json(version = 6)), Answer.ok(MemberPageFixtures.json(version = 6)), Answer.ok(MemberPageFixtures.json(version = 8)))
        h.fake.on("PUT", put, Answer.problem(409, "VERSION_CONFLICT", "\"current_version\":8"), Answer.ok(MemberPageFixtures.json(version = 9)))
        h.okPut()
        val m = model()
        m.load()
        m.photoPicked(h.gallery())
        EditFixtures.waitFor(what = "the crop") { m.state.value.cropping != null }
        m.cropApplied(null)
        EditFixtures.waitFor(what = "the retry") { h.fake.requestsTo("PUT", put).size == 2 && !m.state.value.busy }
        val versions = h.fake.requestsTo("PUT", put).map { EditFixtures.body(it)["expected_version"] }
        assertEquals(listOf(JsonPrimitive(6), JsonPrimitive(8)), versions)
        assertEquals("the file went up once", 1, h.fake.requestsTo("POST", "/branches/b1/media-uploads").size)
    }

    @Test fun `a pick before the member has loaded is held and runs after the load`() = runBlocking {
        h.fake.on("GET", member, Answer.ok(MemberPageFixtures.json(version = 6)))
        val m = model()
        m.photoPicked(h.gallery())
        Thread.sleep(300)
        assertNull("the pick waits for the load", m.state.value.cropping)
        assertFalse(m.state.value.preparing)
        m.load()
        EditFixtures.waitFor(what = "the crop after the load") { m.state.value.cropping != null }
        m.cropCancelled()
        assertTrue(h.leftovers().isEmpty())
    }

    @Test fun `closing during a pick leaves nothing in media prep`() = runBlocking {
        h.fake.on("GET", member, Answer.ok(MemberPageFixtures.json(version = 6)))
        val m = model()
        m.load()
        val gate = CountDownLatch(1)
        h.gate = gate
        m.photoPicked(h.gallery())
        EditFixtures.waitFor(what = "the copy to start") { m.state.value.preparing }
        m.close()
        gate.countDown()
        EditFixtures.waitFor(what = "the pick to clean up") { h.leftovers().isEmpty() }
        Thread.sleep(200)
        assertTrue(h.leftovers().isEmpty())
        assertNull(m.state.value.cropping)
        assertTrue(h.fake.requestsTo("PUT", put).isEmpty())
    }

    @Test fun `a prepared photo is busy before its write is dispatched, so no second pick starts in between`() = runBlocking {
        h.fake.on("GET", member, Answer.ok(MemberPageFixtures.json(version = 6)))
        h.fake.on("PUT", put, Answer.ok(withPhoto(MemberPageFixtures.json(version = 6))))
        h.okPut()
        val steps = StepDispatcher()
        val m = model(steps.scope)
        m.load()
        m.photoPicked(h.gallery())
        steps.runUntil("the crop") { m.state.value.cropping != null }
        m.cropApplied(null)
        steps.runUntil("the end of the preparation") { !m.state.value.preparing }
        assertTrue("busy as soon as the preparation ends", m.state.value.busy)
        steps.runUntil("the save") { !m.state.value.busy }
        assertEquals(1, h.fake.requestsTo("PUT", put).size)
        assertTrue(h.leftovers().isEmpty())
    }

    @Test fun `a removal is busy before its write is dispatched, so no pick starts in between`() = runBlocking {
        h.fake.on("GET", member, Answer.ok(withPhoto(MemberPageFixtures.json(version = 6))))
        h.fake.on("PUT", put, Answer.ok(MemberPageFixtures.json(version = 7)))
        val steps = StepDispatcher()
        val m = model(steps.scope)
        m.load()
        m.remove()
        assertTrue("busy at once", m.state.value.busy)
        steps.runUntil("the removal") { !m.state.value.busy }
        assertEquals(JsonNull, EditFixtures.body(h.fake.requestsTo("PUT", put).single())["photo_media_id"])
    }

    @Test fun `back from the crop screen drops the copy and writes nothing`() = runBlocking {
        h.fake.on("GET", member, Answer.ok(MemberPageFixtures.json(version = 6)))
        val m = model()
        m.load()
        m.photoPicked(h.gallery())
        EditFixtures.waitFor(what = "the crop") { m.state.value.cropping != null }
        assertFalse(h.leftovers().isEmpty())
        m.cropCancelled()
        assertNull(m.state.value.cropping)
        assertTrue(h.leftovers().isEmpty())
        assertTrue(h.fake.requestsTo("PUT", put).isEmpty())
        assertFalse(m.state.value.busy)
    }
}

/** Runs the model's coroutines one dispatch at a time on the test thread, so a test sees the state between two of them. */
private class StepDispatcher : CoroutineDispatcher() {
    private val queue = LinkedBlockingQueue<Runnable>()
    val scope = CoroutineScope(SupervisorJob() + this)

    override fun dispatch(context: CoroutineContext, block: Runnable) {
        queue.add(block)
    }

    /** Runs dispatches until [done] holds, waiting up to 5 s for each (file and network steps run on other threads). */
    fun runUntil(what: String, done: () -> Boolean) {
        while (!done()) {
            val next = queue.poll(5, TimeUnit.SECONDS) ?: throw AssertionError("timed out waiting for $what")
            next.run()
        }
    }
}
